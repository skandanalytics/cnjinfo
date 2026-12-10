from decimal import Decimal
from apps.saas_control.models import (
    FeatureDefinition,
    FeatureTemplate,
    FeatureTemplateItem,
)

# Master Feature Catalog (Every Foodie module + Future modules)
FEATURE_CATALOG = [
    # CORE OPERATIONS
    ("core.dashboard", "Dashboard", "CORE_OPERATIONS", "0.00", "0.00", 10, False, []),
    ("core.branch_management", "Branch Management", "CORE_OPERATIONS", "499.00", "4990.00", 20, False, []),
    ("core.menu_management", "Menu Management", "CORE_OPERATIONS", "499.00", "4990.00", 30, False, []),
    ("core.menu_availability", "Menu Availability", "CORE_OPERATIONS", "299.00", "2990.00", 40, False, ["core.menu_management"]),
    ("core.tables", "Tables", "CORE_OPERATIONS", "399.00", "3990.00", 50, False, []),
    ("core.take_orders", "Take Orders", "CORE_OPERATIONS", "499.00", "4990.00", 60, False, ["core.menu_management", "core.orders"]),
    ("core.orders", "Orders", "CORE_OPERATIONS", "499.00", "4990.00", 70, False, []),
    ("core.order_history", "Order History", "CORE_OPERATIONS", "199.00", "1990.00", 80, False, ["core.orders"]),
    ("core.billing", "Billing", "CORE_OPERATIONS", "499.00", "4990.00", 90, False, ["core.orders"]),
    ("core.customers", "Customers", "CORE_OPERATIONS", "299.00", "2990.00", 100, False, []),
    ("core.track_orders", "Track Orders", "CORE_OPERATIONS", "299.00", "2990.00", 110, False, ["core.orders"]),
    ("core.continue_orders", "Continue Orders", "CORE_OPERATIONS", "299.00", "2990.00", 120, False, ["core.orders"]),

    # CUSTOMER EXPERIENCE
    ("cust.auth", "Customer Authentication", "CUSTOMER_EXPERIENCE", "299.00", "2990.00", 200, False, []),
    ("cust.otp_login", "OTP Login", "CUSTOMER_EXPERIENCE", "399.00", "3990.00", 210, False, ["cust.auth"]),
    ("cust.guest_ordering", "Guest Ordering", "CUSTOMER_EXPERIENCE", "299.00", "2990.00", 220, False, ["core.orders"]),
    ("cust.profiles", "Customer Profiles", "CUSTOMER_EXPERIENCE", "199.00", "1990.00", 230, False, ["cust.auth"]),
    ("cust.search", "Customer Search", "CUSTOMER_EXPERIENCE", "199.00", "1990.00", 240, False, ["core.customers"]),
    ("cust.dine_in", "Dine In", "CUSTOMER_EXPERIENCE", "199.00", "1990.00", 250, False, ["core.orders", "core.tables"]),
    ("cust.takeaway", "Takeaway", "CUSTOMER_EXPERIENCE", "199.00", "1990.00", 260, False, ["core.orders"]),
    ("cust.self_service", "Self Service", "CUSTOMER_EXPERIENCE", "299.00", "2990.00", 270, False, ["core.orders"]),

    # QR
    ("qr.ordering", "QR Ordering", "QR", "599.00", "5990.00", 300, False, ["core.tables", "core.orders", "core.menu_management"]),
    ("qr.table_management", "QR Table Management", "QR", "299.00", "2990.00", 310, False, ["core.tables"]),
    ("qr.order_tracking", "QR Order Tracking", "QR", "299.00", "2990.00", 320, False, ["qr.ordering", "core.track_orders"]),

    # KITCHEN
    ("kitchen.queue", "Kitchen Queue", "KITCHEN", "499.00", "4990.00", 400, False, ["core.orders"]),
    ("kitchen.display", "Kitchen Display", "KITCHEN", "599.00", "5990.00", 410, False, ["core.orders", "kitchen.queue"]),
    ("kitchen.notifications", "Kitchen Notifications", "KITCHEN", "299.00", "2990.00", 420, False, ["kitchen.queue"]),

    # WORKFORCE
    ("workforce.employees", "Employee Management", "WORKFORCE", "399.00", "3990.00", 500, False, []),
    ("workforce.roles", "Role Management", "WORKFORCE", "199.00", "1990.00", 510, False, ["workforce.employees"]),
    ("workforce.permissions", "Permission Management", "WORKFORCE", "299.00", "2990.00", 520, False, ["workforce.employees", "workforce.roles"]),
    ("workforce.attendance", "Attendance", "WORKFORCE", "399.00", "3990.00", 530, False, ["workforce.employees"]),

    # ENGAGEMENT
    ("engage.coupons", "Coupons", "ENGAGEMENT", "399.00", "3990.00", 600, False, ["core.orders"]),
    ("engage.loyalty", "Loyalty", "ENGAGEMENT", "499.00", "4990.00", 610, False, ["core.customers"]),
    ("engage.feedback", "Feedback", "ENGAGEMENT", "199.00", "1990.00", 620, False, ["core.orders"]),
    ("engage.whatsapp", "WhatsApp", "ENGAGEMENT", "599.00", "5990.00", 630, False, []),
    ("engage.sms", "SMS", "ENGAGEMENT", "399.00", "3990.00", 640, False, []),

    # REPORTING
    ("report.reports", "Reports", "REPORTING", "399.00", "3990.00", 700, False, ["core.orders"]),
    ("report.analytics", "Analytics", "REPORTING", "599.00", "5990.00", 710, False, ["report.reports"]),
    ("report.notification_center", "Notification Center", "REPORTING", "299.00", "2990.00", 720, False, []),

    # PLATFORM
    ("platform.multi_branch", "Multi Branch", "PLATFORM", "999.00", "9990.00", 800, False, ["core.branch_management"]),
    ("platform.api_access", "API Access", "PLATFORM", "999.00", "9990.00", 810, False, []),
    ("platform.online_ordering", "Online Ordering", "PLATFORM", "799.00", "7990.00", 820, False, ["core.orders", "core.menu_management"]),
    ("platform.delivery_tracking", "Delivery Tracking", "PLATFORM", "599.00", "5990.00", 830, False, ["platform.online_ordering"]),

    # FUTURE
    ("future.inventory", "Inventory", "FUTURE", "699.00", "6990.00", 900, True, []),
    ("future.vendor_management", "Vendor Management", "FUTURE", "499.00", "4990.00", 910, True, ["future.inventory"]),
    ("future.purchase_orders", "Purchase Orders", "FUTURE", "499.00", "4990.00", 920, True, ["future.inventory", "future.vendor_management"]),
    ("future.recipe_costing", "Recipe Costing", "FUTURE", "599.00", "5990.00", 930, True, ["future.inventory", "core.menu_management"]),
    ("future.franchise", "Franchise", "FUTURE", "1499.00", "14990.00", 940, True, ["platform.multi_branch"]),
    ("future.white_label", "White Label", "FUTURE", "1999.00", "19990.00", 950, True, []),
    ("future.custom_domains", "Custom Domains", "FUTURE", "999.00", "9990.00", 960, True, ["future.white_label"]),
    ("future.email_templates", "Email Templates", "FUTURE", "299.00", "2990.00", 970, True, []),
    ("future.notification_templates", "Notification Templates", "FUTURE", "299.00", "2990.00", 980, True, []),
]

