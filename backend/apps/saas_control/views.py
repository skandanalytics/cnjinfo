import secrets
import string
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.mail import send_mail
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.saas_control.auth import (
    DeveloperJWTAuthentication,
    IsDeveloperSuperAdmin,
    decode_developer_token,
    issue_developer_tokens,
)
from apps.saas_control.catalog import FEATURE_CATALOG, seed_feature_catalog
from apps.saas_control.models import (
    DeveloperNote,
    DeveloperUser,
    FeatureDefinition,
    FeatureTemplate,
    Restaurant,
    RestaurantBranding,
    RestaurantDatabase,
    RestaurantFeature,
    RestaurantLimits,
    RestaurantSubscription,
    SaaSAuditLog,
)
from apps.saas_control.services import (
    apply_feature_template,
    create_draft_restaurant,
    get_tenant_limits_usage,
    provision_restaurant,
    recalculate_restaurant_pricing,
    record_saas_audit,
    refresh_database_size,
    validate_feature_dependencies,
    validate_restaurant_for_provisioning,
)
from apps.saas_control.tenant_context import (
    make_tenant_alias,
    register_tenant_connection,
    tenant_db_context,
)


def _serialize_restaurant(r: Restaurant) -> dict:
    db_reg = getattr(r, "database", None)
    sub = getattr(r, "subscription", None)
    return {
        "id": r.id,
        "name": r.name,
        "restaurant_code": r.restaurant_code,
        "restaurant_type": r.restaurant_type,
        "owner_name": r.owner_name,
        "email": r.email,
        "phone": r.phone,
        "address": r.address,
        "city": r.city,
        "gst_number": r.gst_number,
        "fssai_number": r.fssai_number,
        "status": r.status,
        "provisioning_status": r.provisioning_status,
        "is_code_immutable": r.is_code_immutable,
        "owner_username": r.owner_username,
        "owner_email": r.owner_email,
        "owner_mobile": r.owner_mobile,
        "owner_last_login": r.owner_last_login,
        "owner_status": r.owner_status,
        "force_password_change": r.force_password_change,
        "created_at": r.created_at,
        "updated_at": r.updated_at,
        "provisioned_at": r.provisioned_at,
        "database": {
            "id": db_reg.id,
            "db_name": db_reg.db_name,
            "status": db_reg.status,
            "database_size_mb": str(db_reg.database_size_mb),
            "storage_used_mb": str(db_reg.storage_used_mb),
            "last_backup_at": db_reg.last_backup_at,
            "next_scheduled_backup_at": db_reg.next_scheduled_backup_at,
            "backup_status": db_reg.backup_status,
            "last_error": db_reg.last_error,
            "created_at": db_reg.created_at,
        }
        if db_reg
        else None,
        "subscription_summary": {
            "template_code": sub.template_code,
            "restaurant_type_template": sub.restaurant_type_template,
            "billing_cycle": sub.billing_cycle,
            "status": sub.status,
            "expiry_date": sub.expiry_date,
            "days_remaining": sub.days_remaining,
            "monthly_total": str(sub.monthly_total),
            "yearly_total": str(sub.yearly_total),
        }
        if sub
        else None,
    }


def _serialize_subscription(sub: RestaurantSubscription) -> dict:
    return {
        "template_code": sub.template_code,
        "restaurant_type_template": sub.restaurant_type_template,
        "billing_cycle": sub.billing_cycle,
        "start_date": sub.start_date,
        "end_date": sub.end_date,
        "expiry_date": sub.expiry_date,
        "days_remaining": sub.days_remaining,
        "status": sub.status,
        "base_plan_monthly": str(sub.base_plan_monthly),
        "base_plan_yearly": str(sub.base_plan_yearly),
        "feature_addons_monthly": str(sub.feature_addons_monthly),
        "feature_addons_yearly": str(sub.feature_addons_yearly),
        "monthly_total": str(sub.monthly_total),
        "yearly_total": str(sub.yearly_total),
    }


class DevBaseAPIView(APIView):
    authentication_classes = [DeveloperJWTAuthentication]
    permission_classes = [IsDeveloperSuperAdmin]


