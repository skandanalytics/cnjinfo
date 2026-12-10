from datetime import timedelta
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import Employee, User
from apps.accounts.services import issue_tokens
from apps.branches.models import Branch
from apps.inventory.models import InventoryItem
from apps.menu.models import Category, Food


class Group2AvailabilityAndStockTests(APITestCase):
    def setUp(self):
        self.branch = Branch.objects.create(name="G2 Branch", code="G2BR", address="123 St")
        self.admin_user = User.objects.create_user(
            phone="9988776655", name="G2 Admin", user_type=User.UserType.EMPLOYEE, is_active=True
        )
        self.admin_user.set_password("Admin@1234")
        self.admin_user.save()
        self.emp = Employee.objects.create(
            user=self.admin_user, branch=self.branch, employee_code="G2ADMIN", role=Employee.Role.ADMIN
        )
        self.cust_user = User.objects.create_user(phone="9988776644", name="G2 Cust", user_type=User.UserType.CUSTOMER)

        now_local = timezone.localtime(timezone.now())
        closed_start = (now_local - timedelta(hours=3)).time().replace(second=0, microsecond=0)
        closed_end = (now_local - timedelta(hours=2)).time().replace(second=0, microsecond=0)

        self.cat_open = Category.objects.create(branch=self.branch, name="Open Cat", timing_enabled=False, is_active=True)
        self.cat_closed = Category.objects.create(
            branch=self.branch,
            name="Closed Cat",
            timing_enabled=True,
            available_from=closed_start,
            available_to=closed_end,
            is_active=True,
        )
        self.food_open = Food.objects.create(
            branch=self.branch, category=self.cat_open, name="Open Dish", price="100.00", is_active=True, is_sold_out=False
        )
        InventoryItem.objects.create(branch=self.branch, food=self.food_open, quantity=0)  # 0 qty must still be orderable

        self.food_closed = Food.objects.create(
            branch=self.branch, category=self.cat_closed, name="Closed Dish", price="120.00", is_active=True, is_sold_out=False
        )

    def _admin_client(self):
        c = self.client_class()
        tok = issue_tokens(self.admin_user)["access"]
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {tok}")
        return c

    def _cust_client(self):
        c = self.client_class()
        tok = issue_tokens(self.cust_user)["access"]
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {tok}")
        return c

    def test_unlimited_stock_and_availability_matrix_and_override(self):
        cust = self._cust_client()
        admin = self._admin_client()

        # 1. Category ON + Dish ON with Inventory quantity=0 -> AVAILABLE (unlimited stock)
        res_add = cust.post(
            "/api/cart/items/",
            {"branch": self.branch.id, "food": self.food_open.id, "quantity": 2},
            format="json",
        )
        self.assertIn(res_add.status_code, (200, 201), res_add.content)

        # 2. Category ON + Dish OFF -> NOT AVAILABLE (blocked at API)
        self.assertEqual(
            admin.patch(f"/api/foods/{self.food_open.id}/", {"is_sold_out": True}, format="json").status_code,
            200,
        )
        res_off = cust.post(
            "/api/cart/items/",
            {"branch": self.branch.id, "food": self.food_open.id, "quantity": 1},
            format="json",
        )
        self.assertIn(res_off.status_code, (400, 409), res_off.content)

        # 3. Category OFF + Dish OFF (default when category closed) -> NOT AVAILABLE
        res_cat_off = cust.post(
            "/api/cart/items/",
            {"branch": self.branch.id, "food": self.food_closed.id, "quantity": 1},
            format="json",
        )
        self.assertIn(res_cat_off.status_code, (400, 409), res_cat_off.content)

        # 4. Category OFF + Dish ON (manual override via PATCH) -> AVAILABLE in PublicMenu, FoodViewSet, and Cart API
        ov = admin.patch(f"/api/foods/{self.food_closed.id}/", {"is_sold_out": False}, format="json")
        self.assertEqual(ov.status_code, 200, ov.content)
        self.assertTrue(ov.data["is_orderable"])
        self.assertTrue(ov.data["manual_override"])

        pub = cust.get(f"/api/public/branches/{self.branch.id}/menu/").json()
        closed_item = next(d for d in pub["foods"] if d["id"] == self.food_closed.id)
        self.assertTrue(closed_item["is_orderable"])

        res_ov_add = cust.post(
            "/api/cart/items/",
            {"branch": self.branch.id, "food": self.food_closed.id, "quantity": 1},
            format="json",
        )
        self.assertIn(res_ov_add.status_code, (200, 201), res_ov_add.content)

    def test_category_timing_validation_mandatory(self):
        admin = self._admin_client()
        bad = admin.post(
            "/api/categories/",
            {"branch": self.branch.id, "name": "Timed Cat", "timing_enabled": True},
            format="json",
        )
        self.assertEqual(bad.status_code, 400)
