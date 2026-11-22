from decimal import Decimal
from django.test import TestCase
from apps.accounts.models import User
from apps.branches.models import Branch, DiningTable
from apps.menu.models import Category, Food
from apps.orders.models import Order
from apps.orders.lifecycle import create_from_cart, create_assisted, is_continuation_eligible, OrderError
from apps.carts.models import Cart, CartItem
from apps.billing.models import Invoice
from tests.helpers import make_branch, make_staff


class SessionClosureRulesTests(TestCase):
    def setUp(self):
        self.branch = make_branch("SCR")
        self.table = DiningTable.objects.create(
            branch=self.branch, table_number="T1", capacity=4, is_active=True, status="AVAILABLE"
        )
        emp = make_staff("+919700000099", "ADMIN", self.branch, code="ADMSCR")
        self.admin = emp.user
        self.customer = User.objects.create_user(
            phone="+918888888888", email="cust@test.com", password="password", user_type=User.UserType.CUSTOMER
        )
        self.category = Category.objects.create(branch=self.branch, name="Main")
        self.food = Food.objects.create(
            branch=self.branch, category=self.category, name="Burger", price=Decimal("100.00"), is_active=True
        )

    def _setup_cart(self):
        cart, _ = Cart.objects.get_or_create(
            user=self.customer, branch=self.branch, status=Cart.Status.ACTIVE,
            defaults={"order_type": Order.Type.DINE_IN, "table": self.table}
        )
        cart.table = self.table
        cart.order_type = Order.Type.DINE_IN
        cart.save()
        cart.items.all().delete()
        CartItem.objects.create(cart=cart, food=self.food, quantity=1)
        return cart

    def test_active_session_allows_continuation(self):
        """Active session (Pending/Preparing, Unpaid) allows continuation orders #6-1."""
        order1 = Order.objects.create(
            order_number="ORD001", display_order_number="1", branch=self.branch, table=self.table,
            customer=self.customer, customer_phone=self.customer.phone,
            order_type=Order.Type.DINE_IN, status=Order.Status.PREPARING,
            payment_status=Order.PaymentStatus.UNPAID, total_amount=Decimal("100.00")
        )
        self.assertTrue(is_continuation_eligible(order1))

        # Place new order via assisted
        item_rows = [{"food": self.food.id, "quantity": 1}]
        suborder, _ = create_assisted(
            staff_user=self.admin, table_id=self.table.id, item_rows=item_rows,
            idempotency_key="key-sub-1", order_type=Order.Type.DINE_IN,
            parent_order_id=order1.id, customer_phone=self.customer.phone
        )
        self.assertEqual(suborder.parent_order_id, order1.id)
        self.assertEqual(suborder.continuation_index, 1)
        self.assertEqual(suborder.display_order_number, "1-1")

    def test_paid_session_blocks_continuation_and_creates_new_parent_order(self):
        """Paid session (status=COMPLETED, payment=PAID) blocks continuation and creates new parent order."""
        order1 = Order.objects.create(
            order_number="ORD002", display_order_number="2", branch=self.branch, table=self.table,
            customer=self.customer, customer_phone=self.customer.phone,
            order_type=Order.Type.DINE_IN, status=Order.Status.COMPLETED,
            payment_status=Order.PaymentStatus.PAID, total_amount=Decimal("100.00")
        )
        self.assertFalse(is_continuation_eligible(order1))

        # Customer placing another order via cart
        self._setup_cart()
        new_order, _ = create_from_cart(
            user=self.customer, branch=self.branch, idempotency_key="key-new-1",
            payment_method="COUNTER", parent_order_id=order1.id, customer_phone=self.customer.phone
        )
        self.assertIsNone(new_order.parent_order_id)
        self.assertEqual(new_order.continuation_index, 0)
        self.assertNotEqual(new_order.id, order1.id)

    def test_invoiced_session_blocks_continuation(self):
        """Invoiced session (bill generated, even if status is not completed) blocks continuation."""
        order1 = Order.objects.create(
            order_number="ORD003", display_order_number="3", branch=self.branch, table=self.table,
            customer=self.customer, customer_phone=self.customer.phone,
            order_type=Order.Type.DINE_IN, status=Order.Status.SERVED,
            payment_status=Order.PaymentStatus.UNPAID, total_amount=Decimal("100.00")
        )
        Invoice.objects.create(order=order1, invoice_number="INV003", snapshot={})
        self.assertFalse(is_continuation_eligible(order1))

        with self.assertRaises(OrderError) as ctx:
            item_rows = [{"food": self.food.id, "quantity": 1}]
            create_assisted(
                staff_user=self.admin, table_id=self.table.id, item_rows=item_rows,
                idempotency_key="key-inv-1", order_type=Order.Type.DINE_IN,
                parent_order_id=order1.id, customer_phone=self.customer.phone
            )
        self.assertEqual(ctx.exception.code, "continuation_closed")

    def test_table_ready_to_clean_occupied_allows_new_parent_order(self):
        """When table is OCCUPIED awaiting cleaning from a paid session, a new order succeeds as a new parent order."""
        self.table.status = DiningTable.Status.OCCUPIED
        self.table.save()

        order1 = Order.objects.create(
            order_number="ORD004", display_order_number="4", branch=self.branch, table=self.table,
            customer=self.customer, customer_phone=self.customer.phone,
            order_type=Order.Type.DINE_IN, status=Order.Status.COMPLETED,
            payment_status=Order.PaymentStatus.PAID, total_amount=Decimal("100.00")
        )

        # Place assisted order without parent_order_id
        item_rows = [{"food": self.food.id, "quantity": 1}]
        new_order, _ = create_assisted(
            staff_user=self.admin, table_id=self.table.id, item_rows=item_rows,
            idempotency_key="key-occ-1", order_type=Order.Type.DINE_IN,
            customer_phone="+917777777777"
        )
        self.assertIsNone(new_order.parent_order_id)
        self.assertEqual(new_order.continuation_index, 0)
        self.assertNotEqual(new_order.id, order1.id)
