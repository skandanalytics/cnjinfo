from concurrent.futures import ThreadPoolExecutor
from django.db import close_old_connections
from django.test import TransactionTestCase
from rest_framework.test import APIClient

from apps.accounts.models import Employee, User
from apps.accounts.services import issue_tokens
from apps.branches.models import Branch
from apps.menu.models import Category, Food


class Group3BranchOrderNumberingTests(TransactionTestCase):
    def setUp(self):
        self.branch_a = Branch.objects.create(name="Branch A", code="BRA", address="Addr A")
        self.branch_b = Branch.objects.create(name="Branch B", code="BRB", address="Addr B")

        self.staff_a = User.objects.create_user(phone="9000000011", name="Staff A", user_type=User.UserType.EMPLOYEE)
        Employee.objects.create(user=self.staff_a, branch=self.branch_a, employee_code="STFA", role=Employee.Role.ADMIN)

        self.staff_b = User.objects.create_user(phone="9000000012", name="Staff B", user_type=User.UserType.EMPLOYEE)
        Employee.objects.create(user=self.staff_b, branch=self.branch_b, employee_code="STFB", role=Employee.Role.ADMIN)

        cat_a = Category.objects.create(branch=self.branch_a, name="Cat A")
        self.food_a = Food.objects.create(branch=self.branch_a, category=cat_a, name="Dish A", price="50.00")

        cat_b = Category.objects.create(branch=self.branch_b, name="Cat B")
        self.food_b = Food.objects.create(branch=self.branch_b, category=cat_b, name="Dish B", price="60.00")

    def test_independent_branch_sequences_and_concurrent_creation(self):
        tok_a = issue_tokens(self.staff_a)["access"]
        tok_b = issue_tokens(self.staff_b)["access"]

        def _place_in_a(idx):
            close_old_connections()
            try:
                c = APIClient()
                c.credentials(HTTP_AUTHORIZATION=f"Bearer {tok_a}")
                res = c.post(
                    "/api/orders/assisted/",
                    {
                        "branch": self.branch_a.id,
                        "order_type": "TAKEAWAY",
                        "items": [{"food": self.food_a.id, "quantity": 1, "option_ids": []}],
                        "customer_name": f"Guest {idx}",
                        "idempotency_key": f"conc-a-{idx}",
                    },
                    format="json",
                )
                assert res.status_code in (200, 201), res.content
                return res.data["display_order_number"], res.data["order_number"]
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=4) as pool:
            results_a = list(pool.map(_place_in_a, range(4)))

        disp_a = sorted(int(r[0]) for r in results_a)
        self.assertEqual(disp_a, [1, 2, 3, 4])
        global_nums_a = {r[1] for r in results_a}
        self.assertEqual(len(global_nums_a), 4)

        client_b = APIClient()
        client_b.credentials(HTTP_AUTHORIZATION=f"Bearer {tok_b}")
        res_b1 = client_b.post(
            "/api/orders/assisted/",
            {
                "branch": self.branch_b.id,
                "order_type": "TAKEAWAY",
                "items": [{"food": self.food_b.id, "quantity": 1, "option_ids": []}],
                "customer_name": "Guest B1",
                "idempotency_key": "seq-b-1",
            },
            format="json",
        )
        res_b2 = client_b.post(
            "/api/orders/assisted/",
            {
                "branch": self.branch_b.id,
                "order_type": "TAKEAWAY",
                "items": [{"food": self.food_b.id, "quantity": 1, "option_ids": []}],
                "customer_name": "Guest B2",
                "idempotency_key": "seq-b-2",
            },
            format="json",
        )
        self.assertEqual(res_b1.status_code, 201, res_b1.content)
        self.assertEqual(res_b2.status_code, 201, res_b2.content)
        self.assertEqual(res_b1.data["display_order_number"], "1")
        self.assertEqual(res_b2.data["display_order_number"], "2")
        self.assertTrue(res_b1.data["order_number"].startswith("FD"))
        self.assertTrue(res_b2.data["order_number"].startswith("FD"))
