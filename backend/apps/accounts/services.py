import hashlib
import logging

from django.conf import settings
from django.core.cache import cache
from django.core.mail import send_mail
from django.db import transaction
from django.utils import timezone
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import AuthenticationFailed
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from apps.audit.models import AuditLog

logger = logging.getLogger(__name__)


def password_version_hash(user):
    """Short digest of the user's current password hash so access tokens are invalidated on password change."""
    return hashlib.sha256(str(getattr(user, "password", "") or "").encode("utf-8")).hexdigest()[:16]


class PasswordVersionJWTAuthentication(JWTAuthentication):
    """Rejects access tokens issued before the user's most recent password change or reset."""

    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        token_pw_ver = validated_token.get("pw_ver")
        if token_pw_ver != password_version_hash(user):
            raise AuthenticationFailed("Session invalidated due to password update. Please log in again.")
        return user


def issue_tokens(user):
    from apps.saas_control.tenant_context import current_restaurant_code

    refresh = RefreshToken.for_user(user)
    refresh["user_type"] = user.user_type  # convenience for clients only; the server never trusts it
    refresh["pw_ver"] = password_version_hash(user)
    tenant_code = current_restaurant_code.get()
    if tenant_code:
        refresh["restaurant_code"] = tenant_code
    return {"access": str(refresh.access_token), "refresh": str(refresh)}


def send_account_created_email(
    recipient_email,
    account_type,
    recipient_name="",
    identifier="",
    branch_name="",
    restaurant_name="",
    assigned_role="",
    login_url="",
):
    """Send a purely informational account creation notification email via EmailJS (if configured)
    or Django SMTP (never includes passwords, secrets, OTPs, or tokens)."""
    import os
    import requests

    email_addr = str(recipient_email or "").strip()
    if not email_addr:
        return False
    restaurant = str(restaurant_name or getattr(settings, "RESTAURANT_NAME", "Foodie")).strip()
    resolved_login_url = str(login_url or os.getenv("FRONTEND_LOGIN_URL", "/admin/login")).strip()
    setup_instructions = (
        "Sign in using your assigned identifier and password, or use 'Forgot Password?' on the login screen "
        "to set a new password via your registered mobile number."
    )
    subject = f"{restaurant} — {account_type} Account Created"
    lines = [
        f"Hello {recipient_name or 'Team'},",
        "",
        f"Your {account_type} account has been successfully created on {restaurant}.",
    ]
    if assigned_role:
        lines.append(f"Assigned Role: {assigned_role}")
    if branch_name:
        lines.append(f"Branch: {branch_name}")
    if identifier:
        lines.append(f"Account Identifier: {identifier}")
    lines.append(f"Login URL: {resolved_login_url}")
    lines.extend([
        "",
        setup_instructions,
        "For security reasons, passwords and OTPs are never sent via email.",
        "If you did not expect this notification, please contact your administrator.",
        "",
        "Regards,",
        restaurant,
    ])

    # 1. Prefer EmailJS when template_id and public_key are configured
    ejs_service = os.getenv("EMAILJS_SERVICE_ID", "service_ibtycur").strip()
    ejs_template = os.getenv("EMAILJS_TEMPLATE_ID", "").strip()
    ejs_public = os.getenv("EMAILJS_PUBLIC_KEY", "").strip()
    ejs_private = os.getenv("EMAILJS_PRIVATE_KEY", "").strip()
    if ejs_service and ejs_template and ejs_public:
        payload = {
            "service_id": ejs_service,
            "template_id": ejs_template,
            "user_id": ejs_public,
            "template_params": {
                "to_email": email_addr,
                "email": email_addr,
                "to_name": recipient_name or "Team",
                "recipient_name": recipient_name or "Team",
                "account_type": account_type,
                "restaurant_name": restaurant,
                "branch_name": branch_name or "All Branches",
                "identifier": identifier or "",
                "assigned_role": assigned_role or account_type,
                "login_url": resolved_login_url,
                "setup_instructions": setup_instructions,
                "subject": subject,
                "message": "\n".join(lines),
            },
        }
        if ejs_private:
            payload["accessToken"] = ejs_private
        try:
            resp = requests.post(
                "https://api.emailjs.com/api/v1.0/email/send",
                json=payload,
                timeout=10,
            )
            if 200 <= resp.status_code < 300:
                return True
            logger.error("EmailJS returned status %s for %s (%s)", resp.status_code, email_addr, account_type)
        except Exception as exc:
            logger.error("EmailJS delivery error for %s (%s): %s", email_addr, account_type, exc)

    # 2. Fallback to configured Django email backend
    try:
        send_mail(
            subject=subject,
            message="\n".join(lines),
            from_email=getattr(settings, "DEFAULT_FROM_EMAIL", "noreply@foodie.local"),
            recipient_list=[email_addr],
            fail_silently=False,
        )
        return True
    except Exception as exc:
        logger.error("Failed to send account creation email to %s (%s): %s", email_addr, account_type, exc)
        return False


def revoke_user_tokens(user):
    """Blacklist every outstanding refresh token (password change, deactivation). Access tokens expire in 30 min."""
    for token in OutstandingToken.objects.filter(user=user):
        BlacklistedToken.objects.get_or_create(token=token)


def delete_employee(emp):
    """Remove an employee profile and its login. Orders keep the staff name snapshot; the user row is deleted
    unless it is still referenced as a customer, in which case it is disabled instead."""
    from django.db.models import ProtectedError

    from apps.orders.models import Order

    from apps.carts.models import Cart
    from apps.carts.services import purge_carts

    user = emp.user
    revoke_user_tokens(user)
    for order in Order.objects.filter(placed_by=user, placed_by_name=""):
        order.placed_by_name = user.name or user.phone
        order.save(update_fields=["placed_by_name"])
    # Delete this user's carts before the user row. Django CASCADE on a nullable FK first
    # sets user_id = NULL, which violates ck_cart_has_owner on staff/customer carts.
    purge_carts(Cart.objects.filter(user=user))
    emp.delete()
    try:
        with transaction.atomic():
            user.delete()
        return "deleted"
    except ProtectedError:
        user.is_active = False
        user.set_unusable_password()
        user.save(update_fields=["is_active", "password"])
        return "disabled"


def record_audit(actor, action, entity_type, entity_id="", branch=None, changes=None, ip=None):
    AuditLog.objects.create(actor=actor if getattr(actor, "pk", None) else None, action=action,
                            entity_type=entity_type, entity_id=str(entity_id), branch=branch,
                            changes=changes or {}, ip_address=ip)


def client_ip(request):
    return request.META.get("REMOTE_ADDR")


# --- staff login lockout (cache based; production needs a shared cache such as Redis) ---
def _fail_key(code):
    return f"staff-login-fail:{code}"


def is_locked(code):
    return cache.get(_fail_key(code), 0) >= settings.STAFF_LOGIN_MAX_FAILURES


def register_failure(code):
    key = _fail_key(code)
    cache.add(key, 0, timeout=settings.STAFF_LOGIN_LOCK_SECONDS)
    try:
        cache.incr(key)
    except ValueError:
        cache.set(key, 1, timeout=settings.STAFF_LOGIN_LOCK_SECONDS)


def clear_failures(code):
    cache.delete(_fail_key(code))


def mark_login(user):
    user.last_login = timezone.now()
    user.save(update_fields=["last_login"])
