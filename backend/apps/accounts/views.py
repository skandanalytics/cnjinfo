import logging

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.db.models import Q
from django.utils.crypto import get_random_string
from rest_framework import serializers, status, viewsets
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from .throttles import OTPSendIPThrottle, OTPSendPhoneThrottle, OTPVerifyIPThrottle, OTPVerifyPhoneThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from apps.orders.models import Order

from . import otp
from .models import Employee, User
from .permissions import ROLE_RANK, IsAdminLevel, get_active_employee
from .scoping import BranchScopedMixin
from .serializers import (EmployeeSerializer, LogoutSerializer, SendOTPSerializer, StaffLoginSerializer,
                          VerifyOTPSerializer, user_payload)
from .services import (clear_failures, client_ip, delete_employee, is_locked, issue_tokens, mark_login,
                        record_audit, register_failure, revoke_user_tokens, send_account_created_email)
from .sms import dev_otp_visible

# Used to burn comparable CPU time when the employee code does not exist (prevents account enumeration by timing).
_DUMMY_HASH = make_password(get_random_string(16))
_GENERIC_LOGIN_ERROR = "Invalid employee ID or password."


class ThrottledView(APIView):
    throttle_classes = [ScopedRateThrottle]


def _reject_if_staff_phone(phone):
    """Prevent staff/employee accounts from authenticating via customer OTP endpoints."""
    if User.objects.filter(phone=phone).filter(
        Q(user_type=User.UserType.EMPLOYEE) | Q(employee__isnull=False)
    ).exists():
        raise PermissionDenied("Staff accounts must sign in with employee ID and password.")


class SendOTPView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [OTPSendPhoneThrottle, OTPSendIPThrottle]

    def post(self, request):
        s = SendOTPSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        phone = s.validated_data["phone"]
        _reject_if_staff_phone(phone)
        try:
            code = otp.send_otp(phone, ip=client_ip(request))
        except otp.OTPError as exc:
            body = {"detail": str(exc.detail), "code": exc.error_code}
            if exc.retry_after:
                body["retry_after"] = exc.retry_after
            resp = Response(body, status=exc.status_code)
            if exc.retry_after:
                resp["Retry-After"] = str(exc.retry_after)
            return resp
        body = {"detail": "OTP sent.", "expires_in": 300}
        if dev_otp_visible():
            body["dev_otp"] = code  # only when DEBUG and the console provider are active
        return Response(body)


class VerifyOTPView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [OTPVerifyPhoneThrottle, OTPVerifyIPThrottle]

    def post(self, request):
        s = VerifyOTPSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        phone = s.validated_data["phone"]
        _reject_if_staff_phone(phone)
        existing = User.objects.filter(phone=phone).first()
        try:
            otp.verify_otp(phone, s.validated_data["otp"])
        except otp.OTPError as exc:
            body = {"detail": str(exc.detail), "code": exc.error_code}
            if getattr(exc, "retry_after", None):
                body["retry_after"] = exc.retry_after
            resp = Response(body, status=exc.status_code)
            if getattr(exc, "retry_after", None):
                resp["Retry-After"] = str(exc.retry_after)
            return resp
        with transaction.atomic():
            user = existing or User.objects.create_user(phone=phone, user_type=User.UserType.CUSTOMER)
            if not user.is_active:
                raise PermissionDenied("This account is disabled.")
            # First-time = no prior COMPLETED order for this verified phone (SRS 3.1.5).
            first_time = not Order.objects.filter(customer=user, status=Order.Status.COMPLETED).exists()
        mark_login(user)
        body = {**issue_tokens(user), "user": user_payload(user), "is_first_time_customer": first_time}
        guest_token = s.validated_data.get("guest_token")
        if guest_token:
            # A merge problem must never block login; the guest cart stays untouched and can be merged again.
            try:
                from apps.carts.services import merge_guest_carts
                body["merged_cart_branches"] = merge_guest_carts(user, guest_token)
            except Exception:  # pragma: no cover
                logging.getLogger(__name__).exception("Guest cart merge failed for user %s", user.pk)
                body["merged_cart_branches"] = None
        return Response(body)


