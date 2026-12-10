import secrets
import string
from datetime import timedelta
from decimal import Decimal

import pymysql
from django.conf import settings
from django.core.management import call_command
from django.db import connections
from django.utils import timezone

from apps.saas_control.catalog import seed_feature_catalog
from apps.saas_control.models import (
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
from apps.saas_control.tenant_context import (
    make_tenant_alias,
    make_tenant_db_name,
    register_tenant_connection,
    tenant_db_context,
)


def _client_ip(request):
    if not request:
        return None
    xff = request.META.get("HTTP_X_FORWARDED_FOR")
    if xff:
        return xff.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR")


def record_saas_audit(action, restaurant=None, actor=None, entity_type="Restaurant", entity_id="", details=None, request=None):
    return SaaSAuditLog.objects.using("master").create(
        restaurant=restaurant,
        actor=actor,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id or (restaurant.id if restaurant else "")),
        details=details or {},
        ip_address=_client_ip(request),
    )


def validate_feature_dependencies(feature_states: dict[str, bool], defs_by_key: dict[str, FeatureDefinition]) -> list[str]:
    """Validate that no enabled feature is missing a required dependency."""
    errors = []
    for key, is_enabled in feature_states.items():
        if not is_enabled:
            continue
        fdef = defs_by_key.get(key)
        if not fdef:
            continue
        for dep_key in fdef.depends_on or []:
            if not feature_states.get(dep_key, False):
                dep_def = defs_by_key.get(dep_key)
                dep_name = dep_def.feature_name if dep_def else dep_key
                errors.append(f"{fdef.feature_name} requires {dep_name}.")
    return errors


def recalculate_restaurant_pricing(restaurant: Restaurant) -> RestaurantSubscription:
    sub = RestaurantSubscription.objects.using("master").filter(restaurant=restaurant).first()
    if not sub:
        sub = RestaurantSubscription.objects.using("master").create(restaurant=restaurant)

    tmpl = FeatureTemplate.objects.using("master").filter(code=sub.template_code).first()
    base_m = tmpl.base_monthly_price if tmpl else Decimal("0.00")
    base_y = tmpl.base_yearly_price if tmpl else Decimal("0.00")

    enabled_features = RestaurantFeature.objects.using("master").filter(restaurant=restaurant, enabled=True)
    addons_m = sum((f.monthly_price for f in enabled_features), Decimal("0.00"))
    addons_y = sum((f.yearly_price for f in enabled_features), Decimal("0.00"))

    sub.base_plan_monthly = base_m
    sub.base_plan_yearly = base_y
    sub.feature_addons_monthly = addons_m
    sub.feature_addons_yearly = addons_y
    sub.monthly_total = base_m + addons_m
    sub.yearly_total = base_y + addons_y
    sub.save(using="master")
    return sub


def apply_feature_template(restaurant: Restaurant, template_code: str, actor=None, request=None):
    seed_feature_catalog()
    tmpl = FeatureTemplate.objects.using("master").filter(code=template_code).first()
    if not tmpl:
        raise ValueError(f"Unknown feature template: {template_code}")

    items_by_key = {
        item.feature.feature_key: item.enabled
        for item in tmpl.items.select_related("feature").all()
    }
    defs = list(FeatureDefinition.objects.using("master").all())
    for fdef in defs:
        enabled = items_by_key.get(fdef.feature_key, fdef.default_enabled)
        RestaurantFeature.objects.using("master").update_or_create(
            restaurant=restaurant,
            feature_key=fdef.feature_key,
            defaults={
                "feature_name": fdef.feature_name,
                "category": fdef.category,
                "enabled": enabled,
                "monthly_price": fdef.monthly_price,
                "yearly_price": fdef.yearly_price,
                "display_order": fdef.display_order,
                "future_feature": fdef.future_feature,
                "depends_on": fdef.depends_on,
            },
        )

    sub, _ = RestaurantSubscription.objects.using("master").get_or_create(restaurant=restaurant)
    if tmpl.template_kind == FeatureTemplate.TemplateKind.PLAN:
        sub.template_code = tmpl.code
    else:
        sub.restaurant_type_template = tmpl.code
    sub.save(using="master")
    recalculate_restaurant_pricing(restaurant)
    record_saas_audit(
        "FEATURE_TEMPLATE_APPLIED",
        restaurant=restaurant,
        actor=actor,
        details={"template_code": tmpl.code, "template_kind": tmpl.template_kind},
        request=request,
    )


