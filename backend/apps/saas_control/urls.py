from django.urls import path

from apps.saas_control.models import Restaurant
from apps.saas_control.views import (
    DevApplyTemplateView,
    DevAuditLogsView,
    DevBrandingView,
    DevCatalogView,
    DevDatabaseActionView,
    DevDatabaseListView,
    DevFeaturesView,
    DevLimitsView,
    DevLoginView,
    DevMeView,
    DevNotesView,
    DevOwnerActionView,
    DevOwnerView,
    DevPricingView,
    DevRefreshView,
    DevRestaurantArchiveView,
    DevRestaurantDetailView,
    DevRestaurantListCreateView,
    DevRestaurantProvisionView,
    DevRestaurantStatusActionView,
    DevRestaurantValidateView,
    DevSendCredentialsEmailView,
    DevSubscriptionActionView,
    DevSubscriptionView,
    TenantEntitlementsView,
)

urlpatterns = [
    # Developer Auth
    path("dev-admin/auth/login/", DevLoginView.as_view()),
    path("dev-admin/auth/refresh/", DevRefreshView.as_view()),
    path("dev-admin/auth/me/", DevMeView.as_view()),

    # Catalog & Templates
    path("dev-admin/catalog/", DevCatalogView.as_view()),

    # Restaurants & Provisioning
    path("dev-admin/restaurants/", DevRestaurantListCreateView.as_view()),
    path("dev-admin/restaurants/<int:pk>/", DevRestaurantDetailView.as_view()),
    path("dev-admin/restaurants/<int:pk>/activate/", DevRestaurantStatusActionView.as_view(action_status=Restaurant.Status.ACTIVE)),
    path("dev-admin/restaurants/<int:pk>/suspend/", DevRestaurantStatusActionView.as_view(action_status=Restaurant.Status.SUSPENDED)),
    path("dev-admin/restaurants/<int:pk>/validate/", DevRestaurantValidateView.as_view()),
    path("dev-admin/restaurants/<int:pk>/provision/", DevRestaurantProvisionView.as_view()),
    path("dev-admin/restaurants/<int:pk>/retry-provision/", DevRestaurantProvisionView.as_view()),
    path("dev-admin/restaurants/<int:pk>/archive/", DevRestaurantArchiveView.as_view()),
    path("dev-admin/restaurants/<int:pk>/send-credentials-email/", DevSendCredentialsEmailView.as_view()),

    # Owner Account (Tab 2)
    path("dev-admin/restaurants/<int:pk>/owner/", DevOwnerView.as_view()),
    path("dev-admin/restaurants/<int:pk>/owner/reset-password/", DevOwnerActionView.as_view(action="reset_password")),
    path("dev-admin/restaurants/<int:pk>/owner/generate-temp-password/", DevOwnerActionView.as_view(action="generate_temp_password")),
    path("dev-admin/restaurants/<int:pk>/owner/force-password-change/", DevOwnerActionView.as_view(action="force_password_change")),
    path("dev-admin/restaurants/<int:pk>/owner/unlock/", DevOwnerActionView.as_view(action="unlock")),

    # Feature Licensing (Tab 3)
    path("dev-admin/restaurants/<int:pk>/features/", DevFeaturesView.as_view()),
    path("dev-admin/restaurants/<int:pk>/features/apply-template/", DevApplyTemplateView.as_view()),

    # Subscription & Pricing (Tabs 4 & 5)
    path("dev-admin/restaurants/<int:pk>/subscription/", DevSubscriptionView.as_view()),
    path("dev-admin/restaurants/<int:pk>/subscription/renew/", DevSubscriptionActionView.as_view(action="renew")),
    path("dev-admin/restaurants/<int:pk>/subscription/extend/", DevSubscriptionActionView.as_view(action="extend")),
    path("dev-admin/restaurants/<int:pk>/subscription/upgrade/", DevSubscriptionActionView.as_view(action="upgrade")),
    path("dev-admin/restaurants/<int:pk>/subscription/downgrade/", DevSubscriptionActionView.as_view(action="downgrade")),
    path("dev-admin/restaurants/<int:pk>/pricing/", DevPricingView.as_view()),

    # Limits, Branding, Notes, Audit Logs (Tabs 6-9)
    path("dev-admin/restaurants/<int:pk>/limits/", DevLimitsView.as_view()),
    path("dev-admin/restaurants/<int:pk>/branding/", DevBrandingView.as_view()),
    path("dev-admin/restaurants/<int:pk>/notes/", DevNotesView.as_view()),
    path("dev-admin/restaurants/<int:pk>/audit-logs/", DevAuditLogsView.as_view()),

    # Database Management (Tab 10) - NO DELETE
    path("dev-admin/databases/", DevDatabaseListView.as_view()),
    path("dev-admin/databases/<int:pk>/backup/", DevDatabaseActionView.as_view(action="backup")),
    path("dev-admin/databases/<int:pk>/restore/", DevDatabaseActionView.as_view(action="restore")),
    path("dev-admin/databases/<int:pk>/archive/", DevDatabaseActionView.as_view(action="archive")),

    # Tenant Entitlements (Stage 5)
    path("tenant/entitlements/", TenantEntitlementsView.as_view()),
]
