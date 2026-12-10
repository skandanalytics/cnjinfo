from apps.saas_control.tenant_context import current_tenant_db

SAAS_CONTROL_APPS = {"saas_control"}


class TenantDatabaseRouter:
    """Routes saas_control strictly to 'master' (foodie_master) and all operational
    Foodie models to the active tenant database (or 'default' for legacy single-tenant)."""

    def db_for_read(self, model, **hints):
        if model._meta.app_label in SAAS_CONTROL_APPS:
            return "master"
        return current_tenant_db.get()

    def db_for_write(self, model, **hints):
        if model._meta.app_label in SAAS_CONTROL_APPS:
            return "master"
        return current_tenant_db.get()

    def allow_relation(self, obj1, obj2, **hints):
        obj1_saas = obj1._meta.app_label in SAAS_CONTROL_APPS
        obj2_saas = obj2._meta.app_label in SAAS_CONTROL_APPS
        if obj1_saas and obj2_saas:
            return True
        if not obj1_saas and not obj2_saas:
            return True
        return False

    def allow_migrate(self, db, app_label, model_name=None, **hints):
        if app_label in SAAS_CONTROL_APPS:
            return db == "master"
        if db == "master":
            return False
        return True