def create_draft_restaurant(data: dict, actor=None, request=None) -> Restaurant:
    """Create a Restaurant in DRAFT status without creating its tenant database yet."""
    seed_feature_catalog()
    code = str(data["restaurant_code"]).strip().upper()
    db_name = make_tenant_db_name(code)
    default_db = settings.DATABASES["default"]

    restaurant = Restaurant.objects.using("master").create(
        name=data["name"].strip(),
        restaurant_code=code,
        restaurant_type=data.get("restaurant_type") or Restaurant.RestaurantType.RESTAURANT,
        owner_name=data["owner_name"].strip(),
        email=data["email"].strip(),
        phone=data["phone"].strip(),
        address=data.get("address", "").strip(),
        city=data.get("city", "").strip(),
        gst_number=data.get("gst_number", "").strip(),
        fssai_number=data.get("fssai_number", "").strip(),
        status=Restaurant.Status.DRAFT,
        provisioning_status=Restaurant.ProvisioningStatus.DRAFT,
        owner_username=data.get("owner_username") or f"{code}_ADMIN",
        owner_email=data.get("owner_email") or data["email"].strip(),
        owner_mobile=data.get("owner_mobile") or data["phone"].strip(),
        owner_status="ACTIVE",
    )

    RestaurantDatabase.objects.using("master").create(
        restaurant=restaurant,
        db_name=db_name,
        db_host=default_db.get("HOST", "127.0.0.1") or "127.0.0.1",
        db_port=str(default_db.get("PORT", "3306") or "3306"),
        db_user=default_db.get("USER", "root") or "root",
        status=RestaurantDatabase.Status.DRAFT,
    )

    today = timezone.localdate()
    cycle = str(data.get("billing_cycle") or RestaurantSubscription.BillingCycle.TRIAL).upper()
    cycle_days = {"TRIAL": 14, "MONTHLY": 30, "QUARTERLY": 90, "HALF_YEARLY": 180, "YEARLY": 365}.get(cycle, 14)
    trial_end = today + timedelta(days=cycle_days)
    plan_code = data.get("template_code") or "STARTER"
    RestaurantSubscription.objects.using("master").create(
        restaurant=restaurant,
        template_code=plan_code,
        restaurant_type_template=restaurant.restaurant_type,
        billing_cycle=cycle,
        start_date=today,
        end_date=trial_end,
        expiry_date=trial_end,
        status=RestaurantSubscription.Status.TRIAL if cycle == "TRIAL" else RestaurantSubscription.Status.ACTIVE,
    )
    RestaurantLimits.objects.using("master").create(
        restaurant=restaurant,
        allowed_branches=max(1, int(data.get("allowed_branches") or 1)),
        allowed_users=max(1, int(data.get("allowed_users") or 10)),
        allowed_pos_devices=max(1, int(data.get("allowed_pos_devices") or 2)),
        allowed_kitchen_devices=max(1, int(data.get("allowed_kitchen_devices") or 2)),
    )
    RestaurantBranding.objects.using("master").create(
        restaurant=restaurant,
        application_name=restaurant.name,
    )
    apply_feature_template(restaurant, plan_code, actor=actor, request=request)
    record_saas_audit(
        "RESTAURANT_CREATED",
        restaurant=restaurant,
        actor=actor,
        details={"restaurant_code": code, "status": "DRAFT"},
        request=request,
    )
    return restaurant


def validate_restaurant_for_provisioning(restaurant: Restaurant, actor=None, request=None) -> dict:
    errors = []
    if not restaurant.name.strip():
        errors.append("Restaurant Name is required.")
    if not restaurant.restaurant_code.strip():
        errors.append("Restaurant Code is required.")
    if not restaurant.owner_name.strip():
        errors.append("Owner Name is required.")
    if not restaurant.email.strip():
        errors.append("Restaurant Email is required.")
    if not restaurant.phone.strip():
        errors.append("Restaurant Phone is required.")
    if not restaurant.owner_username.strip():
        errors.append("Owner Username is required.")
    if not restaurant.owner_mobile.strip():
        errors.append("Owner Mobile Number is required.")

    defs = {d.feature_key: d for d in FeatureDefinition.objects.using("master").all()}
    states = {
        f.feature_key: f.enabled
        for f in RestaurantFeature.objects.using("master").filter(restaurant=restaurant)
    }
    errors.extend(validate_feature_dependencies(states, defs))

    valid = len(errors) == 0
    if valid and restaurant.provisioning_status in {
        Restaurant.ProvisioningStatus.DRAFT,
        Restaurant.ProvisioningStatus.CONFIGURED,
        Restaurant.ProvisioningStatus.FAILED,
    }:
        restaurant.provisioning_status = Restaurant.ProvisioningStatus.READY_FOR_PROVISIONING
        restaurant.save(using="master", update_fields=["provisioning_status", "updated_at"])
        record_saas_audit("RESTAURANT_VALIDATED", restaurant=restaurant, actor=actor, request=request)

    return {"valid": valid, "errors": errors, "provisioning_status": restaurant.provisioning_status}


