from datetime import timedelta
from decimal import Decimal
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.accounts.services import issue_tokens
from apps.branches.models import Branch, DiningTable
from apps.coupons.models import Coupon
from apps.menu.models import Category, Food


class Phase6CartAndCouponConsistencyTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.branch = Branch.objects.create(
            name="Phase6 Branch",
            code="P6BR",
            address="100 Phase6 Rd",
            city="Bengaluru",
            contact_number="+919876546001",
            opening_hours="09:00 AM - 11:00 PM",
            is_primary=True,
            is_active=True,
        )
        self.table = DiningTable.objects.create(
            branch=self.branch,
            table_number="T6",
            capacity=4,
            status=DiningTable.Status.AVAILABLE,
            is_active=True,
        )
        self.category = Category.objects.create(branch=self.branch, name="Starters", is_active=True)
        self.food = Food.objects.create(
            branch=self.branch,
            category=self.category,
            name="Paneer Tikka",
            price=Decimal("200.00"),
            diet_type=Food.DietType.VEG,
            is_active=True,
        )
        self.customer = User.objects.create_user(
            phone="+919876546010",
            name="Phase6 Customer",
            user_type=User.UserType.CUSTOMER,
        )
        self.token = issue_tokens(self.customer)["access"]
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {self.token}")

        now = timezone.now()
        self.valid_coupon = Coupon.objects.create(
            branch=self.branch,
            code="SAVE20",
            discount_type="FLAT",
            discount_value=Decimal("20.00"),
            valid_from=now - timedelta(days=1),
            valid_to=now + timedelta(days=7),
            is_active=True,
        )
        self.reapply_coupon = Coupon.objects.create(
            branch=self.branch,
            code="SAVE30",
            discount_type="FLAT",
            discount_value=Decimal("30.00"),
            valid_from=now - timedelta(days=1),
            valid_to=now + timedelta(days=7),
            is_active=True,
        )
        self.expired_coupon = Coupon.objects.create(
            branch=self.branch,
            code="EXPIRED10",
            discount_type="FLAT",
            discount_value=Decimal("10.00"),
            valid_from=now - timedelta(days=10),
            valid_to=now - timedelta(days=1),
            is_active=True,
        )

        add_res = self.client.post(
            "/api/cart/items/",
            {
                "food": self.food.id,
                "quantity": 2,
                "branch": self.branch.id,
                "order_type": "DINE_IN",
                "table": self.table.id,
            },
            format="json",
        )
        self.assertIn(add_res.status_code, (200, 201))

    def test_apply_remove_reapply_expired_and_invalid_coupons(self):
        # 1. Apply valid coupon
        res_apply = self.client.post(
            "/api/cart/coupon/",
            {"branch": self.branch.id, "code": "SAVE20"},
            format="json",
        )
        self.assertEqual(res_apply.status_code, 200)
        codes = [c["code"] for c in res_apply.data["pricing"]["coupons"]]
        self.assertEqual(codes, ["SAVE20"])

        # 2. Refresh cart confirms persistence
        res_get = self.client.get(f"/api/cart/?branch={self.branch.id}")
        self.assertEqual(res_get.status_code, 200)
        self.assertEqual([c["code"] for c in res_get.data["pricing"]["coupons"]], ["SAVE20"])

        # 3. Remove coupon clears it on server
        res_del = self.client.delete(f"/api/cart/coupon/?branch={self.branch.id}&code=SAVE20")
        self.assertEqual(res_del.status_code, 200)
        self.assertEqual(res_del.data["pricing"]["coupons"], [])

        # 4. Reapply new coupon works without reusing old coupon
        res_reapply = self.client.post(
            "/api/cart/coupon/",
            {"branch": self.branch.id, "code": "SAVE30"},
            format="json",
        )
        self.assertEqual(res_reapply.status_code, 200)
        self.assertEqual([c["code"] for c in res_reapply.data["pricing"]["coupons"]], ["SAVE30"])

        # 5. Remove again before checkout and place order -> removed coupon must NOT be used
        self.client.delete(f"/api/cart/coupon/?branch={self.branch.id}&code=SAVE30")
        from apps.carts.models import Cart
        Cart.objects.filter(branch=self.branch).update(order_type="TAKEAWAY", table=None)
        order_res = self.client.post(
            "/api/orders/",
            {
                "branch": self.branch.id,
                "order_type": "TAKEAWAY",
                "idempotency_key": "p6-order-1",
                "payment_method": "CASH",
            },
            format="json",
        )
        self.assertEqual(order_res.status_code, 201, order_res.data)
        self.assertEqual(Decimal(str(order_res.data["coupon_discount_total"])), Decimal("0.00"))
        self.assertEqual(order_res.data["coupon_codes"], [])

    def test_expired_and_invalid_coupons_rejected(self):
        res_exp = self.client.post(
            "/api/cart/coupon/",
            {"branch": self.branch.id, "code": "EXPIRED10"},
            format="json",
        )
        self.assertIn(res_exp.status_code, (400, 404, 409))
        if res_exp.status_code == 200:
            self.assertEqual(res_exp.data["pricing"]["coupons"], [])

        res_inv = self.client.post(
            "/api/cart/coupon/",
            {"branch": self.branch.id, "code": "NONEXISTENT99"},
            format="json",
        )
        self.assertIn(res_inv.status_code, (400, 404, 409))
