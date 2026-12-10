from datetime import datetime, timedelta, timezone as dt_timezone
from django.conf import settings
from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import BasePermission
from rest_framework_simplejwt.backends import TokenBackend

from apps.saas_control.models import DeveloperUser

_token_backend = TokenBackend(algorithm="HS256", signing_key=settings.SECRET_KEY)


def issue_developer_tokens(dev_user: DeveloperUser) -> dict:
    now = datetime.now(dt_timezone.utc)
    access_payload = {
        "token_type": "access",
        "scope": "developer",
        "dev_user_id": dev_user.id,
        "username": dev_user.username,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=8)).timestamp()),
    }
    refresh_payload = {
        "token_type": "refresh",
        "scope": "developer",
        "dev_user_id": dev_user.id,
        "username": dev_user.username,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=7)).timestamp()),
    }
    return {
        "access": _token_backend.encode(access_payload),
        "refresh": _token_backend.encode(refresh_payload),
    }


def decode_developer_token(raw_token: str, expected_type: str = "access") -> dict:
    try:
        payload = _token_backend.decode(raw_token, verify=True)
    except Exception as exc:
        raise AuthenticationFailed("Invalid or expired developer token.") from exc

    if payload.get("scope") != "developer" or payload.get("token_type") != expected_type:
        raise AuthenticationFailed("Token is not valid for Developer Control Center.")
    return payload


class DeveloperJWTAuthentication(BaseAuthentication):
    """Authenticates ONLY DeveloperUser from foodie_master. Rejects all tenant tokens."""

    def authenticate(self, request):
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return None
        raw_token = auth_header[7:].strip()
        if not raw_token:
            return None
        payload = decode_developer_token(raw_token, expected_type="access")
        dev_id = payload.get("dev_user_id")
        dev_user = DeveloperUser.objects.using("master").filter(pk=dev_id, is_active=True).first()
        if not dev_user:
            raise AuthenticationFailed("Developer account not found or inactive.")
        return (dev_user, payload)


class IsDeveloperSuperAdmin(BasePermission):
    """Allows access ONLY to authenticated active DeveloperUser instances."""

    def has_permission(self, request, view):
        return isinstance(getattr(request, "user", None), DeveloperUser) and bool(request.user.is_active)
