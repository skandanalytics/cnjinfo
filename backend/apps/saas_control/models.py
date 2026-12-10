from decimal import Decimal
from django.contrib.auth.hashers import check_password as django_check_password
from django.contrib.auth.hashers import make_password as django_make_password
from django.db import models
from django.utils import timezone


MONEY = dict(max_digits=12, decimal_places=2, default=Decimal("0.00"))


class DeveloperUser(models.Model):
    """Isolated Developer Super Admin identity stored ONLY in foodie_master.
    Completely separate from tenant accounts.User, Employee, and SUPER_ADMIN."""

    username = models.CharField(max_length=80, unique=True)
    email = models.EmailField(max_length=255, unique=True)
    mobile = models.CharField(max_length=30, blank=True, default="")
    full_name = models.CharField(max_length=150, blank=True, default="")
    password_hash = models.CharField(max_length=255)
    is_active = models.BooleanField(default=True)
    last_login = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "saas_developer_users"
        ordering = ["username"]

    @property
    def is_authenticated(self):
        return True

    @property
    def is_anonymous(self):
        return False

    def set_password(self, raw_password):
        self.password_hash = django_make_password(raw_password)

    def check_password(self, raw_password):
        return django_check_password(raw_password, self.password_hash)

    def __str__(self):
        return f"Developer({self.username})"


class Restaurant(models.Model):
    """Master registry entry for a SaaS tenant restaurant."""

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        TRIAL = "TRIAL", "Trial"
        ACTIVE = "ACTIVE", "Active"
        SUSPENDED = "SUSPENDED", "Suspended"
        EXPIRED = "EXPIRED", "Expired"
        ARCHIVED = "ARCHIVED", "Archived"

    class ProvisioningStatus(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        CONFIGURED = "CONFIGURED", "Configured"
        READY_FOR_PROVISIONING = "READY_FOR_PROVISIONING", "Ready For Provisioning"
        PROVISIONED = "PROVISIONED", "Provisioned"
        FAILED = "FAILED", "Failed"
        ARCHIVED = "ARCHIVED", "Archived"

    class RestaurantType(models.TextChoices):
        RESTAURANT = "RESTAURANT", "Restaurant"
        CAFE = "CAFE", "Cafe"
        BAKERY = "BAKERY", "Bakery"
        CLOUD_KITCHEN = "CLOUD_KITCHEN", "Cloud Kitchen"
        FOOD_COURT = "FOOD_COURT", "Food Court"
        BAR = "BAR", "Bar"

    name = models.CharField(max_length=255)
    restaurant_code = models.CharField(max_length=40, unique=True)
    restaurant_type = models.CharField(
        max_length=30, choices=RestaurantType.choices, default=RestaurantType.RESTAURANT
    )
    owner_name = models.CharField(max_length=255)
    email = models.EmailField(max_length=255)
    phone = models.CharField(max_length=30)
    address = models.TextField(blank=True, default="")
    city = models.CharField(max_length=120, blank=True, default="")
    gst_number = models.CharField(max_length=50, blank=True, default="")
    fssai_number = models.CharField(max_length=50, blank=True, default="")

    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)
    provisioning_status = models.CharField(
        max_length=30, choices=ProvisioningStatus.choices, default=ProvisioningStatus.DRAFT
    )

    # Owner Account snapshot (synced with tenant DB SUPER_ADMIN on/after provisioning)
    owner_username = models.CharField(max_length=80, blank=True, default="")
    owner_email = models.EmailField(max_length=255, blank=True, default="")
    owner_mobile = models.CharField(max_length=30, blank=True, default="")
    owner_last_login = models.DateTimeField(null=True, blank=True)
    owner_status = models.CharField(max_length=30, default="ACTIVE")
    force_password_change = models.BooleanField(default=False)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    provisioned_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "saas_restaurants"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["restaurant_code"]),
            models.Index(fields=["status"]),
            models.Index(fields=["provisioning_status"]),
        ]

    @property
    def is_code_immutable(self):
        return self.provisioning_status in {
            self.ProvisioningStatus.PROVISIONED,
            self.ProvisioningStatus.ARCHIVED,
        }

    def __str__(self):
        return f"{self.name} ({self.restaurant_code})"


