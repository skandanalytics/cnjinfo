from rest_framework.test import APITestCase

from apps.accounts.models import Employee, User
from apps.accounts.services import issue_tokens
from apps.branches.models import Branch, DiningTable
from apps.menu.models import Category, Food
from apps.orders.models import Order


class Group4KitchenSubOrderStatusTests(APITestCase):
    def setUp(self):
        self.branch = Branch.objects.create(name="G4 Branch", code="G4BR", address="123 St")
        self.table = DiningTable.objects.create(branch=self.branch, table_number="T01", capacity=4)
        self.admin = User.objects.create_user(phone="9000000043", name="Admin G4", user_type=User.UserType.EMPLOYEE)
        Employee.objects.create(
            user=self.admin, branch=self.branch, employee_code="ADMING4", role=Employee.Role.ADMIN
        )
        self.chef = User.objects.create_user(phone="9000000044", name="Chef G4", user_type=User.UserType.EMPLOYEE)
        Employee.objects.create(
            user=self.chef, branch=self.branch, employee_code="CHEFG4", role=Employee.Role.CHEF, department="Kitchen"
        )
        cat = Category.objects.create(branch=self.branch, name="Main")
        self.food = Food.objects.create(branch=self.branch, category=cat, name="Biryani", price="200.00")

    def _admin_client(self):
        c = self.client_class()
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(self.admin)['access']}")
        return c

    def _chef_client(self):
        c = self.client_class()
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(self.chef)['access']}")
        return c

    def test_takeaway_suborder_transitions_not_blocked_by_pending_sibling_while_parent_guarded(self):
        admin = self._admin_client()
        client = self._chef_client()

        # 1. Create parent DINE_IN order
        p_res = admin.post(
            "/api/orders/assisted/",
            {
                "branch": self.branch.id,
                "order_type": "DINE_IN",
                "table": self.table.id,
                "items": [{"food": self.food.id, "quantity": 1, "option_ids": []}],
                "customer_name": "Table Guest",
                "idempotency_key": "g4-parent",
            },
            format="json",
        )
        self.assertEqual(p_res.status_code, 201, p_res.content)
        parent_id = p_res.data["id"]

        # Move parent DINE_IN to PREPARING -> READY -> SERVED
        self.assertEqual(client.post(f"/api/orders/{parent_id}/transition/", {"status": "PREPARING"}, format="json").status_code, 200)
        self.assertEqual(client.post(f"/api/orders/{parent_id}/transition/", {"status": "READY"}, format="json").status_code, 200)
        self.assertEqual(client.post(f"/api/orders/{parent_id}/transition/", {"status": "SERVED"}, format="json").status_code, 200)

        # 2. Create Takeaway sub-order #1 and Takeaway sub-order #2
        s1_res = admin.post(
            "/api/orders/assisted/",
            {
                "branch": self.branch.id,
                "order_type": "TAKEAWAY",
                "parent_order_id": parent_id,
                "items": [{"food": self.food.id, "quantity": 1, "option_ids": []}],
                "idempotency_key": "g4-sub1",
            },
            format="json",
        )
        s2_res = admin.post(
            "/api/orders/assisted/",
            {
                "branch": self.branch.id,
                "order_type": "TAKEAWAY",
                "parent_order_id": parent_id,
                "items": [{"food": self.food.id, "quantity": 1, "option_ids": []}],
                "idempotency_key": "g4-sub2",
            },
            format="json",
        )
        self.assertEqual(s1_res.status_code, 201, s1_res.content)
        self.assertEqual(s2_res.status_code, 201, s2_res.content)
        sub1_id = s1_res.data["id"]
        sub2_id = s2_res.data["id"]

        # 3. Sub-order 1 moves PENDING -> PREPARING -> READY -> SERVED while Sub-order 2 is still PENDING!
        self.assertEqual(client.post(f"/api/orders/{sub1_id}/transition/", {"status": "PREPARING"}, format="json").status_code, 200)
        r_ready = client.post(f"/api/orders/{sub1_id}/transition/", {"status": "READY"}, format="json")
        self.assertEqual(r_ready.status_code, 200, r_ready.content)
        r_served = client.post(f"/api/orders/{sub1_id}/transition/", {"status": "SERVED"}, format="json")
        self.assertEqual(r_served.status_code, 200, r_served.content)

        # Parent order must NOT be prematurely completed
        self.assertEqual(Order.objects.get(pk=parent_id).status, Order.Status.SERVED)

        # 4. Parent completion MUST still be blocked while Sub-order 2 is PENDING
        comp_blocked = client.post(f"/api/orders/{parent_id}/transition/", {"status": "COMPLETED"}, format="json")
        self.assertEqual(comp_blocked.status_code, 400, comp_blocked.content)
        self.assertEqual(comp_blocked.data["code"], "suborder_in_progress")

        # 5. Complete Sub-order 2 -> then Parent completion succeeds
        self.assertEqual(client.post(f"/api/orders/{sub2_id}/transition/", {"status": "PREPARING"}, format="json").status_code, 200)
        self.assertEqual(client.post(f"/api/orders/{sub2_id}/transition/", {"status": "READY"}, format="json").status_code, 200)
        self.assertEqual(client.post(f"/api/orders/{sub2_id}/transition/", {"status": "SERVED"}, format="json").status_code, 200)
        comp_ok = client.post(f"/api/orders/{parent_id}/transition/", {"status": "COMPLETED"}, format="json")
        self.assertEqual(comp_ok.status_code, 200, comp_ok.content)
