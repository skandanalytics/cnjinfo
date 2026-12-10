from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import AccessToken

from apps.accounts.models import User
from apps.accounts.permissions import ADMIN_ROLES, get_active_employee
from apps.accounts.services import password_version_hash
from apps.saas_control.tenant_context import resolve_tenant_for_code, tenant_db_context


class OrderEventsConsumer(AsyncJsonWebsocketConsumer):
    """Staff join their branch group and branch-all. Owner-level staff join every branch. Customers join only their own group."""

    async def connect(self):
        raw = parse_qs(self.scope.get("query_string", b"")).get(b"token", [b""])[0].decode()
        user = await self._user_from_token(raw)
        self.user = user
        groups = await self._groups_for(user) if user else []
        if not groups:
            await self.close(code=4401)
            return
        self.groups = groups
        for group in groups:
            await self.channel_layer.group_add(group, self.channel_name)
        await self.accept()

    async def disconnect(self, code):
        for group in getattr(self, "groups", []):
            try:
                await self.channel_layer.group_discard(group, self.channel_name)
            except Exception:
                pass

    async def order_event(self, event):
        user = getattr(self, "user", None)
        if user and not getattr(user, "is_superuser", False):
            emp = await self._get_emp(user)
            if emp and emp.role not in ADMIN_ROLES:
                placed_by = event.get("placed_by_id")
                if placed_by is not None and str(placed_by) != str(user.id):
                    return
        await self.send_json({k: v for k, v in event.items() if k != "type"})

    async def catalog_event(self, event):
        await self.send_json({k: v for k, v in event.items() if k != "type"})

    async def receive_json(self, content, **kwargs):
        msg_type = content.get("type") or content.get("action")
        if msg_type == "ping":
            await self.send_json({"type": "pong"})

    @database_sync_to_async
    def _user_from_token(self, raw):
        if not raw:
            return None
        try:
            token = AccessToken(raw)
            r_code = token.get("restaurant_code")
            if r_code:
                alias, _, err_code, _ = resolve_tenant_for_code(r_code)
                if err_code:
                    return None
                self.tenant_alias = alias
                self.restaurant_code = str(r_code).strip().upper()
            else:
                self.tenant_alias = "default"
                self.restaurant_code = None

            with tenant_db_context(self.tenant_alias, self.restaurant_code):
                user = User.objects.get(pk=token["user_id"], is_active=True)
                if token.get("pw_ver") != password_version_hash(user):
                    return None
                return user
        except (TokenError, User.DoesNotExist, KeyError):
            return None

    @database_sync_to_async
    def _groups_for(self, user):
        alias = getattr(self, "tenant_alias", "default")
        r_code = getattr(self, "restaurant_code", None)
        prefix = f"tenant-{r_code}-" if r_code else ""
        with tenant_db_context(alias, r_code):
            emp = get_active_employee(user)
            if emp:
                if emp.role == "SUPER_ADMIN" or getattr(user, "is_superuser", False):
                    return [f"{prefix}branch-all"]
                if emp.branch_id is not None:
                    # Scoped staff: join ONLY their own branch group! Never branch-all!
                    return [f"{prefix}branch-{emp.branch_id}"]
                return [f"{prefix}branch-all"]
            if user.is_superuser or user.is_staff or getattr(user, "user_type", None) == User.UserType.EMPLOYEE:
                return [f"{prefix}branch-all"]
            if getattr(user, "user_type", None) == User.UserType.CUSTOMER:
                return [f"{prefix}customer-{user.id}"]
            return []

    @database_sync_to_async
    def _get_emp(self, user):
        alias = getattr(self, "tenant_alias", "default")
        r_code = getattr(self, "restaurant_code", None)
        with tenant_db_context(alias, r_code):
            return get_active_employee(user)