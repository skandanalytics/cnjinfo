from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import Employee, User
from apps.accounts.services import issue_tokens
from apps.branches.models import Branch, DiningTable


class Phase5BranchContextAndIsolationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.branch_a = Branch.objects.create(
            name="Koramangala",
            code="KRM01",
            address="100 Koramangala Rd",
            city="Bengaluru",
            contact_number="+919876545001",
            opening_hours="09:00 AM - 11:00 PM",
            is_primary=True,
            is_active=True,
        )
        self.branch_b = Branch.objects.create(
            name="Indiranagar",
            code="IND02",
            address="200 Indiranagar Rd",
            city="Bengaluru",
            contact_number="+919876545002",
            opening_hours="09:00 AM - 11:00 PM",
            is_primary=False,
            is_active=True,
        )
        self.table_a = DiningTable.objects.create(
            branch=self.branch_a,
            table_number="A1",
            capacity=4,
            status=DiningTable.Status.AVAILABLE,
            is_active=True,
        )
        self.table_b = DiningTable.objects.create(
            branch=self.branch_b,
            table_number="B1",
            capacity=4,
            status=DiningTable.Status.AVAILABLE,
            is_active=True,
        )

        self.super_admin = User.objects.create_user(
            phone="+919876545010",
            password="SuperPass!2026",
            name="Super Admin",
            user_type=User.UserType.EMPLOYEE,
            is_staff=True,
            is_superuser=True,
        )
        self.branch_admin_a = User.objects.create_user(
            phone="+919876545011",
            password="AdminAPass!2026",
            name="Branch A Admin",
            user_type=User.UserType.EMPLOYEE,
            is_staff=True,
        )
        Employee.objects.create(
            user=self.branch_admin_a,
            employee_code="EMP5001",
            branch=self.branch_a,
            role=Employee.Role.ADMIN,
            department="Management",
            status=Employee.Status.ACTIVE,
        )

        self.super_token = issue_tokens(self.super_admin)["access"]
        self.admin_a_token = issue_tokens(self.branch_admin_a)["access"]

    def _auth(self, token):
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")

    def test_branch_creation_validation_and_multiple_branches(self):
        self._auth(self.super_token)

        # Missing name fails
        bad = self.client.post(
            "/api/branches/",
            {
                "restaurant_name": "Bistro Hub",
                "city": "Bengaluru",
                "address": "300 HSR Layout",
                "contact_number": "+919876545003",
                "opening_hours": "10:00 AM - 10:00 PM",
            },
            format="json",
        )
        self.assertEqual(bad.status_code, 400)

        # Valid creation succeeds and preserves restaurant_name
        ok = self.client.post(
            "/api/branches/",
            {
                "name": "HSR Layout",
                "restaurant_name": "Bistro Hub",
                "city": "Bengaluru",
                "address": "300 HSR Layout",
                "contact_number": "+919876545003",
                "opening_hours": "10:00 AM - 10:00 PM",
            },
            format="json",
        )
        self.assertEqual(ok.status_code, 201)
        self.assertEqual(ok.data.get("name"), "HSR Layout")
        self.assertEqual(Branch.objects.count(), 3)

    def test_super_admin_branch_table_isolation(self):
        self._auth(self.super_token)

        res_a = self.client.get(f"/api/tables/?branch={self.branch_a.id}")
        self.assertEqual(res_a.status_code, 200)
        tables_a = res_a.data.get("results", res_a.data) if isinstance(res_a.data, dict) else res_a.data
        self.assertEqual([t["id"] for t in tables_a], [self.table_a.id])

        res_b = self.client.get(f"/api/tables/?branch={self.branch_b.id}")
        self.assertEqual(res_b.status_code, 200)
        tables_b = res_b.data.get("results", res_b.data) if isinstance(res_b.data, dict) else res_b.data
        self.assertEqual([t["id"] for t in tables_b], [self.table_b.id])

    def test_single_branch_admin_scoping_and_unauthorized_rejection(self):
        # Unauthenticated rejected
        self.client.credentials()
        self.assertEqual(self.client.get("/api/branches/").status_code, 401)
        self.assertEqual(self.client.get("/api/tables/").status_code, 401)

        # Single-branch admin sees only branch_a and cannot access branch_b or create branches
        self._auth(self.admin_a_token)
        branches_res = self.client.get("/api/branches/")
        self.assertEqual(branches_res.status_code, 200)
        rows = branches_res.data.get("results", branches_res.data) if isinstance(branches_res.data, dict) else branches_res.data
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["id"], self.branch_a.id)

        # Requesting branch_b tables must NOT leak branch_b tables
        cross_tables = self.client.get(f"/api/tables/?branch={self.branch_b.id}")
        self.assertEqual(cross_tables.status_code, 200)
        cross_rows = cross_tables.data.get("results", cross_tables.data) if isinstance(cross_tables.data, dict) else cross_tables.data
        self.assertEqual(cross_rows, [])

        # Direct branch_b table access returns 404
        self.assertEqual(self.client.get(f"/api/tables/{self.table_b.id}/").status_code, 404)

        # Non-super-admin cannot create branch
        create_res = self.client.post(
            "/api/branches/",
            {"name": "Unauthorized Branch", "city": "Bengaluru"},
            format="json",
        )
        self.assertEqual(create_res.status_code, 403)

    def test_tables_list_caches_session_lookup_and_preserves_order_states(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        from apps.branches.models import DiningTable
        from apps.orders.models import Order

        # table_a: AVAILABLE, no orders
        t_active = DiningTable.objects.create(
            branch=self.branch_a, table_number="TA2", capacity=4, status=DiningTable.Status.OCCUPIED
        )
        t_completed_unpaid = DiningTable.objects.create(
            branch=self.branch_a, table_number="TA3", capacity=4, status=DiningTable.Status.OCCUPIED
        )
        t_child = DiningTable.objects.create(
            branch=self.branch_a, table_number="TA4", capacity=4, status=DiningTable.Status.OCCUPIED
        )

        ord_active = Order.objects.create(
            order_number="TBL-ACT-1",
            branch=self.branch_a,
            table=t_active,
            order_type=Order.Type.DINE_IN,
            status=Order.Status.PREPARING,
            payment_status=Order.PaymentStatus.UNPAID,
        )
        ord_comp = Order.objects.create(
            order_number="TBL-CMP-1",
            branch=self.branch_a,
            table=t_completed_unpaid,
            order_type=Order.Type.DINE_IN,
            status=Order.Status.COMPLETED,
            payment_status=Order.PaymentStatus.UNPAID,
        )
        ord_parent = Order.objects.create(
            order_number="TBL-PAR-1",
            branch=self.branch_a,
            table=t_child,
            order_type=Order.Type.DINE_IN,
            status=Order.Status.SERVED,
            payment_status=Order.PaymentStatus.UNPAID,
        )
        Order.objects.create(
            order_number="TBL-CHD-1",
            parent_order=ord_parent,
            continuation_index=1,
            branch=self.branch_a,
            table=t_child,
            order_type=Order.Type.DINE_IN,
            status=Order.Status.PENDING,
            payment_status=Order.PaymentStatus.UNPAID,
        )

        self._auth(self.admin_a_token)
        with CaptureQueriesContext(connection) as ctx:
            res = self.client.get("/api/tables/")
        self.assertEqual(res.status_code, 200)
        rows = res.data.get("results", res.data) if isinstance(res.data, dict) else res.data
        by_id = {r["id"]: r for r in rows}

        self.assertFalse(by_id[self.table_a.id]["has_active_order"])
        self.assertIsNone(by_id[self.table_a.id]["active_order_id"])
        self.assertEqual(by_id[t_active.id]["active_order_id"], ord_active.id)
        self.assertEqual(by_id[t_completed_unpaid.id]["active_order_id"], ord_comp.id)
        self.assertEqual(by_id[t_child.id]["active_order_id"], ord_parent.id)
        # Cached _find_active_or_session_order avoids 3x repeated lookups per table
        self.assertLessEqual(len(ctx), 30)