class RestaurantDatabase(models.Model):
    """Database registry mapping a restaurant to its independent tenant database."""

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        PROVISIONING = "PROVISIONING", "Provisioning"
        ACTIVE = "ACTIVE", "Active"
        FAILED = "FAILED", "Failed"
        ARCHIVED = "ARCHIVED", "Archived"

    class BackupStatus(models.TextChoices):
        NONE = "NONE", "None"
        SCHEDULED = "SCHEDULED", "Scheduled"
        COMPLETED = "COMPLETED", "Completed"
        FAILED = "FAILED", "Failed"

    restaurant = models.OneToOneField(Restaurant, on_delete=models.CASCADE, related_name="database")
    db_name = models.CharField(max_length=120, unique=True)
    db_host = models.CharField(max_length=255, default="127.0.0.1")
    db_port = models.CharField(max_length=10, default="3306")
    db_user = models.CharField(max_length=120, default="root")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)
    database_size_mb = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    storage_used_mb = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    last_backup_at = models.DateTimeField(null=True, blank=True)
    next_scheduled_backup_at = models.DateTimeField(null=True, blank=True)
    backup_status = models.CharField(max_length=20, choices=BackupStatus.choices, default=BackupStatus.NONE)
    last_error = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "saas_restaurant_databases"
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.db_name} ({self.status})"


class FeatureDefinition(models.Model):
    """Master catalog of all licensable Foodie modules and future modules."""

    class Category(models.TextChoices):
        CORE_OPERATIONS = "CORE_OPERATIONS", "Core Operations"
        CUSTOMER_EXPERIENCE = "CUSTOMER_EXPERIENCE", "Customer Experience"
        QR = "QR", "QR"
        KITCHEN = "KITCHEN", "Kitchen"
        WORKFORCE = "WORKFORCE", "Workforce"
        ENGAGEMENT = "ENGAGEMENT", "Engagement"
        REPORTING = "REPORTING", "Reporting"
        PLATFORM = "PLATFORM", "Platform"
        FUTURE = "FUTURE", "Future"

    feature_key = models.CharField(max_length=100, unique=True)
    feature_name = models.CharField(max_length=150)
    category = models.CharField(max_length=40, choices=Category.choices)
    monthly_price = models.DecimalField(**MONEY)
    yearly_price = models.DecimalField(**MONEY)
    display_order = models.PositiveIntegerField(default=0)
    future_feature = models.BooleanField(default=False)
    depends_on = models.JSONField(default=list, blank=True)
    default_enabled = models.BooleanField(default=True)
    description = models.TextField(blank=True, default="")

    class Meta:
        db_table = "saas_feature_definitions"
        ordering = ["display_order", "feature_key"]

    def __str__(self):
        return f"{self.feature_key} ({self.category})"


class FeatureTemplate(models.Model):
    """Reusable feature templates for plan tiers and restaurant types."""

    class TemplateKind(models.TextChoices):
        PLAN = "PLAN", "Plan Tier"
        RESTAURANT_TYPE = "RESTAURANT_TYPE", "Restaurant Type"

    code = models.CharField(max_length=50, unique=True)
    name = models.CharField(max_length=120)
    template_kind = models.CharField(max_length=30, choices=TemplateKind.choices, default=TemplateKind.PLAN)
    base_monthly_price = models.DecimalField(**MONEY)
    base_yearly_price = models.DecimalField(**MONEY)
    description = models.TextField(blank=True, default="")
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "saas_feature_templates"
        ordering = ["template_kind", "code"]

    def __str__(self):
        return f"{self.name} ({self.code})"


class FeatureTemplateItem(models.Model):
    template = models.ForeignKey(FeatureTemplate, on_delete=models.CASCADE, related_name="items")
    feature = models.ForeignKey(FeatureDefinition, on_delete=models.CASCADE, related_name="template_items")
    enabled = models.BooleanField(default=True)

    class Meta:
        db_table = "saas_feature_template_items"
        constraints = [
            models.UniqueConstraint(fields=["template", "feature"], name="uq_template_feature")
        ]