def _create_physical_database(db_reg: RestaurantDatabase):
    base_cfg = settings.DATABASES["default"]
    engine = base_cfg.get("ENGINE", "")
    if "sqlite" in engine:
        return
    conn = pymysql.connect(
        host=db_reg.db_host or base_cfg.get("HOST", "127.0.0.1"),
        port=int(db_reg.db_port or base_cfg.get("PORT", 3306)),
        user=db_reg.db_user or base_cfg.get("USER", "root"),
        password=base_cfg.get("PASSWORD", ""),
    )
    try:
        with conn.cursor() as cur:
            cur.execute(
                f"CREATE DATABASE IF NOT EXISTS `{db_reg.db_name}` "
                "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
            )
        conn.commit()
    finally:
        conn.close()


def provision_restaurant(restaurant: Restaurant, owner_password: str = None, actor=None, request=None) -> dict:
    """Create independent database, run tenant migrations, create owner SUPER_ADMIN, and activate."""
    if restaurant.provisioning_status == Restaurant.ProvisioningStatus.PROVISIONED:
        return {"provisioned": True, "already_provisioned": True, "db_name": restaurant.database.db_name}

    validation = validate_restaurant_for_provisioning(restaurant, actor=actor, request=request)
    if not validation["valid"]:
        raise ValueError(" ; ".join(validation["errors"]))

    db_reg = restaurant.database
    db_reg.status = RestaurantDatabase.Status.PROVISIONING
    db_reg.last_error = ""
    db_reg.save(using="master", update_fields=["status", "last_error", "updated_at"])

    raw_password = owner_password or "".join(
        secrets.choice(string.ascii_letters + string.digits + "!@#$%") for _ in range(12)
    )

    try:
        _create_physical_database(db_reg)
        alias = make_tenant_alias(restaurant.restaurant_code)
        register_tenant_connection(
            alias=alias,
            db_name=db_reg.db_name,
            db_host=db_reg.db_host,
            db_port=db_reg.db_port,
            db_user=db_reg.db_user,
        )
        with tenant_db_context(alias, restaurant.restaurant_code):
            call_command("migrate", database=alias, interactive=False, verbosity=0)

            from apps.accounts.models import Employee, User

            phone = "".join(ch for ch in (restaurant.owner_mobile or restaurant.phone) if ch.isdigit()) or restaurant.owner_mobile
            owner_user, created = User.objects.using(alias).get_or_create(
                phone=phone,
                defaults={
                    "name": restaurant.owner_name,
                    "email": restaurant.owner_email or restaurant.email,
                    "user_type": User.UserType.EMPLOYEE,
                    "is_active": True,
                    "is_staff": True,
                    "is_superuser": False,
                },
            )
            owner_user.set_password(raw_password)
            owner_user.save(using=alias)

            Employee.objects.using(alias).get_or_create(
                user=owner_user,
                defaults={
                    "employee_code": restaurant.owner_username,
                    "role": Employee.Role.SUPER_ADMIN,
                    "department": "Management",
                    "job_title": "Owner",
                    "status": Employee.Status.ACTIVE,
                    "branch": None,
                },
            )

        db_reg.status = RestaurantDatabase.Status.ACTIVE
        db_reg.save(using="master", update_fields=["status", "updated_at"])

        sub = getattr(restaurant, "subscription", None)
        target_status = (
            Restaurant.Status.TRIAL
            if sub and sub.billing_cycle == RestaurantSubscription.BillingCycle.TRIAL
            else Restaurant.Status.ACTIVE
        )
        restaurant.provisioning_status = Restaurant.ProvisioningStatus.PROVISIONED
        restaurant.status = target_status
        restaurant.provisioned_at = timezone.now()
        restaurant.save(using="master", update_fields=["provisioning_status", "status", "provisioned_at", "updated_at"])

        record_saas_audit(
            "RESTAURANT_PROVISIONED",
            restaurant=restaurant,
            actor=actor,
            details={"db_name": db_reg.db_name, "owner_username": restaurant.owner_username},
            request=request,
        )
        record_saas_audit(
            "OWNER_CREATED",
            restaurant=restaurant,
            actor=actor,
            details={"owner_username": restaurant.owner_username},
            request=request,
        )
        enabled_features = list(
            RestaurantFeature.objects.using("master")
            .filter(restaurant=restaurant, enabled=True)
            .values_list("feature_name", flat=True)
        )
        return {
            "provisioned": True,
            "restaurant_name": restaurant.name,
            "restaurant_code": restaurant.restaurant_code,
            "db_name": db_reg.db_name,
            "owner_username": restaurant.owner_username,
            "temporary_password": raw_password if not owner_password else None,
            "login_url": f"/admin/login?restaurant={restaurant.restaurant_code}",
            "subscription_plan": sub.template_code if sub else "STARTER",
            "enabled_features": enabled_features,
        }
    except Exception as exc:
        db_reg.status = RestaurantDatabase.Status.FAILED
        db_reg.last_error = str(exc)
        db_reg.save(using="master", update_fields=["status", "last_error", "updated_at"])
        restaurant.provisioning_status = Restaurant.ProvisioningStatus.FAILED
        restaurant.save(using="master", update_fields=["provisioning_status", "updated_at"])
        raise


