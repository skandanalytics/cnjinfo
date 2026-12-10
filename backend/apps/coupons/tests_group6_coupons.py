from datetime import timedelta
from decimal import Decimal

from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import Employee, User
from apps.accounts.services import issue_tokens
from apps.branches.models import Branch
from apps.coupons.models import Coupon, CouponRedemption
from apps.coupons.services import discount_for
from apps.menu.models import Category, Food
from apps.orders.models import Order


class Group6CouponPermissionsAndCalculationTests(APITestCase):
    def setUp(self):
        self.branch_a = Branch.objects.create(name="Branch A", code="BRA", address="1 A St", is_primary=True)
        self.branch_b = Branch.objects.create(name="Branch B", code="BRB", address="2 B St", is_primary=False)

        self.admin_a_user = User.objects.create_user(phone="9000000061", name="Admin A", user_type=User.UserType.EMPLOYEE)
        Employee.objects.create(user=self.admin_a_user, branch=self.branch_a, employee_code="ADMA6", role=Employee.Role.ADMIN)

        self.admin_b_user = User.objects.create_user(phone="9000000062", name="Admin B", user_type=User.UserType.EMPLOYEE)
        Employee.objects.create(user=self.admin_b_user, branch=self.branch_b, employee_code="ADMB6", role=Employee.Role.ADMIN)

        self.super_user = User.objects.create_user(phone="9000000063", name="Super", user_type=User.UserType.EMPLOYEE)
        Employee.objects.create(user=self.super_user, branch=None, employee_code="SUP6", role=Employee.Role.SUPER_ADMIN)

        now = timezone.now()
        self.coupon_a = Coupon.objects.create(
            branch=self.branch_a,
            code="SAVEA10",
            description="Branch A 10% off",
            discount_type=Coupon.Type.PERCENT,
            discount_value=Decimal("10.00"),
            min_order_value=Decimal("100.00"),
            valid_from=now - timedelta(days=1),
            valid_to=now + timedelta(days=10),
        )
        self.coupon_b = Coupon.objects.create(
            branch=self.branch_b,
            code="SAVEB50",
            description="Branch B flat 50 off",
            discount_type=Coupon.Type.FLAT,
            discount_value=Decimal("50.00"),
            min_order_value=Decimal("200.00"),
            valid_from=now - timedelta(days=1),
            valid_to=now + timedelta(days=10),
        )

    def _client(self, user):
        c = self.client_class()
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user)['access']}")
        return c

    def test_branch_admin_cannot_access_or_modify_other_branch_coupons(self):
        client_a = self._client(self.admin_a_user)

        # List own branch only
        res_list = client_a.get("/api/coupons/")
        self.assertEqual(res_list.status_code, 200)
        codes = [c["code"] for c in (res_list.data.get("results", res_list.data) if isinstance(res_list.data, dict) else res_list.data)]
        self.assertEqual(codes, ["SAVEA10"])

        # Querying or header-spoofing Branch B returns empty list
        res_other_q = client_a.get(f"/api/coupons/?branch={self.branch_b.id}")
        self.assertEqual(res_other_q.status_code, 200)
        rows_q = res_other_q.data.get("results", res_other_q.data) if isinstance(res_other_q.data, dict) else res_other_q.data
        self.assertEqual(rows_q, [])

        res_other_h = client_a.get("/api/coupons/", HTTP_X_BRANCH_ID=str(self.branch_b.id))
        self.assertEqual(res_other_h.status_code, 200)
        rows_h = res_other_h.data.get("results", res_other_h.data) if isinstance(res_other_h.data, dict) else res_other_h.data
        self.assertEqual(rows_h, [])

        # Direct detail / update / delete / redemptions on Branch B coupon rejected (404)
        self.assertEqual(client_a.get(f"/api/coupons/{self.coupon_b.id}/").status_code, 404)
        self.assertEqual(client_a.patch(f"/api/coupons/{self.coupon_b.id}/", {"is_active": False}, format="json").status_code, 404)
        self.assertEqual(client_a.delete(f"/api/coupons/{self.coupon_b.id}/").status_code, 404)
        self.assertEqual(client_a.get(f"/api/coupons/{self.coupon_b.id}/redemptions/").status_code, 404)

        # Creating a coupon targeting Branch B is rejected (400)
        now = timezone.now()
        res_create_b = client_a.post(
            "/api/coupons/",
            {
                "branch": self.branch_b.id,
                "code": "HACKB",
                "discount_type": "FLAT",
                "discount_value": "25.00",
                "min_order_value": "100.00",
                "valid_from": now.isoformat(),
                "valid_to": (now + timedelta(days=5)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(res_create_b.status_code, 400)
        self.assertFalse(Coupon.objects.filter(code="HACKB").exists())

    def test_super_admin_manages_selected_branch_coupons(self):
        sup = self._client(self.super_user)
        now = timezone.now()

        # Filter to Branch B
        res_list_b = sup.get(f"/api/coupons/?branch={self.branch_b.id}")
        self.assertEqual(res_list_b.status_code, 200)
        rows_b = res_list_b.data.get("results", res_list_b.data) if isinstance(res_list_b.data, dict) else res_list_b.data
        self.assertEqual([c["code"] for c in rows_b], ["SAVEB50"])

        # Create coupon in selected Branch B
        res_create = sup.post(
            "/api/coupons/",
            {
                "branch": self.branch_b.id,
                "code": "SUPB20",
                "discount_type": "FLAT",
                "discount_value": "20.00",
                "min_order_value": "100.00",
                "valid_from": now.isoformat(),
                "valid_to": (now + timedelta(days=7)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(res_create.status_code, 201, res_create.content)
        self.assertEqual(res_create.data["branch"], self.branch_b.id)
        created_id = res_create.data["id"]

        # Edit and delete
        res_patch = sup.patch(f"/api/coupons/{created_id}/", {"is_active": False}, format="json")
        self.assertEqual(res_patch.status_code, 200)
        self.assertFalse(res_patch.data["is_active"])

        res_del = sup.delete(f"/api/coupons/{created_id}/")
        self.assertEqual(res_del.status_code, 204)
        self.assertFalse(Coupon.objects.filter(pk=created_id).exists())

    def test_coupon_calculation_and_redemption_snapshot_preserved(self):
        self.assertEqual(discount_for(self.coupon_a, Decimal("250.00")), Decimal("25.00"))
        self.assertEqual(discount_for(self.coupon_b, Decimal("250.00")), Decimal("50.00"))

        cat = Category.objects.create(branch=self.branch_a, name="Meals")
        food = Food.objects.create(branch=self.branch_a, category=cat, name="Thali", price=Decimal("200.00"))
        order = Order.objects.create(
            branch=self.branch_a,
            order_number="G6-ORD-1",
            order_type=Order.Type.TAKEAWAY,
            total_amount=Decimal("180.00"),
            coupon_discount_total=Decimal("20.00"),
        )
        redemption = CouponRedemption.objects.create(
            coupon=self.coupon_a,
            coupon_code=self.coupon_a.code,
            order=order,
            discount_amount=Decimal("20.00"),
        )
        sup = self._client(self.super_user)
        self.assertEqual(sup.delete(f"/api/coupons/{self.coupon_a.id}/").status_code, 204)
        redemption.refresh_from_db()
        self.assertIsNone(redemption.coupon)
        self.assertEqual(redemption.coupon_code, "SAVEA10")
        self.assertEqual(redemption.discount_amount, Decimal("20.00"))
