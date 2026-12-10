import os
from django.core.management.base import BaseCommand
from apps.saas_control.catalog import seed_feature_catalog
from apps.saas_control.models import DeveloperUser


class Command(BaseCommand):
    help = "Seed Developer Super Admin user and Master Feature Catalog in foodie_master."

    def add_arguments(self, parser):
        parser.add_argument("--username", default=os.getenv("DEV_ADMIN_USERNAME", "devadmin"))
        parser.add_argument("--email", default=os.getenv("DEV_ADMIN_EMAIL", "devadmin@foodie.local"))
        parser.add_argument("--password", default=os.getenv("DEV_ADMIN_PASSWORD", "DevAdmin@123"))

    def handle(self, *args, **options):
        seed_feature_catalog()
        username = options["username"].strip()
        email = options["email"].strip()
        password = options["password"]

        dev, created = DeveloperUser.objects.using("master").get_or_create(
            username=username,
            defaults={"email": email, "full_name": "Developer Super Admin", "is_active": True},
        )
        if created or password:
            dev.set_password(password)
            dev.save(using="master")
        self.stdout.write(
            self.style.SUCCESS(
                f"Developer Super Admin '{dev.username}' ready in master DB (created={created}). Feature catalog seeded."
            )
        )