ALL_ACTIVE_KEYS = {row[0] for row in FEATURE_CATALOG if not row[6]}

STARTER_KEYS = {
    "core.dashboard", "core.branch_management", "core.menu_management", "core.menu_availability",
    "core.tables", "core.take_orders", "core.orders", "core.order_history", "core.billing",
    "core.customers", "core.track_orders", "cust.auth", "cust.guest_ordering", "cust.dine_in",
    "cust.takeaway", "kitchen.queue", "workforce.employees",
}

PROFESSIONAL_KEYS = STARTER_KEYS | {
    "core.continue_orders", "cust.otp_login", "cust.profiles", "cust.search", "cust.self_service",
    "qr.ordering", "qr.table_management", "qr.order_tracking",
    "kitchen.display", "kitchen.notifications",
    "workforce.roles", "workforce.permissions",
    "engage.coupons", "engage.whatsapp", "report.reports", "report.analytics", "report.notification_center",
}

TEMPLATE_DEFINITIONS = [
    ("STARTER", "Starter", "PLAN", "1499.00", "14990.00", "Essential single-branch POS, tables, menu & kitchen.", STARTER_KEYS),
    ("PROFESSIONAL", "Professional", "PLAN", "3499.00", "34990.00", "Full dine-in, QR ordering, coupons, analytics & WhatsApp.", PROFESSIONAL_KEYS),
    ("ENTERPRISE", "Enterprise", "PLAN", "6999.00", "69990.00", "Complete multi-branch suite with API & online ordering.", ALL_ACTIVE_KEYS),
    ("CUSTOM", "Custom", "PLAN", "0.00", "0.00", "Build a tailored feature mix with per-feature pricing.", STARTER_KEYS),

    # Restaurant Type Templates
    ("RESTAURANT", "Restaurant", "RESTAURANT_TYPE", "2999.00", "29990.00", "Full-service dine-in, tables, QR, kitchen & billing.", PROFESSIONAL_KEYS),
    ("CAFE", "Cafe", "RESTAURANT_TYPE", "1999.00", "19990.00", "Counter POS, takeaway, self-service & loyalty-ready.", STARTER_KEYS | {"cust.self_service", "engage.coupons"}),
    ("BAKERY", "Bakery", "RESTAURANT_TYPE", "1799.00", "17990.00", "Quick counter billing, menu availability & coupons.", STARTER_KEYS | {"engage.coupons"}),
    ("CLOUD_KITCHEN", "Cloud Kitchen", "RESTAURANT_TYPE", "2499.00", "24990.00", "Orders, kitchen display, online ordering & delivery tracking.", {
        "core.dashboard", "core.branch_management", "core.menu_management", "core.menu_availability",
        "core.take_orders", "core.orders", "core.order_history", "core.billing", "core.customers",
        "core.track_orders", "cust.auth", "cust.otp_login", "cust.takeaway",
        "kitchen.queue", "kitchen.display", "kitchen.notifications",
        "workforce.employees", "engage.coupons", "report.reports", "report.analytics",
        "platform.online_ordering", "platform.delivery_tracking",
    }),
    ("FOOD_COURT", "Food Court", "RESTAURANT_TYPE", "2999.00", "29990.00", "Self-service, QR ordering, takeaway & fast kitchen queue.", STARTER_KEYS | {"cust.self_service", "qr.ordering", "qr.order_tracking", "kitchen.display"}),
    ("BAR", "Bar", "RESTAURANT_TYPE", "2999.00", "29990.00", "Table management, continue orders, kitchen/bar queue & billing.", PROFESSIONAL_KEYS),
]