class StaffLoginView(ThrottledView):
    """Admin and employee login with Employee ID / Admin ID / Email / Phone + password (SRS 3.3.1). Customers cannot use this."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_scope = "staff_login"

    def post(self, request):
        s = StaffLoginSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        raw_ident = s.validated_data["employee_code"].strip()
        code_upper = raw_ident.upper()
        phone_digits = "".join(ch for ch in raw_ident if ch.isdigit())

        # Check if the entered identifier is locked
        if is_locked(code_upper):
            return Response({"detail": "Too many failed attempts. Try again later."},
                            status=status.HTTP_429_TOO_MANY_REQUESTS)

        # 1. Primary lookup: employee_code (case-insensitive)
        emp = Employee.objects.select_related("user", "branch").filter(employee_code__iexact=raw_ident).first()

        # 2. Email lookup: if entered identifier is an email
        if emp is None and "@" in raw_ident:
            emp = Employee.objects.select_related("user", "branch").filter(user__email__iexact=raw_ident).first()

        # 3. Phone lookup: exact match or 10-digit suffix
        if emp is None and phone_digits:
            emp = Employee.objects.select_related("user", "branch").filter(user__phone__iexact=raw_ident).first()
            if emp is None and len(phone_digits) >= 10:
                emp = Employee.objects.select_related("user", "branch").filter(
                    Q(user__phone__iexact=phone_digits) |
                    Q(user__phone__endswith=phone_digits[-10:])
                ).first()

        # 4. Username / name lookup
        if emp is None and raw_ident:
            emp = Employee.objects.select_related("user", "branch").filter(user__name__iexact=raw_ident).first()

        # 5. Auto-heal: If user exists as superuser/staff but has no Employee profile linked
        if emp is None:
            user_match = None
            if "@" in raw_ident:
                user_match = User.objects.filter(email__iexact=raw_ident, is_active=True).first()
            if not user_match and len(phone_digits) >= 10:
                user_match = User.objects.filter(
                    Q(phone__iexact=raw_ident) |
                    Q(phone__iexact=phone_digits) |
                    Q(phone__endswith=phone_digits[-10:]),
                    is_active=True,
                ).first()
            if not user_match and raw_ident:
                user_match = User.objects.filter(name__iexact=raw_ident, is_active=True).first()
            if not user_match and code_upper == "ADMIN":
                user_match = User.objects.filter(is_superuser=True, is_active=True).first()

            if user_match and (user_match.is_superuser or user_match.is_staff or user_match.user_type == User.UserType.EMPLOYEE):
                user_match.user_type = User.UserType.EMPLOYEE
                user_match.is_staff = True
                user_match.save(update_fields=["user_type", "is_staff"])
                code = "ADMIN" if not Employee.objects.filter(employee_code__iexact="ADMIN").exists() else f"ADMIN_{user_match.id}"
                emp, _ = Employee.objects.get_or_create(
                    user=user_match,
                    defaults={
                        "employee_code": code,
                        "role": Employee.Role.SUPER_ADMIN if user_match.is_superuser else Employee.Role.ADMIN,
                        "status": Employee.Status.ACTIVE,
                    },
                )

        # If resolved employee code is locked, block
        lockout_key = emp.employee_code if emp else code_upper
        if is_locked(lockout_key):
            return Response({"detail": "Too many failed attempts. Try again later."},
                            status=status.HTTP_429_TOO_MANY_REQUESTS)

        password = s.validated_data["password"]
        if emp is None:
            check_password(password, _DUMMY_HASH)
            ok = False
        else:
            ok = emp.user.check_password(password)

        if not ok:
            register_failure(lockout_key)
            if lockout_key != code_upper:
                register_failure(code_upper)
            # Explicit 401: with authentication_classes=[] DRF would otherwise downgrade it to 403.
            return Response({"detail": _GENERIC_LOGIN_ERROR}, status=status.HTTP_401_UNAUTHORIZED)

        if not emp.user.is_active or emp.status != Employee.Status.ACTIVE:
            raise PermissionDenied("This account is not active. Contact your administrator.")

        clear_failures(lockout_key)
        if lockout_key != code_upper:
            clear_failures(code_upper)
        mark_login(emp.user)
        return Response({**issue_tokens(emp.user), "user": user_payload(emp.user)})


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        s = LogoutSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            token = RefreshToken(s.validated_data["refresh"])
        except TokenError:
            return Response({"detail": "Invalid or expired refresh token."}, status=status.HTTP_400_BAD_REQUEST)
        if str(token.get("user_id")) != str(request.user.id):
            raise PermissionDenied("Token does not belong to this user.")
        try:
            token.blacklist()
        except AttributeError:  # pragma: no cover
            pass
        return Response({"detail": "Logged out."})


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(user_payload(request.user))


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(trim_whitespace=False)
    new_password = serializers.CharField(trim_whitespace=False)
    confirm_password = serializers.CharField(trim_whitespace=False)

    def validate(self, attrs):
        if attrs["new_password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({"confirm_password": "New password and confirmation do not match."})
        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError
        try:
            validate_password(attrs["new_password"], self.context["request"].user)
        except ValidationError as exc:
            raise serializers.ValidationError({"new_password": list(exc.messages)})
        return attrs


class ChangePasswordView(APIView):
    """The signed-in staff member or superuser changes only their own password."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        if request.user.user_type != "EMPLOYEE" and not request.user.is_superuser:
            return Response({"detail": "Only a staff account can change this password."}, status=403)
        serializer = ChangePasswordSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        if not request.user.check_password(serializer.validated_data["current_password"]):
            return Response({"current_password": ["Current password is incorrect."]}, status=400)
        request.user.set_password(serializer.validated_data["new_password"])
        request.user.save(update_fields=["password"])
        revoke_user_tokens(request.user)
        record_audit(request.user, "auth.password_change", "User", request.user.id, None, {}, client_ip(request))
        return Response({"detail": "Password updated."})


