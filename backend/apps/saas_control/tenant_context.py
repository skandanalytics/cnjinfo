import contextlib
from contextvars import ContextVar
from django.conf import settings
from django.db import connections

current_tenant_db: ContextVar[str] = ContextVar("current_tenant_db", default="default")
current_restaurant_code: ContextVar[str | None] = ContextVar("current_restaurant_code", default=None)


def make_tenant_alias(restaurant_code: str) -> str:
    clean = "".join(ch for ch in str(restaurant_code or "").lower() if ch.isalnum() or ch == "_")
    return f"tenant_{clean}"


def make_tenant_db_name(restaurant_code: str) -> str:
    clean = "".join(ch for ch in str(restaurant_code or "").lower() if ch.isalnum() or ch == "_")
    return f"foodie_tenant_{clean}"


def register_tenant_connection(alias: str, db_name: str, db_host: str = "", db_port: str = "", db_user: str = "") -> str:
    """Dynamically register a tenant MySQL (or sqlite3 in test mode) database alias."""
    base_cfg = dict(settings.DATABASES["default"])
    engine = base_cfg.get("ENGINE", "")
    if "sqlite" in engine:
        base_cfg["NAME"] = settings.BASE_DIR / f"{db_name}.sqlite3"
    else:
        base_cfg["NAME"] = db_name
        if db_host:
            base_cfg["HOST"] = db_host
        if db_port:
            base_cfg["PORT"] = str(db_port)
        if db_user:
            base_cfg["USER"] = db_user
        base_cfg["CONN_MAX_AGE"] = 0
        base_cfg.pop("TEST", None)

    existing = connections.databases.get(alias)
    if not existing or existing.get("NAME") != base_cfg.get("NAME"):
        connections.databases[alias] = base_cfg
        try:
            connections[alias].close()
        except Exception:
            pass
    return alias


@contextlib.contextmanager
def tenant_db_context(alias: str, restaurant_code: str | None = None):
    token_db = current_tenant_db.set(alias)
    token_code = current_restaurant_code.set(restaurant_code)
    try:
        yield alias
    finally:
        current_tenant_db.reset(token_db)
        current_restaurant_code.reset(token_code)


def resolve_tenant_for_code(restaurant_code: str):
    """Resolve (alias, restaurant, error_code, error_detail) from Master DB."""
    from apps.saas_control.models import Restaurant, RestaurantDatabase

    code = str(restaurant_code or "").strip().upper()
    if not code:
        return None, None, "TENANT_REQUIRED", "Restaurant code is required."

    restaurant = (
        Restaurant.objects.using("master")
        .select_related("database")
        .filter(restaurant_code__iexact=code)
        .first()
    )
    if not restaurant:
        return None, None, "TENANT_NOT_FOUND", f"Restaurant '{code}' was not found."

    if restaurant.status in {Restaurant.Status.SUSPENDED, Restaurant.Status.EXPIRED, Restaurant.Status.ARCHIVED}:
        return None, restaurant, "TENANT_INACTIVE", f"Restaurant '{code}' is {restaurant.status.lower()}."

    if restaurant.provisioning_status != Restaurant.ProvisioningStatus.PROVISIONED:
        return None, restaurant, "TENANT_NOT_PROVISIONED", f"Restaurant '{code}' is not provisioned yet."

    try:
        db_reg = restaurant.database
    except RestaurantDatabase.DoesNotExist:
        return None, restaurant, "TENANT_DB_MISSING", f"Database registry missing for '{code}'."

    if db_reg.status != RestaurantDatabase.Status.ACTIVE:
        return None, restaurant, "TENANT_DB_INACTIVE", f"Database for '{code}' is {db_reg.status.lower()}."

    alias = make_tenant_alias(restaurant.restaurant_code)
    register_tenant_connection(
        alias=alias,
        db_name=db_reg.db_name,
        db_host=db_reg.db_host,
        db_port=db_reg.db_port,
        db_user=db_reg.db_user,
    )
    return alias, restaurant, None, None
