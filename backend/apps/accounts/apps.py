import os

from django.apps import AppConfig
from django.db.models.signals import post_migrate


def ensure_default_admin(sender, **kwargs):
    """Optionally provision an initial Super Admin ONLY when explicit env credentials are set."""
    phone = (os.getenv("INITIAL_SUPERADMIN_PHONE") or "").strip()
    password = os.getenv("INITIAL_SUPERADMIN_PASSWORD") or ""
    if not phone or not password:
        return
    try:
        from apps.accounts.models import User, Employee
        from apps.accounts.phone import normalize_phone

        normalized_phone = normalize_phone(phone)
        if not Employee.objects.filter(
            role__in=[Employee.Role.SUPER_ADMIN, Employee.Role.ADMIN],
            status=Employee.Status.ACTIVE,
        ).exists():
            user = User.objects.filter(phone=normalized_phone).first()
            if not user:
                user = User.objects.create_user(
                    phone=normalized_phone,
                    password=password,
                    name=(os.getenv("INITIAL_SUPERADMIN_NAME") or "Super Admin").strip() or "Super Admin",
                    email=(os.getenv("INITIAL_SUPERADMIN_EMAIL") or "").strip() or None,
                    user_type=User.UserType.EMPLOYEE,
                    is_staff=True,
                    is_superuser=True,
                )
            else:
                user.user_type = User.UserType.EMPLOYEE
                user.is_staff = True
                user.is_superuser = True
                user.set_password(password)
                user.save()

            Employee.objects.update_or_create(
                user=user,
                defaults={
                    "employee_code": "ADMIN",
                    "role": Employee.Role.SUPER_ADMIN,
                    "status": Employee.Status.ACTIVE,
                },
            )
    except Exception:
        pass


class AccountsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.accounts"
    label = "accounts"

    def ready(self):
        post_migrate.connect(ensure_default_admin, sender=self)