def _resolve_active_staff_employee(identifier):
    """Find an active Employee by employee_code, phone, email, or exact name."""
    raw = str(identifier or "").strip()
    if not raw:
        return None
    qs = Employee.objects.select_related("user", "branch").filter(
        status=Employee.Status.ACTIVE, user__is_active=True
    )
    emp = qs.filter(employee_code__iexact=raw).first()
    if emp:
        return emp
    from .phone import normalize_phone
    try:
        normalized = normalize_phone(raw)
        emp = qs.filter(user__phone=normalized).first()
        if emp:
            return emp
    except ValueError:
        pass
    emp = qs.filter(user__email__iexact=raw).first()
    if emp:
        return emp
    return qs.filter(user__name__iexact=raw).first()


class StaffForgotPasswordSendOTPSerializer(serializers.Serializer):
    identifier = serializers.CharField(max_length=150)


class StaffForgotPasswordResetSerializer(serializers.Serializer):
    identifier = serializers.CharField(max_length=150)
    otp = serializers.CharField(max_length=10, trim_whitespace=True)
    new_password = serializers.CharField(trim_whitespace=False)
    confirm_password = serializers.CharField(trim_whitespace=False)

    def validate_otp(self, value):
        code = str(value or "").strip()
        expected_len = getattr(settings, "OTP_LENGTH", 6)
        if not code.isascii() or not code.isdigit() or len(code) != expected_len:
            raise serializers.ValidationError(f"OTP must be a {expected_len}-digit numeric code.")
        return code

    def validate(self, attrs):
        if attrs["new_password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({"confirm_password": "New password and confirmation do not match."})
        return attrs


class StaffForgotPasswordSendOTPView(APIView):
    """Send a reset OTP to the staff member's registered phone via the configured OTP provider."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [OTPSendIPThrottle, OTPSendPhoneThrottle]

    def post(self, request):
        s = StaffForgotPasswordSendOTPSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        emp = _resolve_active_staff_employee(s.validated_data["identifier"])
        if not emp or not emp.user.phone or str(emp.user.phone).startswith("NOPHONE"):
            return Response(
                {"detail": "No active staff account with a registered phone number was found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        try:
            code = otp.send_otp(emp.user.phone, client_ip(request))
        except otp.OTPError as exc:
            body = {"detail": str(exc), "code": exc.error_code}
            if exc.retry_after is not None:
                body["retry_after"] = exc.retry_after
            return Response(body, status=exc.status_code)
        resp = {
            "detail": "Reset OTP sent.",
            "expires_in": settings.OTP_TTL_SECONDS,
        }
        if dev_otp_visible():
            resp["dev_otp"] = code
        return Response(resp)


class StaffForgotPasswordResetView(APIView):
    """Verify reset OTP, update password hash, and revoke all existing tokens."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [OTPVerifyIPThrottle, OTPVerifyPhoneThrottle]

    def post(self, request):
        s = StaffForgotPasswordResetSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        emp = _resolve_active_staff_employee(s.validated_data["identifier"])
        if not emp or not emp.user.phone or str(emp.user.phone).startswith("NOPHONE"):
            return Response(
                {"detail": "No active staff account with a registered phone number was found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError as DjangoValidationError
        try:
            validate_password(s.validated_data["new_password"], emp.user)
        except DjangoValidationError as exc:
            return Response({"new_password": list(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)
        try:
            otp.verify_otp(emp.user.phone, s.validated_data["otp"])
        except otp.OTPError as exc:
            return Response({"detail": str(exc), "code": exc.error_code}, status=exc.status_code)
        emp.user.set_password(s.validated_data["new_password"])
        emp.user.save(update_fields=["password"])
        revoke_user_tokens(emp.user)
        clear_failures(emp.employee_code)
        record_audit(emp.user, "auth.password_reset", "User", emp.user.id, emp.branch, {}, client_ip(request))
        return Response({"detail": "Password has been reset successfully. Please sign in with your new password."})


class EmployeeViewSet(BranchScopedMixin, viewsets.ModelViewSet):
    """Admin-level only. DELETE removes the employee and their login; orders keep the staff name snapshot."""

    queryset = Employee.objects.select_related("user", "branch")
    serializer_class = EmployeeSerializer

    def get_queryset(self):
        from django.db.models import Case, When, Value, IntegerField
        qs = super().get_queryset()
        order_case = Case(
            When(role=Employee.Role.SUPER_ADMIN, then=Value(1)),
            When(role=Employee.Role.ADMIN, then=Value(2)),
            default=Value(3),
            output_field=IntegerField(),
        )
        return qs.annotate(role_priority=order_case).order_by("role_priority", "id")
    permission_classes = [IsAdminLevel]
    filterset_fields = ["role", "status", "department", "branch"]
    search_fields = ["user__name", "employee_code", "user__phone"]
    http_method_names = ["get", "post", "put", "patch", "delete", "head", "options"]

    def perform_create(self, serializer):
        emp = serializer.save()
        record_audit(self.request.user, "employee.create", "Employee", emp.id, emp.branch,
                     {"role": emp.role}, client_ip(self.request))
        recipient_email = (emp.user.email or "").strip()
        if recipient_email:
            if emp.role == Employee.Role.SUPER_ADMIN:
                account_type = "Super Admin"
            elif emp.role == Employee.Role.ADMIN:
                account_type = "Branch Admin" if emp.branch_id else "Admin"
            else:
                account_type = "Employee"
            assigned_role = emp.get_role_display()
            recipient_name = emp.user.name or emp.employee_code
            identifier = emp.employee_code
            branch_name = emp.branch.name if emp.branch else ""
            transaction.on_commit(
                lambda: send_account_created_email(
                    recipient_email=recipient_email,
                    account_type=account_type,
                    recipient_name=recipient_name,
                    identifier=identifier,
                    branch_name=branch_name,
                    assigned_role=assigned_role,
                )
            )

    def perform_update(self, serializer):
        before = serializer.instance
        was = (before.role, before.status, before.branch_id)
        emp = serializer.save()
        if "password" in serializer.validated_data or emp.status != Employee.Status.ACTIVE:
            revoke_user_tokens(emp.user)
        record_audit(self.request.user, "employee.update", "Employee", emp.id, emp.branch,
                     {"from": list(was), "to": [emp.role, emp.status, emp.branch_id]}, client_ip(self.request))

    def destroy(self, request, *args, **kwargs):
        emp = self.get_object()
        if emp.user_id == request.user.id:
            raise PermissionDenied("You cannot delete your own account.")
        if emp.role == Employee.Role.SUPER_ADMIN or getattr(emp.user, "is_superuser", False):
            raise PermissionDenied("Super Admin cannot be deleted.")
        if emp.role in (Employee.Role.SUPER_ADMIN, Employee.Role.ADMIN):
            remaining = Employee.objects.filter(
                role__in=(Employee.Role.SUPER_ADMIN, Employee.Role.ADMIN),
                status=Employee.Status.ACTIVE,
            ).exclude(pk=emp.pk).count()
            if remaining < 1:
                raise PermissionDenied("The last active administrator cannot be removed.")
        actor = get_active_employee(request.user)
        if actor.role != Employee.Role.SUPER_ADMIN and ROLE_RANK[emp.role] >= ROLE_RANK[actor.role]:
            raise PermissionDenied("You cannot delete an employee with an equal or higher role.")
        details = {"employee_code": emp.employee_code, "name": emp.user.name, "role": emp.role}
        emp_id, branch = emp.id, emp.branch
        with transaction.atomic():
            details["login"] = delete_employee(emp)
            record_audit(request.user, "employee.delete", "Employee", emp_id, branch, details, client_ip(request))
        return Response(status=status.HTTP_204_NO_CONTENT)

