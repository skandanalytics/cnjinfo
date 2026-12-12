from datetime import timedelta
from decimal import Decimal
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Employee, User
from apps.accounts.services import issue_tokens
from apps.billing.models import Invoice
from apps.billing.services import preview_bill
from apps.branches.models import Branch, DiningTable
from apps.coupons.models import Coupon, CouponRedemption
from apps.menu.models import Category, Food
from apps.orders.lifecycle import serialize_order
from apps.orders.models import Order
from apps.payments.models import Payment
from apps.payments.services import PaymentError, record_counter


class Phase4OrdersAndBillsTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.branch = Branch.objects.create(
            name="Phase4 Main Branch",
            code="P4MAIN",
            address="100 Main St",
            city="Bengaluru",
            contact_number="+919876541001",
            opening_hours="09:00 AM - 11:00 PM",
            is_primary=True,
            is_active=True,
        )
        self.other_branch = Branch.objects.create(
            name="Phase4 Other Branch",
            code="P4OTHER",
            address="200 Side St",
            city="Mysuru",
            contact_number="+919876541099",
            opening_hours="09:00 AM - 11:00 PM",
            is_primary=False,
            is_active=True,
        )
        self.table = DiningTable.objects.create(
            branch=self.branch,
            table_number="T1",
            capacity=4,
            status=DiningTable.Status.OCCUPIED,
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
        self.admin_user = User.objects.create_user(
            phone="+919876541002",
            password="AdminPass!2026",
            name="Admin User",
            user_type=User.UserType.EMPLOYEE,
            is_staff=True,
        )
        Employee.objects.create(
            user=self.admin_user,
            employee_code="EMP4001",
            branch=self.branch,
            role=Employee.Role.ADMIN,
            department="Management",
            status=Employee.Status.ACTIVE,
        )
        self.waiter_user = User.objects.create_user(
            phone="+919876541003",
            password="WaiterPass!2026",
            name="Waiter User",
            user_type=User.UserType.EMPLOYEE,
            is_staff=True,
        )
        Employee.objects.create(
            user=self.waiter_user,
            employee_code="EMP4002",
            branch=self.branch,
            role=Employee.Role.CASHIER,
            department="Service",
            status=Employee.Status.ACTIVE,
        )
        self.other_admin = User.objects.create_user(
            phone="+919876541004",
            password="OtherPass!2026",
            name="Other Admin",
            user_type=User.UserType.EMPLOYEE,
            is_staff=True,
        )
        Employee.objects.create(
            user=self.other_admin,
            employee_code="EMP4003",
            branch=self.other_branch,
            role=Employee.Role.ADMIN,
            department="Management",
            status=Employee.Status.ACTIVE,
        )
        self._seq = 0
        self.admin_token = issue_tokens(self.admin_user)["access"]
        self.waiter_token = issue_tokens(self.waiter_user)["access"]
        self.other_token = issue_tokens(self.other_admin)["access"]

    def _auth(self, token):
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")

    def _make_order(self, **kwargs):
        self._seq += 1
        defaults = dict(
            order_number=f"ORD-P4-{self._seq:04d}",
            branch=self.branch,
            branch_name=self.branch.name,
            order_type=Order.Type.DINE_IN,
            table=self.table,
            table_label=self.table.table_number,
            status=Order.Status.COMPLETED,
            payment_status=Order.PaymentStatus.UNPAID,
            items_subtotal=Decimal("100.00"),
            taxable_amount=Decimal("100.00"),
            gst_rate=Decimal("5.00"),
            gst_amount=Decimal("5.00"),
            total_amount=Decimal("105.00"),
            placed_by=self.admin_user,
        )
        defaults.update(kwargs)
        return Order.objects.create(**defaults)

    # ------------------------------------------------------------------
    # Table Availability (F1 & F2)
    # ------------------------------------------------------------------

    def test_completed_unpaid_order_protects_table_from_public_auto_release_and_clean(self):
        self._make_order(status=Order.Status.COMPLETED, payment_status=Order.PaymentStatus.UNPAID)

        # PublicAvailableTablesView must NOT auto-release an unpaid table
        res = self.client.get(f"/api/public/branches/{self.branch.id}/tables/")
        self.assertEqual(res.status_code, 200)
        self.table.refresh_from_db()
        self.assertEqual(self.table.status, DiningTable.Status.OCCUPIED)

        # TableViewSet.clean must reject unpaid orders
        self._auth(self.admin_token)
        clean_res = self.client.post(f"/api/tables/{self.table.id}/clean/")
        self.assertEqual(clean_res.status_code, 400)
        self.assertEqual(clean_res.data.get("code"), "unpaid_orders")
        self.table.refresh_from_db()
        self.assertEqual(self.table.status, DiningTable.Status.OCCUPIED)

        # TableViewSet.set_status without force must reject unpaid orders
        vacate_res = self.client.post(
            f"/api/tables/{self.table.id}/set-status/",
            {"status": "AVAILABLE"},
            format="json",
        )
        self.assertEqual(vacate_res.status_code, 409)
        self.assertEqual(vacate_res.data.get("code"), "unpaid_orders")

    def test_paid_completed_order_and_cancelled_unpaid_order_allow_table_release(self):
        parent = self._make_order(status=Order.Status.SERVED, payment_status=Order.PaymentStatus.PAID)
        # Cancelled unpaid order should not block release
        self._make_order(
            parent_order=parent,
            continuation_index=1,
            status=Order.Status.CANCELLED,
            payment_status=Order.PaymentStatus.UNPAID,
        )

        self._auth(self.admin_token)
        clean_res = self.client.post(f"/api/tables/{self.table.id}/clean/")
        self.assertEqual(clean_res.status_code, 200)
        self.table.refresh_from_db()
        self.assertEqual(self.table.status, DiningTable.Status.AVAILABLE)

        parent.refresh_from_db()
        self.assertEqual(parent.status, Order.Status.COMPLETED)
        self.assertTrue(Invoice.objects.filter(order=parent).exists())

    def test_child_dinein_unpaid_blocks_but_child_takeaway_does_not_occupy_table(self):
        parent = self._make_order(status=Order.Status.COMPLETED, payment_status=Order.PaymentStatus.PAID)
        # Takeaway child without table must NOT block table
        self._make_order(
            parent_order=parent,
            continuation_index=1,
            order_type=Order.Type.TAKEAWAY,
            table=None,
            table_label="Takeaway",
            status=Order.Status.PREPARING,
            payment_status=Order.PaymentStatus.UNPAID,
        )
        self._auth(self.admin_token)
        res_ok = self.client.post(f"/api/tables/{self.table.id}/clean/")
        self.assertEqual(res_ok.status_code, 200)

        # Re-occupy and add an unpaid Dine-In child sharing parent's table
        self.table.status = DiningTable.Status.OCCUPIED
        self.table.save(update_fields=["status"])
        self._make_order(
            parent_order=parent,
            continuation_index=2,
            order_type=Order.Type.DINE_IN,
            table=None,
            table_label=self.table.table_number,
            status=Order.Status.COMPLETED,
            payment_status=Order.PaymentStatus.UNPAID,
        )
        res_blocked = self.client.post(f"/api/tables/{self.table.id}/clean/")
        self.assertEqual(res_blocked.status_code, 400)
        self.assertEqual(res_blocked.data.get("code"), "unpaid_orders")

    # ------------------------------------------------------------------
    # Counter Payment Settlement (F3)
    # ------------------------------------------------------------------

    def test_counter_payment_excludes_cancelled_child_and_handles_prior_failed_pending(self):
        parent = self._make_order(status=Order.Status.COMPLETED, payment_status=Order.PaymentStatus.UNPAID)
        active_child = self._make_order(
            parent_order=parent,
            continuation_index=1,
            status=Order.Status.COMPLETED,
            payment_status=Order.PaymentStatus.UNPAID,
        )
        cancelled_child = self._make_order(
            parent_order=parent,
            continuation_index=2,
            status=Order.Status.CANCELLED,
            payment_status=Order.PaymentStatus.UNPAID,
        )
        # Prior FAILED / PENDING payment rows must not prevent valid SUCCESS settlement
        Payment.objects.create(
            order=parent, method=Payment.Method.CASH, amount=parent.total_amount, status=Payment.Status.FAILED
        )
        Payment.objects.create(
            order=active_child, method=Payment.Method.CASH, amount=active_child.total_amount, status=Payment.Status.PENDING
        )

        record_counter(self.admin_user, parent.id, method="CASH")

        parent.refresh_from_db()
        active_child.refresh_from_db()
        cancelled_child.refresh_from_db()

        self.assertEqual(parent.payment_status, Order.PaymentStatus.PAID)
        self.assertEqual(active_child.payment_status, Order.PaymentStatus.PAID)
        self.assertEqual(cancelled_child.payment_status, Order.PaymentStatus.UNPAID)
        self.assertTrue(Payment.objects.filter(order=active_child, status=Payment.Status.SUCCESS).exists())
        self.assertFalse(Payment.objects.filter(order=cancelled_child, status=Payment.Status.SUCCESS).exists())

        # Duplicate settlement must raise 409 already_paid
        with self.assertRaises(PaymentError) as ctx:
            record_counter(self.admin_user, parent.id, method="CASH")
        self.assertEqual(ctx.exception.code, "already_paid")

    # ------------------------------------------------------------------
    # Combined Billing (F4)
    # ------------------------------------------------------------------

    def test_combined_takeaway_charge_and_child_coupons_match_preview_bill(self):
        parent = self._make_order(
            status=Order.Status.COMPLETED,
            takeaway_charge=Decimal("0.00"),
            coupon_discount_total=Decimal("0.00"),
            total_amount=Decimal("105.00"),
        )
        child_ta = self._make_order(
            parent_order=parent,
            continuation_index=1,
            order_type=Order.Type.TAKEAWAY,
            table=None,
            table_label="Takeaway",
            status=Order.Status.COMPLETED,
            takeaway_charge=Decimal("20.00"),
            coupon_discount_total=Decimal("10.00"),
            total_amount=Decimal("115.00"),
        )
        coupon = Coupon.objects.create(
            branch=self.branch,
            code="SAVE10",
            discount_type="FLAT",
            discount_value=Decimal("10.00"),
            valid_from=timezone.now() - timedelta(days=1),
            valid_to=timezone.now() + timedelta(days=7),
        )
        CouponRedemption.objects.create(
            coupon=coupon,
            order=child_ta,
            coupon_code=coupon.code,
            discount_amount=Decimal("10.00"),
        )

        serialized = serialize_order(parent)
        preview = preview_bill(parent)

        self.assertEqual(serialized["combined_takeaway_charge"], preview["takeaway_charge"])
        self.assertEqual(serialized["combined_takeaway_charge"], "20.00")
        self.assertEqual(serialized["combined_coupon_discount_total"], preview["coupon_discount_total"])
        self.assertEqual(serialized["combined_coupon_discount_total"], "10.00")
        self.assertEqual(serialized["coupon_code"], "SAVE10")
        self.assertEqual(serialized["combined_total"], preview["total_amount"])

        # Single-order serialization remains unchanged
        single = self._make_order(table=None, order_type=Order.Type.TAKEAWAY, takeaway_charge=Decimal("15.00"))
        single_ser = serialize_order(single)
        self.assertFalse(single_ser["has_continuations"])
        self.assertEqual(single_ser["combined_takeaway_charge"], "15.00")

    # ------------------------------------------------------------------
    # Permissions & Branch Isolation
    # ------------------------------------------------------------------

    def test_permissions_and_branch_isolation(self):
        order = self._make_order(status=Order.Status.PENDING, payment_status=Order.PaymentStatus.UNPAID)

        # Non-admin employee cannot force-vacate an unpaid table
        self._auth(self.waiter_token)
        res_waiter = self.client.post(
            f"/api/tables/{self.table.id}/set-status/",
            {"status": "AVAILABLE", "force": True},
            format="json",
        )
        self.assertEqual(res_waiter.status_code, 403)

        # Other-branch admin cannot clean table, record counter payment, or access bill/invoice
        self._auth(self.other_token)
        self.assertEqual(self.client.post(f"/api/tables/{self.table.id}/clean/").status_code, 404)
        self.assertEqual(self.client.get(f"/api/orders/{order.id}/bill-preview/").status_code, 404)
        with self.assertRaises(PaymentError) as ctx:
            record_counter(self.other_admin, order.id)
        self.assertEqual(ctx.exception.http_status, 404)

        # InvoiceDownloadView returns 409 for PENDING Dine-In and 200 PDF for COMPLETED
        self._auth(self.admin_token)
        inv_pending = self.client.get(f"/api/orders/{order.id}/invoice/")
        self.assertEqual(inv_pending.status_code, 409)

        order.status = Order.Status.COMPLETED
        order.save(update_fields=["status"])
        inv_ready = self.client.get(f"/api/orders/{order.id}/invoice/")
        self.assertEqual(inv_ready.status_code, 200)
        self.assertEqual(inv_ready["Content-Type"], "application/pdf")

    # ------------------------------------------------------------------
    # Phase 10 Stage 3B (MED-1): Bounded query count on GET /api/orders/
    # ------------------------------------------------------------------

    def test_orders_list_query_count_bounded_and_response_consistent(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        for idx in range(5):
            parent = self._make_order(
                status=Order.Status.COMPLETED,
                payment_status=Order.PaymentStatus.PAID,
                total_amount=Decimal("105.00"),
            )
            self._make_order(
                parent_order=parent,
                continuation_index=1,
                order_type=Order.Type.TAKEAWAY,
                table=None,
                table_label="Takeaway",
                status=Order.Status.COMPLETED,
                payment_status=Order.PaymentStatus.PAID,
                total_amount=Decimal("50.00"),
            )
            Payment.objects.create(
                order=parent,
                method=Payment.Method.CASH,
                amount=parent.total_amount,
                status=Payment.Status.SUCCESS,
            )

        self._auth(self.admin_token)
        with CaptureQueriesContext(connection) as ctx:
            res = self.client.get("/api/orders/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data), 10)
        # Prefetched list endpoint must stay O(1) in query count, not N+1 per order
        self.assertLessEqual(len(ctx), 25)
        first = res.data[0]
        self.assertIn("combined_items", first)
        self.assertIn("applied_coupons", first)
        self.assertIn("continuations", first)

    def test_admin_can_apply_first_time_coupon_without_phone(self):
        from apps.coupons.models import Coupon
        from django.utils import timezone
        from datetime import timedelta

        now = timezone.now()
        Coupon.objects.create(
            branch=self.branch,
            code="WELCOME100",
            discount_type=Coupon.Type.FLAT,
            discount_value=Decimal("50.00"),
            min_order_value=Decimal("100.00"),
            is_first_time_auto=True,
            auto_apply=True,
            is_active=True,
            valid_from=now - timedelta(days=1),
            valid_to=now + timedelta(days=30),
        )
        from apps.orders.models import OrderItem
        order = self._make_order(
            status=Order.Status.PENDING,
            items_subtotal=Decimal("200.00"),
            taxable_amount=Decimal("200.00"),
            total_amount=Decimal("210.00"),
        )
        OrderItem.objects.create(
            order=order,
            food=self.food,
            food_name=self.food.name,
            unit_price=Decimal("100.00"),
            quantity=2,
            line_total=Decimal("200.00"),
        )
        self._auth(self.admin_token)
        res = self.client.patch(f"/api/orders/{order.id}/", {"coupon_code": "WELCOME100"}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(Decimal(str(res.data["coupon_discount_total"])), Decimal("50.00"))
        self.assertEqual(res.data["coupon_code"], "WELCOME100")

    def test_per_order_clean_isolation_with_sibling_pending_order(self):
        from apps.orders.lifecycle import serialize_order
        order_a = self._make_order(status=Order.Status.COMPLETED, payment_status=Order.PaymentStatus.PAID)
        order_b = self._make_order(status=Order.Status.PENDING, payment_status=Order.PaymentStatus.UNPAID)
        self.table.status = DiningTable.Status.OCCUPIED
        self.table.save(update_fields=["status"])

        self.assertFalse(serialize_order(order_a)["is_table_cleaned"])

        self._auth(self.admin_token)
        res = self.client.post(f"/api/tables/{self.table.id}/clean/", {"order_id": order_a.id}, format="json")
        self.assertEqual(res.status_code, 200)

        order_a.refresh_from_db()
        order_b.refresh_from_db()
        self.table.refresh_from_db()
        self.assertTrue(serialize_order(order_a)["is_table_cleaned"])
        self.assertFalse(serialize_order(order_b)["is_table_cleaned"])
        # Table stays OCCUPIED while Order B is still Pending & Unpaid
        self.assertEqual(self.table.status, DiningTable.Status.OCCUPIED)