def get_tenant_limits_usage(restaurant: Restaurant) -> dict:
    limits, _ = RestaurantLimits.objects.using("master").get_or_create(restaurant=restaurant)
    current_branches = 0
    current_users = 0

    if restaurant.provisioning_status == Restaurant.ProvisioningStatus.PROVISIONED:
        try:
            db_reg = restaurant.database
            alias = make_tenant_alias(restaurant.restaurant_code)
            register_tenant_connection(alias, db_reg.db_name, db_reg.db_host, db_reg.db_port, db_reg.db_user)
            with tenant_db_context(alias, restaurant.restaurant_code):
                from apps.accounts.models import Employee
                from apps.branches.models import Branch

                current_branches = Branch.objects.using(alias).count()
                current_users = Employee.objects.using(alias).count()
        except Exception:
            pass

    def _pct(used, allowed):
        if not allowed:
            return 0.0
        return round(min(100.0, (used / allowed) * 100.0), 1)

    return {
        "allowed_branches": limits.allowed_branches,
        "current_branches": current_branches,
        "remaining_branches": max(0, limits.allowed_branches - current_branches),
        "branch_usage_pct": _pct(current_branches, limits.allowed_branches),
        "allowed_users": limits.allowed_users,
        "current_users": current_users,
        "remaining_users": max(0, limits.allowed_users - current_users),
        "user_usage_pct": _pct(current_users, limits.allowed_users),
        "allowed_pos_devices": limits.allowed_pos_devices,
        "allowed_kitchen_devices": limits.allowed_kitchen_devices,
    }


def refresh_database_size(db_reg: RestaurantDatabase) -> RestaurantDatabase:
    base_cfg = settings.DATABASES["default"]
    if "sqlite" in base_cfg.get("ENGINE", ""):
        return db_reg
    try:
        conn = pymysql.connect(
            host=db_reg.db_host or base_cfg.get("HOST", "127.0.0.1"),
            port=int(db_reg.db_port or base_cfg.get("PORT", 3306)),
            user=db_reg.db_user or base_cfg.get("USER", "root"),
            password=base_cfg.get("PASSWORD", ""),
        )
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT COALESCE(SUM(data_length + index_length) / 1024 / 1024, 0) "
                    "FROM information_schema.TABLES WHERE table_schema = %s",
                    (db_reg.db_name,),
                )
                row = cur.fetchone()
                mb = Decimal(str(round(float(row[0] or 0), 2)))
                db_reg.database_size_mb = mb
                db_reg.storage_used_mb = mb
                db_reg.save(using="master", update_fields=["database_size_mb", "storage_used_mb", "updated_at"])
        finally:
            conn.close()
    except Exception:
        pass
    return db_reg
