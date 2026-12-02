import os
from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.branches.models import DiningTable
from apps.carts.services import new_guest_token, hash_token
from apps.inventory.models import InventoryItem
from apps.menu.models import Category, Food
from apps.orders.lifecycle import create_assisted
from apps.orders.models import Order
from apps.payments.services import record_counter
from tests.helpers import make_branch, make_staff


class Phase1P0IntegrityTests(TestCase):
    def setUp(self):
        self.branch_a = make_branch("P1A")
        self.branch_b = make_branch("P1B")
        self.t01 = DiningTable.objects.create(
            branch=self.branch_a, table_number="T01", capacity=4, status="AVAILABLE", is_active=True
        )
        self.t07 = DiningTable.objects.create(
            branch=self.branch_a, table_number="T07", capacity=4, status="AVAILABLE", is_active=True
        )
        self.t46 = DiningTable.objects.create(
            branch=self.branch_a, table_number="T46", capacity=4, status="AVAILABLE", is_active=True
        )
        self.cat = Category.objects.create(branch=self.branch_a, name="Mains", is_active=True)
        self.food = Food.objects.create(
            branch=self.branch_a, category=self.cat, name="Biryani", price=Decimal("200.00"), diet_type="VEG", is_active=True
        )
        InventoryItem.objects.update_or_create(food=self.food, defaults={"branch": self.branch_a, "quantity": 100})
        self.staff_emp = make_staff("+919999966666", "ADMIN", self.branch_a, code="EP1", is_superuser=True)
        self.staff = self.staff_emp.user

    def test_1_and_2_qr_scan_maps_to_exact_table_and_validates_hashed_guest_session(self):
        client = APIClient()
        res = client.get(f"/api/public/qr/{self.t01.qr_code}/")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["table"]["id"], self.t01.id)
        self.assertEqual(body["table"]["table_number"], "T01")
        self.assertEqual(body["branch"]["id"], self.branch_a.id)

        # Guest places order on T01
        token = new_guest_token()
        client.credentials(HTTP_X_GUEST_TOKEN=token)
        client.post("/api/cart/items/", {"branch": self.branch_a.id, "food": self.food.id, "quantity": 1}, format="json")
        client.put("/api/cart/context/", {"branch": self.branch_a.id, "order_type": "DINE_IN", "qr": str(self.t01.qr_code)}, format="json")
        res_order = client.post("/api/orders/", {"branch": self.branch_a.id, "idempotency_key": "qr-p1-1", "payment_method": "COUNTER"}, format="json")
        self.assertEqual(res_order.status_code, 201)

        # Re-scanning T01 with same guest_token recognizes is_session_owner = True
        res_owner = client.get(f"/api/public/qr/{self.t01.qr_code}/")
        self.assertEqual(res_owner.status_code, 200)
        self.assertTrue(res_owner.json()["table"]["is_session_owner"])
        self.assertFalse(res_owner.json()["table"]["occupied_by_other"])

    def test_3_to_8_frontend_integrity_guards(self):
        root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "src"))

        # AuthContext: customer logout isolated from admin & clears QR/tracking state
        with open(os.path.join(root, "context", "AuthContext.jsx"), "r", encoding="utf-8") as f:
            auth_src = f.read()
        self.assertIn("if (!isStaffTab && !e.newValue)", auth_src)
        self.assertIn("'foodie_table_qr'", auth_src)
        self.assertIn("'foodie_parent_order_id'", auth_src)

        # Home.jsx: uses nested res.data.table and remembers QR/tableId
        with open(os.path.join(root, "pages", "customer", "Home.jsx"), "r", encoding="utf-8") as f:
            home_src = f.read()
        self.assertIn("res.data.table || res.data", home_src)
        self.assertIn("rememberScannedTableQr(qrParam)", home_src)
        self.assertIn("rememberDineInTableId(tableId)", home_src)

        # Pos.jsx: strict table.id === table.id and updates foodie_pos_cart
        with open(os.path.join(root, "pages", "admin", "Pos.jsx"), "r", encoding="utf-8") as f:
            pos_src = f.read()
        self.assertIn("const found = tables.find(t => String(t.id) === String(queryTableId));", pos_src)
        self.assertIn("sessionStorage.setItem('foodie_pos_cart'", pos_src)

        # Payment.jsx: numeric > 0 guard and nested dish pricing fallback
        with open(os.path.join(root, "pages", "customer", "Payment.jsx"), "r", encoding="utf-8") as f:
            pay_src = f.read()
        self.assertIn("!(Number(pricing.total_amount) > 0)", pay_src)
        self.assertIn("it.dish?.sellingPrice", pay_src)

    def test_9_paid_session_starts_new_root_order_not_continuation(self):
        # Create order #1 (root) on T46
        ord1, _ = create_assisted(
            self.staff,
            self.t46.id,
            [{"food": self.food.id, "quantity": 1, "options": []}],
            idempotency_key="p1-root-1",
            branch_id=self.branch_a.id,
            order_type="DINE_IN",
        )
        # Pay order #1
        record_counter(self.staff, ord1.id)
        ord1.refresh_from_db()
        self.assertEqual(ord1.payment_status, Order.PaymentStatus.PAID)

        # Place new order on T46 passing parent_order_id=ord1.id -> MUST create new root order, NOT continuation!
        ord2, _ = create_assisted(
            self.staff,
            self.t46.id,
            [{"food": self.food.id, "quantity": 1, "options": []}],
            idempotency_key="p1-root-2",
            branch_id=self.branch_a.id,
            order_type="DINE_IN",
            parent_order_id=ord1.id,
        )
        self.assertIsNone(ord2.parent_order_id)
        self.assertEqual(ord2.continuation_index, 0)
        self.assertNotIn("-", ord2.display_number)

    def test_10_historical_order_1_visible_in_api(self):
        ord1, _ = create_assisted(
            self.staff,
            self.t07.id,
            [{"food": self.food.id, "quantity": 1, "options": []}],
            idempotency_key="p1-hist-1",
            branch_id=self.branch_a.id,
            order_type="DINE_IN",
        )
        client = APIClient()
        client.force_authenticate(user=self.staff)
        res = client.get("/api/orders/")
        self.assertEqual(res.status_code, 200)
        ids = [o["id"] for o in res.json()]
        self.assertIn(ord1.id, ids)