class RestaurantFeature(models.Model):
    """Per-restaurant feature licensing state and pricing."""

    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE, related_name="features")
    feature_key = models.CharField(max_length=100)
    feature_name = models.CharField(max_length=150)
    category = models.CharField(max_length=40, default=FeatureDefinition.Category.CORE_OPERATIONS)
    enabled = models.BooleanField(default=True)
    monthly_price = models.DecimalField(**MONEY)
    yearly_price = models.DecimalField(**MONEY)
    display_order = models.PositiveIntegerField(default=0)
    future_feature = models.BooleanField(default=False)
    depends_on = models.JSONField(default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "saas_restaurant_features"
        ordering = ["display_order", "feature_key"]
        constraints = [
            models.UniqueConstraint(fields=["restaurant", "feature_key"], name="uq_restaurant_feature_key")
        ]


class RestaurantSubscription(models.Model):
    """Subscription lifecycle and calculated pricing totals for a restaurant."""

    class BillingCycle(models.TextChoices):
        TRIAL = "TRIAL", "Trial"
        MONTHLY = "MONTHLY", "Monthly"
        QUARTERLY = "QUARTERLY", "Quarterly"
        HALF_YEARLY = "HALF_YEARLY", "Half Yearly"
        YEARLY = "YEARLY", "Yearly"

    class Status(models.TextChoices):
        TRIAL = "TRIAL", "Trial"
        ACTIVE = "ACTIVE", "Active"
        EXPIRING_SOON = "EXPIRING_SOON", "Expiring Soon"
        EXPIRED = "EXPIRED", "Expired"
        SUSPENDED = "SUSPENDED", "Suspended"

    restaurant = models.OneToOneField(Restaurant, on_delete=models.CASCADE, related_name="subscription")
    template_code = models.CharField(max_length=50, default="STARTER")
    restaurant_type_template = models.CharField(max_length=50, default="RESTAURANT")
    billing_cycle = models.CharField(max_length=20, choices=BillingCycle.choices, default=BillingCycle.TRIAL)
    start_date = models.DateField(default=timezone.localdate)
    end_date = models.DateField(null=True, blank=True)
    expiry_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.TRIAL)

    base_plan_monthly = models.DecimalField(**MONEY)
    base_plan_yearly = models.DecimalField(**MONEY)
    feature_addons_monthly = models.DecimalField(**MONEY)
    feature_addons_yearly = models.DecimalField(**MONEY)
    monthly_total = models.DecimalField(**MONEY)
    yearly_total = models.DecimalField(**MONEY)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "saas_restaurant_subscriptions"

    @property
    def days_remaining(self):
        target = self.expiry_date or self.end_date
        if not target:
            return 0
        delta = (target - timezone.localdate()).days
        return max(0, delta)


class RestaurantLimits(models.Model):
    """Configuration-only resource limits per restaurant."""

    restaurant = models.OneToOneField(Restaurant, on_delete=models.CASCADE, related_name="limits")
    allowed_branches = models.PositiveIntegerField(default=1)
    allowed_users = models.PositiveIntegerField(default=10)
    allowed_pos_devices = models.PositiveIntegerField(default=2)
    allowed_kitchen_devices = models.PositiveIntegerField(default=2)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "saas_restaurant_limits"


class RestaurantBranding(models.Model):
    """White-label branding metadata stored per restaurant (no UI rebranding yet)."""

    restaurant = models.OneToOneField(Restaurant, on_delete=models.CASCADE, related_name="branding")
    logo_url = models.URLField(max_length=1000, blank=True, default="")
    application_name = models.CharField(max_length=150, blank=True, default="Foodie")
    primary_color = models.CharField(max_length=20, blank=True, default="#F20D2D")
    secondary_color = models.CharField(max_length=20, blank=True, default="#101B29")
    email_header_logo_url = models.URLField(max_length=1000, blank=True, default="")
    login_banner_url = models.URLField(max_length=1000, blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "saas_restaurant_branding"


class DeveloperNote(models.Model):
    """Internal developer-only notes. Never exposed to restaurant users."""

    class Tag(models.TextChoices):
        TRAINING_COMPLETE = "TRAINING_COMPLETE", "Training Complete"
        RENEWAL_PENDING = "RENEWAL_PENDING", "Renewal Pending"
        FEATURE_REQUESTED = "FEATURE_REQUESTED", "Feature Requested"
        FUTURE_UPGRADE_REQUESTED = "FUTURE_UPGRADE_REQUESTED", "Future Upgrade Requested"
        GENERAL = "GENERAL", "General"

    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE, related_name="developer_notes")
    author = models.ForeignKey(DeveloperUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    tag = models.CharField(max_length=40, choices=Tag.choices, default=Tag.GENERAL)
    note = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "saas_developer_notes"
        ordering = ["-created_at"]


class SaaSAuditLog(models.Model):
    """Immutable audit log for all Developer Super Admin actions."""

    restaurant = models.ForeignKey(
        Restaurant, on_delete=models.SET_NULL, null=True, blank=True, related_name="audit_logs"
    )
    actor = models.ForeignKey(DeveloperUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    action = models.CharField(max_length=100)
    entity_type = models.CharField(max_length=60, default="Restaurant")
    entity_id = models.CharField(max_length=60, blank=True, default="")
    details = models.JSONField(default=dict, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "saas_audit_logs"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["restaurant", "created_at"]),
            models.Index(fields=["action"]),
        ]
