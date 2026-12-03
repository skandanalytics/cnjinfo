import os
from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.branches.models import DiningTable
from apps.carts.services import new_guest_token, hash_token
from apps.menu.models import Category, Food
from apps.orders.lifecycle import change_status
from apps.orders.models import Order
from apps.payments.services import record_counter
from tests.helpers import make_branch, make_staff


class GuestCheckoutOrdersTrackingTests(TestCase):
    def setUp(self):
        self.branch = make_branch("GFB")
        self.table = DiningTable.objects.create(
            branch=self.branch,
            table_number="G01",
            capacity=4,
            status="AVAILABLE",
            is_active=True,
        )
        self.cat = Category.objects.create(
            branch=self.branch,
            name="Starters",
            is_active=True,
        )
        self.food = Food.objects.create(
            branch=self.branch,
            category=self.cat,
            name="Paneer Tikka",
            price=Decimal("250.00"),
            diet_type="VEG",
            is_active=True,
        )
        from apps.inventory.models import InventoryItem
        InventoryItem.objects.update_or_create(
            food=self.food,
            defaults={"branch": self.branch, "quantity": 50},
        )
        self.staff_emp = make_staff("+919999977777", "ADMIN", self.branch, code="EGUEST", is_superuser=True)
        self.staff = self.staff_emp.user
        self.registered_customer = User.objects.create_user(
            phone="+919876500001",
            password="pass1234",
            name="Registered Customer",
            user_type=User.UserType.CUSTOMER,
        )

    def _create_guest_order(self, guest_token, phone=""):
        client = APIClient()
        client.credentials(HTTP_X_GUEST_TOKEN=guest_token)
        # Add item to cart
        res_add = client.post(
            "/api/cart/items/",
            {"branch": self.branch.id, "food": self.food.id, "quantity": 2},
            format="json",
        )
        self.assertIn(res_add.status_code, (200, 201), res_add.content)

        # Set takeaway context (no login, no phone required)
        res_ctx = client.put(
            "/api/cart/context/",
            {"branch": self.branch.id, "order_type": "TAKEAWAY"},
            format="json",
        )
        self.assertEqual(res_ctx.status_code, 200, res_ctx.content)

        # Validate checkout
        res_val = client.post(
            "/api/checkout/validate/",
            {"branch": self.branch.id},
            format="json",
        )
        self.assertEqual(res_val.status_code, 200, res_val.content)

        # Place order
        payload = {
            "branch": self.branch.id,
            "idempotency_key": f"idem-{guest_token[:12]}",
            "payment_method": "CASH",
        }
        if phone:
            payload["customer_phone"] = phone
        res_order = client.post("/api/orders/", payload, format="json")
        self.assertEqual(res_order.status_code, 201, res_order.content)
        return client, res_order.json()

    def test_1_and_2_guest_checkout_without_login_or_phone(self):
        token = new_guest_token()
        _, data = self._create_guest_order(token, phone="")
        order = Order.objects.get(pk=data["id"])
        self.assertIsNone(order.customer)
        self.assertEqual(order.customer_phone, "")
        self.assertEqual(order.guest_token, hash_token(token))
        self.assertTrue(data["is_guest_order"])

    def test_3_and_4_coupon_visibility_rules_in_cart_jsx(self):
        cart_path = os.path.abspath(
            os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "src", "pages", "customer", "Cart.jsx")
        )
        with open(cart_path, "r", encoding="utf-8") as f:
            src = f.read()
        self.assertIn("coupon-login-prompt", src)
        self.assertIn("Login to unlock coupons and exclusive offers.", src)
        self.assertIn("Sign In", src)
        self.assertNotIn("Sign In / Register", src)
        self.assertIn("navigate('/customer/login'", src)

    def test_5_order_confirmation_has_track_and_my_orders(self):
        conf_path = os.path.abspath(
            os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "src", "pages", "customer", "OrderConfirmation.jsx")
        )
        with open(conf_path, "r", encoding="utf-8") as f:
            src = f.read()
        self.assertIn("track-order-btn", src)
        self.assertIn("view-my-orders-btn", src)
        self.assertIn("navigate('/customer/orders')", src)

    def test_6_and_7_guest_my_orders_and_track_order_with_bill_preview(self):
        token = new_guest_token()
        client, data = self._create_guest_order(token)
        order_id = data["id"]

        # My Orders
        res_list = client.get("/api/orders/")
        self.assertEqual(res_list.status_code, 200)
        ids = [o["id"] for o in res_list.json()]
        self.assertIn(order_id, ids)

        # Track Order (detail + bill preview)
        res_detail = client.get(f"/api/orders/{order_id}/")
        self.assertEqual(res_detail.status_code, 200)
        self.assertEqual(res_detail.json()["id"], order_id)

        res_bill = client.get(f"/api/orders/{order_id}/bill-preview/")
        self.assertEqual(res_bill.status_code, 200)

    def test_8_and_9_kitchen_and_payment_status_updates_reflected(self):
        token = new_guest_token()
        client, data = self._create_guest_order(token)
        order_id = data["id"]

        change_status(order_id, Order.Status.PREPARING, self.staff)
        res_detail = client.get(f"/api/orders/{order_id}/")
        self.assertEqual(res_detail.status_code, 200)
        self.assertEqual(res_detail.json()["status"], Order.Status.PREPARING)

        record_counter(self.staff, order_id)
        res_detail_paid = client.get(f"/api/orders/{order_id}/")
        self.assertEqual(res_detail_paid.json()["payment_status"], Order.PaymentStatus.PAID)

        res_pay_status = client.get(f"/api/orders/{order_id}/payment-status/")
        self.assertEqual(res_pay_status.status_code, 200)
        self.assertTrue(res_pay_status.json()["is_paid"])

    def test_10_different_guest_session_cannot_access_other_guest_order(self):
        token_a = new_guest_token()
        token_b = new_guest_token()
        _, data_a = self._create_guest_order(token_a)
        order_a_id = data_a["id"]

        # Another guest session B
        client_b = APIClient()
        client_b.credentials(HTTP_X_GUEST_TOKEN=token_b)

        res_list_b = client_b.get("/api/orders/")
        self.assertEqual(res_list_b.status_code, 200)
        self.assertNotIn(order_a_id, [o["id"] for o in res_list_b.json()])

        self.assertEqual(client_b.get(f"/api/orders/{order_a_id}/").status_code, 404)
        self.assertEqual(client_b.get(f"/api/orders/{order_a_id}/bill-preview/").status_code, 404)
        self.assertEqual(client_b.get(f"/api/orders/{order_a_id}/payment-status/").status_code, 404)
        self.assertEqual(client_b.get(f"/api/orders/{order_a_id}/invoice/").status_code, 404)

        # Unauthenticated without any token
        anon = APIClient()
        self.assertEqual(anon.get("/api/orders/").status_code, 401)
        self.assertEqual(anon.get(f"/api/orders/{order_a_id}/").status_code, 404)

    def test_11_registered_customer_history_preserved(self):
        client = APIClient()
        client.force_authenticate(user=self.registered_customer)
        client.post(
            "/api/cart/items/",
            {"branch": self.branch.id, "food": self.food.id, "quantity": 1},
            format="json",
        )
        client.put("/api/cart/context/", {"branch": self.branch.id, "order_type": "TAKEAWAY"}, format="json")
        res_order = client.post(
            "/api/orders/",
            {"branch": self.branch.id, "idempotency_key": "reg-idem-1", "payment_method": "CASH"},
            format="json",
        )
        self.assertEqual(res_order.status_code, 201)
        order_id = res_order.json()["id"]

        res_list = client.get("/api/orders/")
        self.assertEqual(res_list.status_code, 200)
        self.assertIn(order_id, [o["id"] for o in res_list.json()])
