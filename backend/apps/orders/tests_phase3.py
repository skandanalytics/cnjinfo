from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import Employee, User
from apps.accounts.services import issue_tokens
from apps.branches.models import Branch, DiningTable
from apps.carts.models import Cart, CartItem
from apps.menu.models import Category, Food
from apps.orders.models import Order


class Phase3OrderingAndSubOrderTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.branch = Branch.objects.create(
            name="Phase3 Branch",
            address="100 Main St",
            city="Bengaluru",
            contact_number="+919876540001",
            opening_hours="09:00 AM - 11:00 PM",
            is_primary=True,
            is_active=True,
        )
        self.table = DiningTable.objects.create(
            branch=self.branch,
            table_number="T1",
            capacity=4,
            status=DiningTable.Status.AVAILABLE,
            is_active=True,
            qr_is_active=True,
        )
        self.category = Category.objects.create(
            branch=self.branch,
            name="Breakfast",
            is_active=True,
        )
        self.food = Food.objects.create(
            branch=self.branch,
            category=self.category,
            name="Masala Dosa",
            price=Decimal("100.00"),
            diet_type=Food.DietType.VEG,
            is_active=True,
        )
        self.staff_user = User.objects.create_user(
            phone="+919876540002",
            password="StaffPass!2026",
            name="Staff User",
            user_type=User.UserType.EMPLOYEE,
            is_staff=True,
        )
        self.staff_emp = Employee.objects.create(
            user=self.staff_user,
            employee_code="EMP3001",
            branch=self.branch,
            role=Employee.Role.ADMIN,
            department="Management",
            status=Employee.Status.ACTIVE,
        )
        self.customer_a = User.objects.create_user(
            phone="+919876540003",
            password="CustAPass!2026",
            name="Customer A",
            user_type=User.UserType.CUSTOMER,
        )
        self.customer_b = User.objects.create_user(
            phone="+919876540004",
            password="CustBPass!2026",
            name="Customer B",
            user_type=User.UserType.CUSTOMER,
        )

    def _auth_staff(self):
        tok = issue_tokens(self.staff_user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {tok['access']}")

    def _auth_customer(self, user):
        tok = issue_tokens(user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {tok['access']}")

    def _assisted_payload(self, **overrides):
        base = {
            "branch": self.branch.id,
            "order_type": "DINE_IN",
            "table": self.table.id,
            "items": [{"food": self.food.id, "quantity": 1, "options": []}],
            "payment_method": "CASH",
        }
        base.update(overrides)
        return base

    # --- Task 1 & 2: Sub-order sequence (3, 3.1, 3.2, 3.3) & Dine-In -> Takeaway & Takeaway -> Takeaway ---
    def test_suborder_sequence_dot_notation_and_mixed_types(self):
        self._auth_staff()

        # Parent Dine-In order (no phone initially -> tests Task 7 too)
        r0 = self.client.post(
            "/api/orders/assisted/",
            self._assisted_payload(idempotency_key="p3-root-1"),
            format="json",
        )
        self.assertEqual(r0.status_code, 201, r0.data)
        root_id = r0.data["id"]
        root_disp = r0.data["display_order_number"]
        self.assertEqual(r0.data["order_type"], "DINE_IN")
        self.assertFalse(r0.data["is_qr_order"])

        # Continuation 1: Dine-In -> Dine-In (.1) + add mobile number during continuation (Task 7)
        r1 = self.client.post(
            "/api/orders/assisted/",
            self._assisted_payload(
                idempotency_key="p3-cont-1",
                parent_order_id=root_id,
                customer_phone="9876543210",
            ),
            format="json",
        )
        self.assertEqual(r1.status_code, 201, r1.data)
        self.assertEqual(r1.data["parent_order_id"], root_id)
        self.assertEqual(r1.data["continuation_index"], 1)
        self.assertEqual(r1.data["display_order_number"], f"{root_disp}.1")
        self.assertEqual(r1.data["order_type"], "DINE_IN")

        # Verify parent customer_phone was updated and persisted (Task 7)
        root_obj = Order.objects.get(pk=root_id)
        self.assertEqual(root_obj.customer_phone, "9876543210")

        # Continuation 2: Dine-In -> Takeaway (.2), no table assigned, parent remains DINE_IN
        r2 = self.client.post(
            "/api/orders/assisted/",
            self._assisted_payload(
                idempotency_key="p3-cont-2",
                parent_order_id=root_id,
                order_type="TAKEAWAY",
                table=None,
            ),
            format="json",
        )
        self.assertEqual(r2.status_code, 201, r2.data)
        self.assertEqual(r2.data["parent_order_id"], root_id)
        self.assertEqual(r2.data["continuation_index"], 2)
        self.assertEqual(r2.data["display_order_number"], f"{root_disp}.2")
        self.assertEqual(r2.data["order_type"], "TAKEAWAY")
        self.assertIsNone(r2.data["table_id"])
        root_obj.refresh_from_db()
        self.assertEqual(root_obj.order_type, "DINE_IN")
        # Existing valid phone preserved even though r2 had blank customer_phone
        self.assertEqual(root_obj.customer_phone, "9876543210")

        # Continuation 3: Dine-In (.3) + duplicate idempotency returns same order without new child
        r3 = self.client.post(
            "/api/orders/assisted/",
            self._assisted_payload(idempotency_key="p3-cont-3", parent_order_id=root_id),
            format="json",
        )
        self.assertEqual(r3.status_code, 201, r3.data)
        self.assertEqual(r3.data["display_order_number"], f"{root_disp}.3")

        r3_dup = self.client.post(
            "/api/orders/assisted/",
            self._assisted_payload(idempotency_key="p3-cont-3", parent_order_id=root_id),
            format="json",
        )
        self.assertEqual(r3_dup.status_code, 200)
        self.assertEqual(r3_dup.data["id"], r3.data["id"])
        self.assertEqual(Order.objects.filter(parent_order_id=root_id).count(), 3)

        # Failed continuation (invalid food ID) does not leave orphaned child
        r_bad = self.client.post(
            "/api/orders/assisted/",
            self._assisted_payload(
                idempotency_key="p3-cont-bad",
                parent_order_id=root_id,
                items=[{"food": 999999, "quantity": 1, "options": []}],
            ),
            format="json",
        )
        self.assertIn(r_bad.status_code, (400, 409))
        self.assertEqual(Order.objects.filter(parent_order_id=root_id).count(), 3)

    def test_takeaway_parent_continues_as_takeaway_and_rejects_dine_in(self):
        self._auth_staff()
        rt = self.client.post(
            "/api/orders/assisted/",
            self._assisted_payload(idempotency_key="p3-tk-root", order_type="TAKEAWAY", table=None),
            format="json",
        )
        self.assertEqual(rt.status_code, 201, rt.data)
        tk_id = rt.data["id"]
        tk_disp = rt.data["display_order_number"]

        # Takeaway -> Takeaway succeeds
        rt1 = self.client.post(
            "/api/orders/assisted/",
            self._assisted_payload(
                idempotency_key="p3-tk-c1",
                parent_order_id=tk_id,
                order_type="TAKEAWAY",
                table=None,
            ),
            format="json",
        )
        self.assertEqual(rt1.status_code, 201, rt1.data)
        self.assertEqual(rt1.data["display_order_number"], f"{tk_disp}.1")
        self.assertEqual(rt1.data["order_type"], "TAKEAWAY")
        self.assertIsNone(rt1.data["table_id"])

        # Takeaway -> Dine-In rejected
        rt_bad = self.client.post(
            "/api/orders/assisted/",
            self._assisted_payload(
                idempotency_key="p3-tk-bad",
                parent_order_id=tk_id,
                order_type="DINE_IN",
                table=self.table.id,
            ),
            format="json",
        )
        self.assertEqual(rt_bad.status_code, 400)

    # --- Task 3, 4 & 5: Customer History, Independent Sub-order Tracking, & QR Classification ---
    def test_customer_history_tracking_and_qr_classification(self):
        # Create QR order via customer cart checkout
        cart_qr = Cart.objects.create(
            user=self.customer_a,
            branch=self.branch,
            order_type="DINE_IN",
            table=self.table,
        )
        CartItem.objects.create(cart=cart_qr, food=self.food, quantity=1)
        self._auth_customer(self.customer_a)
        res_qr = self.client.post(
            "/api/orders/",
            {
                "branch": self.branch.id,
                "idempotency_key": "p3-qr-root",
                "payment_method": "CASH",
                "is_qr_order": True,
            },
            format="json",
        )
        self.assertEqual(res_qr.status_code, 201, res_qr.data)
        self.assertTrue(res_qr.data["is_qr_order"])
        qr_root_id = res_qr.data["id"]

        # Continue QR order via customer cart -> inherits is_qr_order=True & gets .1 display number
        cart_qr2 = Cart.objects.create(
            user=self.customer_a,
            branch=self.branch,
            order_type="DINE_IN",
            table=self.table,
        )
        CartItem.objects.create(cart=cart_qr2, food=self.food, quantity=2)
        res_qr_c1 = self.client.post(
            "/api/orders/",
            {
                "branch": self.branch.id,
                "idempotency_key": "p3-qr-c1",
                "payment_method": "CASH",
                "parent_order_id": qr_root_id,
                "is_qr_order": False,  # even if omitted/false, inherits from QR parent
            },
            format="json",
        )
        self.assertEqual(res_qr_c1.status_code, 201, res_qr_c1.data)
        self.assertTrue(res_qr_c1.data["is_qr_order"])
        self.assertEqual(res_qr_c1.data["continuation_index"], 1)
        self.assertIn(".1", res_qr_c1.data["display_order_number"])
        qr_child_id = res_qr_c1.data["id"]

        # Non-QR customer order -> is_qr_order=False
        cart_non_qr = Cart.objects.create(
            user=self.customer_b,
            branch=self.branch,
            order_type="TAKEAWAY",
        )
        CartItem.objects.create(cart=cart_non_qr, food=self.food, quantity=1)
        self._auth_customer(self.customer_b)
        res_non_qr = self.client.post(
            "/api/orders/",
            {
                "branch": self.branch.id,
                "idempotency_key": "p3-non-qr",
                "payment_method": "CASH",
                "is_qr_order": False,
            },
            format="json",
        )
        self.assertEqual(res_non_qr.status_code, 201, res_non_qr.data)
        self.assertFalse(res_non_qr.data["is_qr_order"])

        # Customer A history includes both parent and child, no customer B orders
        self._auth_customer(self.customer_a)
        hist = self.client.get("/api/orders/")
        self.assertEqual(hist.status_code, 200)
        hist_ids = [o["id"] for o in hist.data]
        self.assertIn(qr_root_id, hist_ids)
        self.assertIn(qr_child_id, hist_ids)
        self.assertEqual(len(hist_ids), len(set(hist_ids)))

        # Independent tracking of parent & child
        t_root = self.client.get(f"/api/orders/{qr_root_id}/")
        t_child = self.client.get(f"/api/orders/{qr_child_id}/")
        self.assertEqual(t_root.status_code, 200)
        self.assertEqual(t_child.status_code, 200)
        self.assertEqual(t_root.data["id"], qr_root_id)
        self.assertEqual(t_child.data["id"], qr_child_id)
        self.assertEqual(t_child.data["items"][0]["quantity"], 2)

        # Invalid order ID -> 404
        self.assertEqual(self.client.get("/api/orders/999999/").status_code, 404)

        # Unauthorized Customer B cannot track Customer A's parent or child
        self._auth_customer(self.customer_b)
        self.assertEqual(self.client.get(f"/api/orders/{qr_root_id}/").status_code, 404)
        self.assertEqual(self.client.get(f"/api/orders/{qr_child_id}/").status_code, 404)