def seed_feature_catalog():
    """Idempotently populate FeatureDefinition and FeatureTemplate tables in Master DB."""
    feature_map = {}
    for key, name, cat, m_price, y_price, order, is_future, deps in FEATURE_CATALOG:
        obj, _ = FeatureDefinition.objects.using("master").update_or_create(
            feature_key=key,
            defaults={
                "feature_name": name,
                "category": cat,
                "monthly_price": Decimal(m_price),
                "yearly_price": Decimal(y_price),
                "display_order": order,
                "future_feature": is_future,
                "depends_on": deps,
                "default_enabled": not is_future,
            },
        )
        feature_map[key] = obj

    for code, name, kind, m_base, y_base, desc, enabled_keys in TEMPLATE_DEFINITIONS:
        tmpl, _ = FeatureTemplate.objects.using("master").update_or_create(
            code=code,
            defaults={
                "name": name,
                "template_kind": kind,
                "base_monthly_price": Decimal(m_base),
                "base_yearly_price": Decimal(y_base),
                "description": desc,
                "is_active": True,
            },
        )
        for key, f_obj in feature_map.items():
            FeatureTemplateItem.objects.using("master").update_or_create(
                template=tmpl,
                feature=f_obj,
                defaults={"enabled": key in enabled_keys},
            )
