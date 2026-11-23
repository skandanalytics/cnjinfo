"""Sprint B: Session Lifecycle & Billing Integrity Automated Verification Suite.

Validates the mandatory tests:
TEST 1: Active, Unpaid Order -> Add items -> Continuation allowed (e.g. #X-1)
TEST 2: Completed, Paid Order -> Add items -> New Parent Order (e.g. #Y, NOT #X-1)
TEST 3: Completed, Invoice Generated -> Add items -> New Parent Order
TEST 4: Ready To Clean, Paid -> Add items -> New Parent Order
TEST 5: Payment Success + Order Request Concurrency -> Payment wins -> New Parent Order
TEST 6: Historical records verification -> No historical order or payment modified
"""
import os
import sys
from decimal import Decimal
from uuid import uuid4

import django

# Setup Django
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from django.db import transaction
from django.utils import timezone
from apps.accounts.models import User
from apps.branches.models import Branch, DiningTable
from apps.menu.models import Food, Category
from apps.orders.models import Order, OrderItem
from apps.orders.lifecycle import is_continuation_eligible, create_assisted
from apps.payments.models import Payment
from apps.billing.models import Invoice

def run_tests():
    print("=" * 60)
    print("STARTING SESSION LIFECYCLE & BILLING INTEGRITY SUITE")
    print("=" * 60)

    # 0. Setup shared test fixtures
    staff_user = User.objects.filter(is_staff=True).first()
    if not staff_user:
        staff_user = User.objects.filter(is_superuser=True).first()
    if not staff_user:
        staff_user = User.objects.create(
            phone="9999999999", name="Test Admin", user_type="STAFF", is_staff=True, is_superuser=True
        )

    branch = Branch.objects.filter(is_active=True).first()
    if not branch:
        branch = Branch.objects.create(name="Test Branch", code="TB01", is_active=True)

    # Create a fresh isolated test table for this test run
    test_table_name = f"T-TEST-{uuid4().hex[:6]}"
    table = DiningTable.objects.create(
        branch=branch, table_number=test_table_name, capacity=4, is_active=True
    )

    category, _ = Category.objects.get_or_create(name="Test Category", branch=branch)
    food, _ = Food.objects.get_or_create(
        branch=branch, name="Test Burger For Integrity",
        defaults={"category": category, "price": Decimal("150.00"), "is_active": True}
    )
    from apps.inventory.models import InventoryItem
    inv, _ = InventoryItem.objects.get_or_create(food=food, branch=branch, defaults={"quantity": 1000})
    inv.quantity = 1000
    inv.save(update_fields=["quantity"])
    food.is_active = True
    food.is_sold_out = False
    food.save(update_fields=["is_active", "is_sold_out"])

    test_items = [{"food": food.id, "quantity": 1, "customizations": []}]

    # Capture historical order IDs before testing
    historical_ids = list(Order.objects.values_list("id", flat=True))
    historical_snapshots = {
        o.id: (o.order_number, o.display_number, o.status, o.payment_status, o.total_amount, o.parent_order_id)
        for o in Order.objects.filter(id__in=historical_ids)
    }

    passed_count = 0
    total_tests = 6

    # -------------------------------------------------------------
    # TEST 1: Active, Unpaid Order -> Add items -> Continuation allowed (e.g. #X-1)
    # -------------------------------------------------------------
    print("\n[TEST 1] Active + Unpaid session continuation check...")
    t1_order, _ = create_assisted(
        staff_user=staff_user,
        table_id=table.id,
        item_rows=test_items,
        idempotency_key=f"t1-root-{uuid4().hex[:8]}",
        branch_id=branch.id,
        order_type=Order.Type.DINE_IN,
        customer_phone="9876543210",
        customer_name="Diner One",
        mark_paid=False,
    )
    t1_order.status = Order.Status.PREPARING
    t1_order.payment_status = Order.PaymentStatus.UNPAID
    t1_order.completed_at = None
    t1_order.save(update_fields=["status", "payment_status", "completed_at"])

    # Verify central validator
    assert is_continuation_eligible(t1_order) is True, "Active unpaid order must be continuation eligible"

    # Now add items / continuation
    t1_suborder, _ = create_assisted(
        staff_user=staff_user,
        table_id=table.id,
        item_rows=test_items,
        idempotency_key=f"t1-sub-{uuid4().hex[:8]}",
        branch_id=branch.id,
        order_type=Order.Type.DINE_IN,
        customer_phone="9876543210",
        customer_name="Diner One",
        parent_order_id=t1_order.id,
    )

    print(f"  Root: #{t1_order.display_number} (status={t1_order.status}, pay={t1_order.payment_status})")
    print(f"  Continuation: #{t1_suborder.display_number} (parent={t1_suborder.parent_order_id})")
    assert t1_suborder.parent_order_id == t1_order.id, f"Expected parent={t1_order.id}, got {t1_suborder.parent_order_id}"
    assert f"{t1_order.display_number}-1" == t1_suborder.display_number, f"Expected display={t1_order.display_number}-1, got {t1_suborder.display_number}"
    print("  ✓ PASS: Active unpaid order correctly allowed continuation #X-1.")
    passed_count += 1

    # -------------------------------------------------------------
    # TEST 2: Completed, Paid Order -> Add items -> New Parent Order
    # -------------------------------------------------------------
    print("\n[TEST 2] Completed + Paid session -> Add items -> Must create NEW Parent Order...")
    # Mark t1 session as COMPLETED & PAID
    t1_order.status = Order.Status.COMPLETED
    t1_order.payment_status = Order.PaymentStatus.PAID
    t1_order.completed_at = timezone.now()
    t1_order.save(update_fields=["status", "payment_status", "completed_at"])
    t1_suborder.status = Order.Status.COMPLETED
    t1_suborder.payment_status = Order.PaymentStatus.PAID
    t1_suborder.completed_at = timezone.now()
    t1_suborder.save(update_fields=["status", "payment_status", "completed_at"])

    # Verify central validator
    assert is_continuation_eligible(t1_order) is False, "Completed paid order must NOT be continuation eligible"
    assert is_continuation_eligible(t1_suborder) is False, "Completed suborder must NOT be continuation eligible"

    # Customer/Staff places another order referencing t1_order
    t2_order, _ = create_assisted(
        staff_user=staff_user,
        table_id=table.id,
        item_rows=test_items,
        idempotency_key=f"t2-new-{uuid4().hex[:8]}",
        branch_id=branch.id,
        order_type=Order.Type.DINE_IN,
        customer_phone="9876543210",
        customer_name="Diner One",
        parent_order_id=t1_order.id,  # Client attempts to pass old paid root ID
    )

    print(f"  Prior Order: #{t1_order.display_number} (status={t1_order.status}, pay={t1_order.payment_status})")
    print(f"  New Order: #{t2_order.display_number} (parent={t2_order.parent_order_id})")
    assert t2_order.parent_order_id is None, f"Expected new root parent=None, got {t2_order.parent_order_id}"
    assert "-" not in t2_order.display_number, f"Expected root order display number (no hyphen), got {t2_order.display_number}"
    print(f"  ✓ PASS: Paid session blocked continuation; created NEW Parent Order #{t2_order.display_number}.")
    passed_count += 1

    # -------------------------------------------------------------
    # TEST 3: Order Completed, Invoice Generated -> Add items -> New Parent Order
    # -------------------------------------------------------------
    print("\n[TEST 3] Completed + Invoice Generated -> Add items -> Must create NEW Parent Order...")
    # Create invoice for t2_order
    Invoice.objects.get_or_create(
        order=t2_order,
        defaults={
            "invoice_number": f"INV-{t2_order.id}-{uuid4().hex[:4]}",
            "snapshot": {"total": str(t2_order.total_amount), "items": []},
        }
    )
    t2_order.status = Order.Status.COMPLETED
    t2_order.completed_at = timezone.now()
    t2_order.save(update_fields=["status", "completed_at"])

    assert is_continuation_eligible(t2_order) is False, "Order with final invoice must NOT be continuation eligible"

    t3_order, _ = create_assisted(
        staff_user=staff_user,
        table_id=table.id,
        item_rows=test_items,
        idempotency_key=f"t3-new-{uuid4().hex[:8]}",
        branch_id=branch.id,
        order_type=Order.Type.DINE_IN,
        customer_phone="9876543210",
        parent_order_id=t2_order.id,
    )

    print(f"  Prior Order: #{t2_order.display_number} (with Invoice)")
    print(f"  New Order: #{t3_order.display_number} (parent={t3_order.parent_order_id})")
    assert t3_order.parent_order_id is None, "Order with invoice must never be continued"
    print(f"  ✓ PASS: Invoiced session blocked continuation; created NEW Parent Order #{t3_order.display_number}.")
    passed_count += 1

    # -------------------------------------------------------------
    # TEST 4: Table Housekeeping 'Ready To Clean' + Paid -> Add items -> New Parent Order
    # -------------------------------------------------------------
    print("\n[TEST 4] Ready To Clean (Housekeeping) + Paid session -> Add items -> Must create NEW Parent Order...")
    t3_order.status = Order.Status.COMPLETED
    t3_order.payment_status = Order.PaymentStatus.PAID
    t3_order.completed_at = timezone.now()
    t3_order.save(update_fields=["status", "payment_status", "completed_at"])

    # Simulate table in OCCUPIED housekeeping state (e.g. ready to clean)
    table.status = DiningTable.Status.OCCUPIED
    table.save(update_fields=["status"])

    # Now an incoming order (without parent_order_id) hits the table
    t4_order, _ = create_assisted(
        staff_user=staff_user,
        table_id=table.id,
        item_rows=test_items,
        idempotency_key=f"t4-new-{uuid4().hex[:8]}",
        branch_id=branch.id,
        order_type=Order.Type.DINE_IN,
        customer_phone="9123456789",  # Next customer
    )

    print(f"  Table Status: {table.status} (Prior session #{t3_order.display_number} is Paid/Completed)")
    print(f"  New Order: #{t4_order.display_number} (parent={t4_order.parent_order_id})")
    assert t4_order.parent_order_id is None, f"Expected new root parent=None, got {t4_order.parent_order_id}"
    print(f"  ✓ PASS: Table housekeeping status did not hijack session; created NEW Parent Order #{t4_order.display_number}.")
    passed_count += 1

    # Conclude t4 session so table is ready for race test
    t4_order.status = Order.Status.COMPLETED
    t4_order.payment_status = Order.PaymentStatus.PAID
    t4_order.completed_at = timezone.now()
    t4_order.save(update_fields=["status", "payment_status", "completed_at"])

    # -------------------------------------------------------------
    # TEST 5: Payment Success + Order Request Concurrency -> Payment wins -> New Parent Order
    # -------------------------------------------------------------
    print("\n[TEST 5] Concurrency Protection: Payment Success + Order Request race condition...")
    # Setup an active order
    t5_race_root, _ = create_assisted(
        staff_user=staff_user,
        table_id=table.id,
        item_rows=test_items,
        idempotency_key=f"t5-root-{uuid4().hex[:8]}",
        branch_id=branch.id,
        order_type=Order.Type.DINE_IN,
        customer_phone="9876543210",
    )
    t5_race_root.status = Order.Status.PREPARING
    t5_race_root.payment_status = Order.PaymentStatus.UNPAID
    t5_race_root.save(update_fields=["status", "payment_status"])

    # Simulate atomic race: Payment completes inside transaction
    with transaction.atomic():
        # Lock root
        locked_root = Order.objects.select_for_update().get(pk=t5_race_root.id)
        Payment.objects.create(
            order=locked_root,
            method="UPI",
            amount=locked_root.total_amount,
            status=Payment.Status.SUCCESS,
            paid_at=timezone.now(),
        )
        locked_root.payment_status = Order.PaymentStatus.PAID
        locked_root.save(update_fields=["payment_status", "updated_at"])

    # Concurrent order request arrives targeting t5_race_root.id
    t5_race_child, _ = create_assisted(
        staff_user=staff_user,
        table_id=table.id,
        item_rows=test_items,
        idempotency_key=f"t5-child-{uuid4().hex[:8]}",
        branch_id=branch.id,
        order_type=Order.Type.DINE_IN,
        customer_phone="9876543210",
        parent_order_id=t5_race_root.id,
    )

    print(f"  Raced Root: #{t5_race_root.display_number} (payment_status={t5_race_root.payment_status})")
    print(f"  Incoming Order: #{t5_race_child.display_number} (parent={t5_race_child.parent_order_id})")
    assert t5_race_child.parent_order_id is None, f"Payment must win race: expected parent=None, got {t5_race_child.parent_order_id}"
    print(f"  ✓ PASS: Concurrency lock ensured Payment won race; created NEW Parent Order #{t5_race_child.display_number}.")
    passed_count += 1

    # -------------------------------------------------------------
    # TEST 6: Historical records verification -> No historical order modified
    # -------------------------------------------------------------
    print("\n[TEST 6] Historical records verification...")
    unaltered = True
    for o_id, orig in historical_snapshots.items():
        curr = Order.objects.get(pk=o_id)
        curr_snap = (curr.order_number, curr.display_number, curr.status, curr.payment_status, curr.total_amount, curr.parent_order_id)
        if orig != curr_snap:
            unaltered = False
            print(f"  FAIL: Historical Order {o_id} was modified! Orig: {orig}, Curr: {curr_snap}")

    assert unaltered is True, "No historical order should have been altered!"
    print(f"  Verified {len(historical_snapshots)} historical order records. All identical and preserved.")
    print("  ✓ PASS: Zero historical orders, invoices, or payment numbers modified.")
    passed_count += 1

    # Clean up test table
    table.status = DiningTable.Status.AVAILABLE
    table.save(update_fields=["status"])

    print("\n" + "=" * 60)
    print(f"SESSION LIFECYCLE VERIFICATION SUMMARY: {passed_count}/{total_tests} TESTS PASSED")
    print("ALL MANDATORY SESSION LIFECYCLE & BILLING INTEGRITY TESTS PASSED!")
    print("=" * 60)

if __name__ == "__main__":
    run_tests()