class DevLoginView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        identifier = str(request.data.get("username") or request.data.get("email") or "").strip()
        password = str(request.data.get("password") or "")
        if not identifier or not password:
            return Response({"detail": "Username/email and password are required."}, status=400)

        dev_user = (
            DeveloperUser.objects.using("master")
            .filter(Q(username__iexact=identifier) | Q(email__iexact=identifier))
            .first()
        )
        if not dev_user or not dev_user.is_active or not dev_user.check_password(password):
            return Response({"detail": "Invalid developer credentials."}, status=401)

        dev_user.last_login = timezone.now()
        dev_user.save(using="master", update_fields=["last_login"])
        tokens = issue_developer_tokens(dev_user)
        return Response({
            **tokens,
            "developer": {
                "id": dev_user.id,
                "username": dev_user.username,
                "email": dev_user.email,
                "mobile": dev_user.mobile,
                "full_name": dev_user.full_name,
            },
        })


class DevRefreshView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        raw_refresh = str(request.data.get("refresh") or "")
        payload = decode_developer_token(raw_refresh, expected_type="refresh")
        dev_user = DeveloperUser.objects.using("master").filter(pk=payload.get("dev_user_id"), is_active=True).first()
        if not dev_user:
            return Response({"detail": "Developer account not found or inactive."}, status=401)
        return Response(issue_developer_tokens(dev_user))


class DevMeView(DevBaseAPIView):
    def get(self, request):
        u = request.user
        return Response({
            "id": u.id,
            "username": u.username,
            "email": u.email,
            "mobile": u.mobile,
            "full_name": u.full_name,
            "last_login": u.last_login,
        })


class DevCatalogView(DevBaseAPIView):
    def get(self, request):
        seed_feature_catalog()
        features = list(
            FeatureDefinition.objects.using("master").values(
                "feature_key", "feature_name", "category", "monthly_price",
                "yearly_price", "display_order", "future_feature", "depends_on", "description"
            )
        )
        templates = []
        for t in FeatureTemplate.objects.using("master").all():
            templates.append({
                "code": t.code,
                "name": t.name,
                "template_kind": t.template_kind,
                "base_monthly_price": str(t.base_monthly_price),
                "base_yearly_price": str(t.base_yearly_price),
                "description": t.description,
            })
        return Response({"features": features, "templates": templates})


class DevRestaurantListCreateView(DevBaseAPIView):
    def get(self, request):
        qs = Restaurant.objects.using("master").select_related("database", "subscription").all()
        search = str(request.GET.get("search") or "").strip()
        status_filter = str(request.GET.get("status") or "").strip().upper()
        if search:
            qs = qs.filter(
                Q(name__icontains=search)
                | Q(restaurant_code__icontains=search)
                | Q(owner_name__icontains=search)
                | Q(city__icontains=search)
            )
        if status_filter and status_filter != "ALL":
            qs = qs.filter(status=status_filter)
        return Response([_serialize_restaurant(r) for r in qs])

    def post(self, request):
        required = ["name", "restaurant_code", "owner_name", "email", "phone"]
        missing = [f for f in required if not str(request.data.get(f) or "").strip()]
        if missing:
            return Response({"detail": f"Missing required fields: {', '.join(missing)}"}, status=400)

        code = str(request.data["restaurant_code"]).strip().upper()
        if not all(ch.isalnum() or ch in "_-" for ch in code):
            return Response({"detail": "Restaurant code may only contain letters, numbers, hyphens, and underscores."}, status=400)
        if Restaurant.objects.using("master").filter(restaurant_code__iexact=code).exists():
            return Response({"detail": f"Restaurant code '{code}' already exists."}, status=400)

        restaurant = create_draft_restaurant(request.data, actor=request.user, request=request)
        return Response(_serialize_restaurant(restaurant), status=status.HTTP_201_CREATED)


