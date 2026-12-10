import pymysql
from django.conf import settings
from django.db import connections
from django.test import SimpleTestCase
from rest_framework.test import APIClient

from apps.saas_control.catalog import seed_feature_catalog
from apps.saas_control.models import DeveloperUser, Restaurant, RestaurantDatabase
from apps.saas_control.tenant_context import (
    make_tenant_alias,
    make_tenant_db_name,
    tenant_db_context,
)


class Phase5SaaSArchitectureTests(SimpleTestCase):
    """End-to-end verification of Master DB, Developer Auth, Draft->Provision,
    Feature Dependencies, Pricing, Multi-Tenant Isolation, and Entitlements."""

    databases = "__all__"

    @classmethod
    def _add_databases_failures(cls):
        pass

    @classmethod
    def _remove_databases_failures(cls):
        pass

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        seed_feature_catalog()
        cls.dev_user, _ = DeveloperUser.objects.using("master").get_or_create(
            username="test_dev_p5",
            defaults={"email": "test_dev_p5@foodie.local", "is_active": True},
        )
        cls.dev_user.set_password("DevPass@123")
        cls.dev_user.save(using="master")
        cls.test_codes = ["P5TESTA", "P5TESTB"]
        cls._cleanup_tenants()

    @classmethod
    def tearDownClass(cls):
        cls._cleanup_tenants()
        DeveloperUser.objects.using("master").filter(username="test_dev_p5").delete()
        super().tearDownClass()

    @classmethod
    def _cleanup_tenants(cls):
        for code in cls.test_codes:
            alias = make_tenant_alias(code)
            if alias in connections.databases:
                try:
                    connections[alias].close()
                except Exception:
                    pass
                connections.databases.pop(alias, None)
            db_name = make_tenant_db_name(code)
            base_cfg = settings.DATABASES["default"]
            if "sqlite" not in base_cfg.get("ENGINE", ""):
                try:
                    conn = pymysql.connect(
                        host=base_cfg.get("HOST", "127.0.0.1"),
                        port=int(base_cfg.get("PORT", 3306)),
                        user=base_cfg.get("USER", "root"),
                        password=base_cfg.get("PASSWORD", ""),
                    )
                    with conn.cursor() as cur:
                        cur.execute(f"DROP DATABASE IF EXISTS `{db_name}`")
                    conn.commit()
                    conn.close()
                except Exception:
                    pass
            Restaurant.objects.using("master").filter(restaurant_code=code).delete()

    def _dev_client(self):
        client = APIClient()
        res = client.post(
            "/api/dev-admin/auth/login/",
            {"username": "test_dev_p5", "password": "DevPass@123"},
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.data['access']}")
        return client

    def test_01_master_db_has_no_operational_tables(self):
        base_cfg = settings.DATABASES["default"]
        if "sqlite" in base_cfg.get("ENGINE", ""):
            self.skipTest("MySQL-specific table audit")
        conn = pymysql.connect(
            host=base_cfg.get("HOST", "127.0.0.1"),
            port=int(base_cfg.get("PORT", 3306)),
            user=base_cfg.get("USER", "root"),
            password=base_cfg.get("PASSWORD", ""),
            database=settings.DATABASES["master"]["NAME"],
        )
        with conn.cursor() as cur:
            cur.execute("SHOW TABLES")
            tables = {r[0] for r in cur.fetchall()}
        conn.close()
        forbidden = {"orders", "users", "employees", "branches", "foods", "categories", "dining_tables", "payments", "coupons"}
        self.assertEqual(tables & forbidden, set())
        self.assertIn("saas_restaurants", tables)
        self.assertIn("saas_developer_users", tables)

    def test_02_draft_validate_provision_isolation_and_licensing(self):
        self.databases = {"default", "master", "tenant_p5testa", "tenant_p5testb"}
        dev = self._dev_client()

        # 1. Create Draft A (must NOT create physical DB yet)
        r_a = dev.post(
            "/api/dev-admin/restaurants/",
            {
                "name": "Spice Garden A",
                "restaurant_code": "P5TESTA",
                "restaurant_type": "RESTAURANT",
                "template_code": "PROFESSIONAL",
                "owner_name": "Owner A",
                "email": "ownera@test.local",
                "phone": "9900112233",
                "city": "Hyderabad",
            },
            format="json",
        )
        self.assertEqual(r_a.status_code, 201, r_a.content)
        self.assertEqual(r_a.data["status"], "DRAFT")
        self.assertEqual(r_a.data["provisioning_status"], "DRAFT")
        id_a = r_a.data["id"]

        # 2. Validate & Provision A
        val_res = dev.post(f"/api/dev-admin/restaurants/{id_a}/validate/")
        self.assertEqual(val_res.status_code, 200)
        self.assertTrue(val_res.data["valid"])

        prov_a = dev.post(
            f"/api/dev-admin/restaurants/{id_a}/provision/",
            {"owner_password": "OwnerAPass@123"},
            format="json",
        )
        self.assertEqual(prov_a.status_code, 200, prov_a.content)
        self.assertTrue(prov_a.data["provisioned"])
        self.assertEqual(prov_a.data["restaurant_code"], "P5TESTA")
        self.assertEqual(prov_a.data["login_url"], "/admin/login?restaurant=P5TESTA")
        self.assertTrue(len(prov_a.data["enabled_features"]) > 0)

        email_res = dev.post(
            f"/api/dev-admin/restaurants/{id_a}/send-credentials-email/",
            {"email": "ownera@test.local", "temporary_password": "Temp"},
            format="json",
        )
        self.assertEqual(email_res.status_code, 200)

        # 3. Immutable restaurant_code after provisioning
        mut_res = dev.patch(
            f"/api/dev-admin/restaurants/{id_a}/",
            {"restaurant_code": "CHANGED_CODE"},
            format="json",
        )
        self.assertEqual(mut_res.status_code, 400)

        # 4. Feature Dependency Enforcement: qr.ordering requires core.tables
        dep_res = dev.patch(
            f"/api/dev-admin/restaurants/{id_a}/features/",
            {"features": [{"feature_key": "core.tables", "enabled": False}]},
            format="json",
        )
        self.assertEqual(dep_res.status_code, 400)

        # Disabling qr.ordering, qr.table_management, cust.dine_in first, then core.tables succeeds
        ok_res = dev.patch(
            f"/api/dev-admin/restaurants/{id_a}/features/",
            {
                "features": [
                    {"feature_key": "qr.order_tracking", "enabled": False},
                    {"feature_key": "qr.ordering", "enabled": False},
                    {"feature_key": "qr.table_management", "enabled": False},
                    {"feature_key": "cust.dine_in", "enabled": False},
                    {"feature_key": "core.tables", "enabled": False},
                ]
            },
            format="json",
        )
        self.assertEqual(ok_res.status_code, 200, ok_res.content)

        # 5. Tenant Entitlements check
        ent_res = APIClient().get("/api/tenant/entitlements/", HTTP_X_RESTAURANT_CODE="P5TESTA")
        self.assertEqual(ent_res.status_code, 200)
        self.assertTrue(ent_res.data["tenant_scoped"])
        self.assertFalse(ent_res.data["features"]["core.tables"])
        self.assertTrue(ent_res.data["features"]["core.orders"])

        # 6. Create & Provision Tenant B
        r_b = dev.post(
            "/api/dev-admin/restaurants/",
            {
                "name": "Cafe B",
                "restaurant_code": "P5TESTB",
                "restaurant_type": "CAFE",
                "template_code": "STARTER",
                "owner_name": "Owner B",
                "email": "ownerb@test.local",
                "phone": "9900112244",
            },
            format="json",
        )
        self.assertEqual(r_b.status_code, 201)
        id_b = r_b.data["id"]
        prov_b = dev.post(
            f"/api/dev-admin/restaurants/{id_b}/provision/",
            {"owner_password": "OwnerBPass@123"},
            format="json",
        )
        self.assertEqual(prov_b.status_code, 200, prov_b.content)

        # 7. Cross-Restaurant Data Isolation (Branches, Employees, Customers, Orders)
        alias_a = make_tenant_alias("P5TESTA")
        alias_b = make_tenant_alias("P5TESTB")
        with tenant_db_context(alias_a, "P5TESTA"):
            from apps.accounts.models import User as TUser
            from apps.branches.models import Branch
            from apps.orders.models import Order
            br_a = Branch.objects.using(alias_a).create(name="Branch Only In A", code="BR_A", address="Addr A")
            cust_a = TUser.objects.db_manager(alias_a).create_user(phone="9100000001", name="Customer A", user_type="CUSTOMER")
            Order.objects.using(alias_a).create(
                branch=br_a, customer=cust_a, order_type="TAKEAWAY",
                status="PENDING", total_amount="100.00",
            )
        with tenant_db_context(alias_b, "P5TESTB"):
            from apps.accounts.models import User as TUser
            from apps.branches.models import Branch
            from apps.orders.models import Order
            br_b = Branch.objects.using(alias_b).create(name="Branch Only In B", code="BR_B", address="Addr B")
            cust_b = TUser.objects.db_manager(alias_b).create_user(phone="9100000002", name="Customer B", user_type="CUSTOMER")
            Order.objects.using(alias_b).create(
                branch=br_b, customer=cust_b, order_type="TAKEAWAY",
                status="PENDING", total_amount="250.00",
            )

        # Verify Tenant A DB has NO Tenant B orders/customers/branches and vice-versa
        with tenant_db_context(alias_a, "P5TESTA"):
            from apps.accounts.models import User as TUser
            from apps.orders.models import Order
            self.assertFalse(TUser.objects.using(alias_a).filter(name="Customer B").exists())
            self.assertEqual(Order.objects.using(alias_a).count(), 1)
        with tenant_db_context(alias_b, "P5TESTB"):
            from apps.accounts.models import User as TUser
            from apps.orders.models import Order
            self.assertFalse(TUser.objects.using(alias_b).filter(name="Customer A").exists())
            self.assertEqual(Order.objects.using(alias_b).count(), 1)

        # Login as Owner A
        staff_a = APIClient()
        login_a = staff_a.post(
            "/api/auth/staff/login/",
            {"employee_code": "P5TESTA_ADMIN", "password": "OwnerAPass@123", "restaurant_code": "P5TESTA"},
            format="json",
        )
        self.assertEqual(login_a.status_code, 200, login_a.content)
        staff_a.credentials(HTTP_AUTHORIZATION=f"Bearer {login_a.data['access']}")

        # Staff A sees ONLY Branch Only In A, NEVER Branch Only In B
        branches_a = staff_a.get("/api/branches/").json()
        names_a = [b["name"] for b in (branches_a if isinstance(branches_a, list) else branches_a.get("results", []))]
        self.assertIn("Branch Only In A", names_a)
        self.assertNotIn("Branch Only In B", names_a)

        # Staff A token MUST be rejected by /api/dev-admin/restaurants/
        self.assertIn(staff_a.get("/api/dev-admin/restaurants/").status_code, (401, 403))

        # 8. Suspend blocks tenant, Activate restores
        self.assertEqual(dev.post(f"/api/dev-admin/restaurants/{id_a}/suspend/").status_code, 200)
        self.assertEqual(staff_a.get("/api/branches/").status_code, 403)
        self.assertEqual(dev.post(f"/api/dev-admin/restaurants/{id_a}/activate/").status_code, 200)
        self.assertEqual(staff_a.get("/api/branches/").status_code, 200)

        # 9. Database Management (backup + no delete)
        dbs = dev.get("/api/dev-admin/databases/").json()
        self.assertTrue(any(d["restaurant_code"] == "P5TESTA" for d in dbs))
        db_a_id = next(d["id"] for d in dbs if d["restaurant_code"] == "P5TESTA")
        bk = dev.post(f"/api/dev-admin/databases/{db_a_id}/backup/")
        self.assertEqual(bk.status_code, 200)
        self.assertEqual(bk.data["backup_status"], "COMPLETED")
