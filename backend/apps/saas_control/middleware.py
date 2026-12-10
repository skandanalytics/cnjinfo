import json
from django.http import JsonResponse
from rest_framework_simplejwt.tokens import AccessToken

from apps.saas_control.tenant_context import (
    current_restaurant_code,
    current_tenant_db,
    resolve_tenant_for_code,
)


class TenantRoutingMiddleware:
    """Resolves the target tenant database for restaurant API requests.
    Developer Control Center (/api/dev-admin/*) never binds a tenant DB."""

    def __init__(self, get_response):
        self.get_response = get_response

    def _extract_restaurant_code(self, request):
        header_code = request.headers.get("X-Restaurant-Code") or request.META.get("HTTP_X_RESTAURANT_CODE")
        if header_code:
            return str(header_code).strip().upper()

        query_code = request.GET.get("restaurant_code")
        if query_code:
            return str(query_code).strip().upper()

        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            raw_token = auth_header[7:].strip()
            try:
                token = AccessToken(raw_token)
                claim_code = token.get("restaurant_code")
                if claim_code:
                    return str(claim_code).strip().upper()
            except Exception:
                pass

        if request.path.rstrip("/") in {"/api/auth/staff/login", "/api/auth/otp/send", "/api/auth/otp/verify"}:
            if request.content_type and "application/json" in request.content_type and request.body:
                try:
                    payload = json.loads(request.body.decode("utf-8"))
                    if isinstance(payload, dict) and payload.get("restaurant_code"):
                        return str(payload["restaurant_code"]).strip().upper()
                except Exception:
                    pass
        return None

    def __call__(self, request):
        if request.path.startswith("/api/dev-admin"):
            token_db = current_tenant_db.set("default")
            token_code = current_restaurant_code.set(None)
            try:
                return self.get_response(request)
            finally:
                current_tenant_db.reset(token_db)
                current_restaurant_code.reset(token_code)

        restaurant_code = self._extract_restaurant_code(request)
        if not restaurant_code:
            token_db = current_tenant_db.set("default")
            token_code = current_restaurant_code.set(None)
            try:
                return self.get_response(request)
            finally:
                current_tenant_db.reset(token_db)
                current_restaurant_code.reset(token_code)

        alias, restaurant, err_code, err_detail = resolve_tenant_for_code(restaurant_code)
        if err_code:
            status_code = 404 if err_code == "TENANT_NOT_FOUND" else 403
            return JsonResponse({"detail": err_detail, "code": err_code}, status=status_code)

        request.tenant_restaurant = restaurant
        request.tenant_db_alias = alias
        token_db = current_tenant_db.set(alias)
        token_code = current_restaurant_code.set(restaurant.restaurant_code)
        try:
            return self.get_response(request)
        finally:
            current_tenant_db.reset(token_db)
            current_restaurant_code.reset(token_code)