class DevRestaurantDetailView(DevBaseAPIView):
    def get(self, request, pk):
        r = get_object_or_404(
            Restaurant.objects.using("master").select_related("database", "subscription", "limits", "branding"),
            pk=pk,
        )
        return Response(_serialize_restaurant(r))

    def patch(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master").select_related("database", "subscription"), pk=pk)
        if "restaurant_code" in request.data:
            new_code = str(request.data["restaurant_code"]).strip().upper()
            if new_code != r.restaurant_code:
                if r.is_code_immutable:
                    return Response(
                        {"detail": "Restaurant Code is immutable after provisioning."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if Restaurant.objects.using("master").filter(restaurant_code__iexact=new_code).exclude(pk=r.pk).exists():
                    return Response({"detail": f"Restaurant code '{new_code}' already exists."}, status=400)
                r.restaurant_code = new_code

        editable = [
            "name", "restaurant_type", "owner_name", "email", "phone",
            "address", "city", "gst_number", "fssai_number", "status",
            "owner_username", "owner_email", "owner_mobile",
        ]
        changed = {}
        for field in editable:
            if field in request.data:
                val = request.data[field]
                if getattr(r, field) != val:
                    changed[field] = {"old": getattr(r, field), "new": val}
                    setattr(r, field, val)

        if r.provisioning_status == Restaurant.ProvisioningStatus.DRAFT and changed:
            r.provisioning_status = Restaurant.ProvisioningStatus.CONFIGURED

        r.save(using="master")
        record_saas_audit("RESTAURANT_UPDATED", restaurant=r, actor=request.user, details=changed, request=request)
        return Response(_serialize_restaurant(r))


class DevRestaurantStatusActionView(DevBaseAPIView):
    action_status = None

    def post(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master").select_related("database", "subscription"), pk=pk)
        old_status = r.status
        r.status = self.action_status
        r.save(using="master", update_fields=["status", "updated_at"])
        record_saas_audit(
            f"RESTAURANT_{self.action_status}",
            restaurant=r,
            actor=request.user,
            details={"old_status": old_status, "new_status": self.action_status},
            request=request,
        )
        return Response(_serialize_restaurant(r))


class DevRestaurantValidateView(DevBaseAPIView):
    def post(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        result = validate_restaurant_for_provisioning(r, actor=request.user, request=request)
        return Response(result, status=200 if result["valid"] else 400)


class DevRestaurantProvisionView(DevBaseAPIView):
    def post(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master").select_related("database", "subscription"), pk=pk)
        owner_password = request.data.get("owner_password")
        try:
            result = provision_restaurant(r, owner_password=owner_password, actor=request.user, request=request)
        except Exception as exc:
            return Response({"detail": str(exc)}, status=400)
        r.refresh_from_db(using="master")
        return Response({**result, "restaurant": _serialize_restaurant(r)})


class DevRestaurantArchiveView(DevBaseAPIView):
    def post(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master").select_related("database", "subscription"), pk=pk)
        r.status = Restaurant.Status.ARCHIVED
        r.provisioning_status = Restaurant.ProvisioningStatus.ARCHIVED
        r.save(using="master", update_fields=["status", "provisioning_status", "updated_at"])
        if hasattr(r, "database"):
            r.database.status = RestaurantDatabase.Status.ARCHIVED
            r.database.save(using="master", update_fields=["status", "updated_at"])
        record_saas_audit("RESTAURANT_ARCHIVED", restaurant=r, actor=request.user, request=request)
        return Response(_serialize_restaurant(r))


class DevSendCredentialsEmailView(DevBaseAPIView):
    def post(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master").select_related("database", "subscription"), pk=pk)
        recipient = str(request.data.get("email") or r.owner_email or r.email or "").strip()
        if not recipient:
            return Response({"detail": "Recipient email is required."}, status=400)
        temp_pw = str(request.data.get("temporary_password") or "").strip()
        login_url = str(request.data.get("login_url") or f"/admin/login?restaurant={r.restaurant_code}")
        lines = [
            f"Hello {r.owner_name},",
            "",
            f"Your Foodie workspace for {r.name} ({r.restaurant_code}) has been provisioned.",
            f"Database: {r.database.db_name if hasattr(r, 'database') else '-'}",
            f"Owner Username: {r.owner_username}",
            f"Login URL: {login_url}",
        ]
        if temp_pw:
            lines.append(f"Temporary Password: {temp_pw}")
        lines.extend(["", "Please change your password after your first sign-in.", "", "Foodie SaaS Team"])
        sent = False
        email_error = ""
        try:
            send_mail(
                subject=f"Foodie Workspace Ready — {r.name} ({r.restaurant_code})",
                message="\n".join(lines),
                from_email=getattr(settings, "DEFAULT_FROM_EMAIL", "noreply@foodie.local"),
                recipient_list=[recipient],
                fail_silently=False,
            )
            sent = True
        except Exception as exc:
            email_error = str(exc)

        record_saas_audit(
            "CREDENTIALS_EMAIL_SENT",
            restaurant=r,
            actor=request.user,
            details={"recipient": recipient, "sent": sent, "error": email_error},
            request=request,
        )
        return Response({"sent": sent, "recipient": recipient, "error": email_error})


class DevOwnerView(DevBaseAPIView):
    def get(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        return Response({
            "owner_username": r.owner_username,
            "owner_email": r.owner_email,
            "owner_mobile": r.owner_mobile,
            "owner_last_login": r.owner_last_login,
            "owner_status": r.owner_status,
            "force_password_change": r.force_password_change,
            "provisioned": r.provisioning_status == Restaurant.ProvisioningStatus.PROVISIONED,
        })


class DevOwnerActionView(DevBaseAPIView):
    action = None

    def post(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master").select_related("database"), pk=pk)
        generated_password = None

        if self.action == "reset_password":
            new_pw = str(request.data.get("new_password") or "")
            if len(new_pw) < 6:
                return Response({"detail": "Password must be at least 6 characters."}, status=400)
            target_pw = new_pw
        elif self.action == "generate_temp_password":
            generated_password = "".join(
                secrets.choice(string.ascii_letters + string.digits + "!@#$") for _ in range(12)
            )
            target_pw = generated_password
            r.force_password_change = True
        elif self.action == "force_password_change":
            target_pw = None
            r.force_password_change = True
        elif self.action == "unlock":
            target_pw = None
            r.owner_status = "ACTIVE"
        else:
            return Response({"detail": "Unknown action."}, status=400)

        if r.provisioning_status == Restaurant.ProvisioningStatus.PROVISIONED and hasattr(r, "database"):
            db_reg = r.database
            alias = make_tenant_alias(r.restaurant_code)
            register_tenant_connection(alias, db_reg.db_name, db_reg.db_host, db_reg.db_port, db_reg.db_user)
            with tenant_db_context(alias, r.restaurant_code):
                from apps.accounts.models import Employee
                from apps.accounts.services import revoke_user_tokens

                emp = Employee.objects.using(alias).filter(
                    employee_code__iexact=r.owner_username
                ).select_related("user").first()
                if emp:
                    if target_pw:
                        emp.user.set_password(target_pw)
                        emp.user.save(using=alias)
                        revoke_user_tokens(emp.user)
                    if self.action == "unlock":
                        emp.status = Employee.Status.ACTIVE
                        emp.user.is_active = True
                        emp.user.save(using=alias, update_fields=["is_active"])
                        emp.save(using=alias, update_fields=["status"])

        r.save(using="master", update_fields=["force_password_change", "owner_status", "updated_at"])
        record_saas_audit(
            "PASSWORD_RESET" if target_pw else f"OWNER_{self.action.upper()}",
            restaurant=r,
            actor=request.user,
            entity_type="OwnerAccount",
            details={"owner_username": r.owner_username},
            request=request,
        )
        resp = {
            "owner_username": r.owner_username,
            "owner_status": r.owner_status,
            "force_password_change": r.force_password_change,
        }
        if generated_password:
            resp["temporary_password"] = generated_password
        return Response(resp)


class DevFeaturesView(DevBaseAPIView):
    def get(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        feats = list(
            RestaurantFeature.objects.using("master")
            .filter(restaurant=r)
            .values(
                "id", "feature_key", "feature_name", "category", "enabled",
                "monthly_price", "yearly_price", "display_order", "future_feature", "depends_on"
            )
        )
        return Response({"features": feats})

    def patch(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        updates = request.data.get("features") or []
        if not isinstance(updates, list):
            return Response({"detail": "features list is required."}, status=400)

        existing = {
            f.feature_key: f
            for f in RestaurantFeature.objects.using("master").filter(restaurant=r)
        }
        defs = {d.feature_key: d for d in FeatureDefinition.objects.using("master").all()}

        proposed_states = {k: v.enabled for k, v in existing.items()}
        for item in updates:
            key = item.get("feature_key")
            if key in proposed_states and "enabled" in item:
                proposed_states[key] = bool(item["enabled"])

        dep_errors = validate_feature_dependencies(proposed_states, defs)
        if dep_errors:
            return Response({"detail": "Feature dependency error.", "errors": dep_errors}, status=400)

        for item in updates:
            key = item.get("feature_key")
            f_obj = existing.get(key)
            if not f_obj:
                continue
            old_enabled = f_obj.enabled
            if "enabled" in item:
                f_obj.enabled = bool(item["enabled"])
            if "monthly_price" in item:
                f_obj.monthly_price = Decimal(str(item["monthly_price"]))
            if "yearly_price" in item:
                f_obj.yearly_price = Decimal(str(item["yearly_price"]))
            f_obj.save(using="master")
            if old_enabled != f_obj.enabled:
                record_saas_audit(
                    "FEATURE_ENABLED" if f_obj.enabled else "FEATURE_DISABLED",
                    restaurant=r,
                    actor=request.user,
                    entity_type="Feature",
                    entity_id=key,
                    details={"feature_key": key, "enabled": f_obj.enabled},
                    request=request,
                )

        sub = recalculate_restaurant_pricing(r)
        return Response({
            "features": list(
                RestaurantFeature.objects.using("master").filter(restaurant=r).values(
                    "id", "feature_key", "feature_name", "category", "enabled",
                    "monthly_price", "yearly_price", "display_order", "future_feature", "depends_on"
                )
            ),
            "subscription": _serialize_subscription(sub),
        })


class DevApplyTemplateView(DevBaseAPIView):
    def post(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        template_code = str(request.data.get("template_code") or "").strip().upper()
        if not template_code:
            return Response({"detail": "template_code is required."}, status=400)
        try:
            apply_feature_template(r, template_code, actor=request.user, request=request)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=400)
        sub = RestaurantSubscription.objects.using("master").get(restaurant=r)
        return Response({
            "subscription": _serialize_subscription(sub),
            "features": list(
                RestaurantFeature.objects.using("master").filter(restaurant=r).values(
                    "id", "feature_key", "feature_name", "category", "enabled",
                    "monthly_price", "yearly_price", "display_order", "future_feature", "depends_on"
                )
            ),
        })


class DevSubscriptionView(DevBaseAPIView):
    def get(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        sub, _ = RestaurantSubscription.objects.using("master").get_or_create(restaurant=r)
        return Response(_serialize_subscription(sub))

    def patch(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        sub, _ = RestaurantSubscription.objects.using("master").get_or_create(restaurant=r)
        for field in ("billing_cycle", "start_date", "end_date", "expiry_date", "status", "template_code"):
            if field in request.data:
                setattr(sub, field, request.data[field])
        sub.save(using="master")
        sub = recalculate_restaurant_pricing(r)
        record_saas_audit("SUBSCRIPTION_UPDATED", restaurant=r, actor=request.user, request=request)
        return Response(_serialize_subscription(sub))


class DevSubscriptionActionView(DevBaseAPIView):
    action = None

    def post(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        sub, _ = RestaurantSubscription.objects.using("master").get_or_create(restaurant=r)
        today = timezone.localdate()

        if self.action == "renew":
            cycle = request.data.get("billing_cycle") or sub.billing_cycle
            days = {"TRIAL": 14, "MONTHLY": 30, "QUARTERLY": 90, "HALF_YEARLY": 180, "YEARLY": 365}.get(cycle, 30)
            sub.billing_cycle = cycle
            sub.start_date = today
            sub.end_date = today + timedelta(days=days)
            sub.expiry_date = sub.end_date
            sub.status = RestaurantSubscription.Status.TRIAL if cycle == "TRIAL" else RestaurantSubscription.Status.ACTIVE
            sub.save(using="master")
            record_saas_audit("SUBSCRIPTION_RENEWED", restaurant=r, actor=request.user, details={"cycle": cycle}, request=request)
        elif self.action == "extend":
            extra_days = int(request.data.get("days") or 30)
            base_date = sub.expiry_date or sub.end_date or today
            new_end = max(base_date, today) + timedelta(days=extra_days)
            sub.end_date = new_end
            sub.expiry_date = new_end
            if sub.status == RestaurantSubscription.Status.EXPIRED:
                sub.status = RestaurantSubscription.Status.ACTIVE
            sub.save(using="master")
            record_saas_audit("SUBSCRIPTION_EXTENDED", restaurant=r, actor=request.user, details={"days": extra_days}, request=request)
        elif self.action in {"upgrade", "downgrade"}:
            tmpl = str(request.data.get("template_code") or "").strip().upper()
            if not tmpl:
                return Response({"detail": "template_code is required."}, status=400)
            apply_feature_template(r, tmpl, actor=request.user, request=request)
            sub.refresh_from_db(using="master")
            record_saas_audit(f"SUBSCRIPTION_{self.action.upper()}D", restaurant=r, actor=request.user, details={"template_code": tmpl}, request=request)

        return Response(_serialize_subscription(sub))


class DevPricingView(DevBaseAPIView):
    def get(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        sub = recalculate_restaurant_pricing(r)
        return Response(_serialize_subscription(sub))

    def patch(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        items = request.data.get("features") or []
        for item in items:
            f = RestaurantFeature.objects.using("master").filter(
                restaurant=r, feature_key=item.get("feature_key")
            ).first()
            if f:
                if "monthly_price" in item:
                    f.monthly_price = Decimal(str(item["monthly_price"]))
                if "yearly_price" in item:
                    f.yearly_price = Decimal(str(item["yearly_price"]))
                f.save(using="master")
        sub = recalculate_restaurant_pricing(r)
        record_saas_audit("PRICING_UPDATED", restaurant=r, actor=request.user, request=request)
        return Response(_serialize_subscription(sub))


class DevLimitsView(DevBaseAPIView):
    def get(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        return Response(get_tenant_limits_usage(r))

    def patch(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        limits, _ = RestaurantLimits.objects.using("master").get_or_create(restaurant=r)
        for field in ("allowed_branches", "allowed_users", "allowed_pos_devices", "allowed_kitchen_devices"):
            if field in request.data:
                setattr(limits, field, max(0, int(request.data[field])))
        limits.save(using="master")
        record_saas_audit("LIMITS_UPDATED", restaurant=r, actor=request.user, request=request)
        return Response(get_tenant_limits_usage(r))


class DevBrandingView(DevBaseAPIView):
    def get(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        b, _ = RestaurantBranding.objects.using("master").get_or_create(
            restaurant=r, defaults={"application_name": r.name}
        )
        return Response({
            "logo_url": b.logo_url,
            "application_name": b.application_name,
            "primary_color": b.primary_color,
            "secondary_color": b.secondary_color,
            "email_header_logo_url": b.email_header_logo_url,
            "login_banner_url": b.login_banner_url,
        })

    def patch(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        b, _ = RestaurantBranding.objects.using("master").get_or_create(
            restaurant=r, defaults={"application_name": r.name}
        )
        for field in ("logo_url", "application_name", "primary_color", "secondary_color", "email_header_logo_url", "login_banner_url"):
            if field in request.data:
                setattr(b, field, str(request.data[field] or "").strip())
        b.save(using="master")
        record_saas_audit("BRANDING_UPDATED", restaurant=r, actor=request.user, request=request)
        return Response({
            "logo_url": b.logo_url,
            "application_name": b.application_name,
            "primary_color": b.primary_color,
            "secondary_color": b.secondary_color,
            "email_header_logo_url": b.email_header_logo_url,
            "login_banner_url": b.login_banner_url,
        })


class DevNotesView(DevBaseAPIView):
    def get(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        notes = DeveloperNote.objects.using("master").filter(restaurant=r).select_related("author")
        return Response([
            {
                "id": n.id,
                "tag": n.tag,
                "note": n.note,
                "author": n.author.username if n.author else "System",
                "created_at": n.created_at,
            }
            for n in notes
        ])

    def post(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        text = str(request.data.get("note") or "").strip()
        if not text:
            return Response({"detail": "Note text is required."}, status=400)
        tag = request.data.get("tag") or DeveloperNote.Tag.GENERAL
        n = DeveloperNote.objects.using("master").create(
            restaurant=r, author=request.user, tag=tag, note=text
        )
        return Response({
            "id": n.id,
            "tag": n.tag,
            "note": n.note,
            "author": request.user.username,
            "created_at": n.created_at,
        }, status=201)


class DevAuditLogsView(DevBaseAPIView):
    def get(self, request, pk):
        r = get_object_or_404(Restaurant.objects.using("master"), pk=pk)
        logs = SaaSAuditLog.objects.using("master").filter(restaurant=r).select_related("actor")[:200]
        return Response([
            {
                "id": l.id,
                "action": l.action,
                "entity_type": l.entity_type,
                "entity_id": l.entity_id,
                "actor": l.actor.username if l.actor else "System",
                "details": l.details,
                "ip_address": l.ip_address,
                "created_at": l.created_at,
            }
            for l in logs
        ])


class DevDatabaseListView(DevBaseAPIView):
    def get(self, request):
        dbs = RestaurantDatabase.objects.using("master").select_related("restaurant").all()
        rows = []
        for d in dbs:
            if d.status == RestaurantDatabase.Status.ACTIVE:
                refresh_database_size(d)
            rows.append({
                "id": d.id,
                "restaurant_id": d.restaurant_id,
                "restaurant_name": d.restaurant.name,
                "restaurant_code": d.restaurant.restaurant_code,
                "db_name": d.db_name,
                "db_status": d.status,
                "database_size_mb": str(d.database_size_mb),
                "storage_used_mb": str(d.storage_used_mb),
                "created_at": d.created_at,
                "last_backup_at": d.last_backup_at,
                "next_scheduled_backup_at": d.next_scheduled_backup_at,
                "backup_status": d.backup_status,
            })
        return Response(rows)


class DevDatabaseActionView(DevBaseAPIView):
    action = None

    def post(self, request, pk):
        d = get_object_or_404(RestaurantDatabase.objects.using("master").select_related("restaurant"), pk=pk)
        now = timezone.now()
        if self.action == "backup":
            d.last_backup_at = now
            d.next_scheduled_backup_at = now + timedelta(days=1)
            d.backup_status = RestaurantDatabase.BackupStatus.COMPLETED
            d.save(using="master", update_fields=["last_backup_at", "next_scheduled_backup_at", "backup_status", "updated_at"])
            record_saas_audit("DATABASE_BACKUP_RECORDED", restaurant=d.restaurant, actor=request.user, entity_type="Database", entity_id=d.db_name, request=request)
        elif self.action == "restore":
            record_saas_audit("DATABASE_RESTORE_REQUESTED", restaurant=d.restaurant, actor=request.user, entity_type="Database", entity_id=d.db_name, request=request)
        elif self.action == "archive":
            d.status = RestaurantDatabase.Status.ARCHIVED
            d.save(using="master", update_fields=["status", "updated_at"])
            record_saas_audit("DATABASE_ARCHIVED", restaurant=d.restaurant, actor=request.user, entity_type="Database", entity_id=d.db_name, request=request)
        return Response({
            "id": d.id,
            "db_name": d.db_name,
            "db_status": d.status,
            "last_backup_at": d.last_backup_at,
            "next_scheduled_backup_at": d.next_scheduled_backup_at,
            "backup_status": d.backup_status,
        })


class TenantEntitlementsView(APIView):
    """Returns licensed features for the active tenant.
    If no tenant is scoped (legacy single-tenant mode), returns all operational features enabled."""

    permission_classes = [AllowAny]

    def get(self, request):
        restaurant = getattr(request, "tenant_restaurant", None)
        if not restaurant:
            return Response({
                "tenant_scoped": False,
                "all_enabled": True,
                "restaurant": None,
                "features": {row[0]: not row[6] for row in FEATURE_CATALOG},
            })

        feats = RestaurantFeature.objects.using("master").filter(restaurant=restaurant)
        feature_map = {f.feature_key: bool(f.enabled) for f in feats}
        return Response({
            "tenant_scoped": True,
            "all_enabled": False,
            "restaurant": {
                "id": restaurant.id,
                "name": restaurant.name,
                "restaurant_code": restaurant.restaurant_code,
                "status": restaurant.status,
            },
            "features": feature_map,
        })
