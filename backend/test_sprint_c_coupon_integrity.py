import os
import sys

# Setup Django environment
backend_dir = os.path.dirname(os.path.abspath(__file__))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')

import django
django.setup()

from decimal import Decimal
from datetime import datetime, timezone as dt_tz, timedelta
import uuid

from apps.accounts.models import User
from apps.branches.models import Branch, DiningTable
from apps.coupons.models import Coupon, CouponRedemption
from apps.coupons.services import (
    apply_coupons,
    redeem,
    is_first_time,
    ensure_welcome100_coupon,
    discount_for
)
from apps.orders.models import Order
from apps.orders.pricing import price_order, Line
from apps.orders.lifecycle import serialize_order
from apps.billing.services import breakdown
from apps.menu.models import Category, Food

def run_tests():
    print("=" * 60)
    print("STARTING SPRINT C - 12 MANDATORY AUTOMATED TESTS")
    print("=" * 60)
    
    passed = 0
    failed = 0
    
    # Setup test branch, table, category and food
    branch, _ = Branch.objects.get_or_create(
        code="test-sprint-c-branch",
        defaults={
            "name": "Sprint C Test Branch",
            "is_active": True,
            "gst_rate": Decimal("0.00"),
            "service_charge_rate": Decimal("0.00")
        }
    )
    branch.gst_rate = Decimal("0.00")
    branch.service_charge_rate = Decimal("0.00")
    branch.save()
    
    table, _ = DiningTable.objects.get_or_create(
        branch=branch,
        table_number="T-99",
        defaults={"capacity": 4, "is_active": True}
    )
    
    cat, _ = Category.objects.get_or_create(
        branch=branch,
        name="Sprint C Category"
    )
    
    food_1000, _ = Food.objects.get_or_create(
        branch=branch,
        name="Dish 1000",
        defaults={"price": Decimal("1000.00"), "category": cat, "is_active": True}
    )
    food_1000.price = Decimal("1000.00")
    food_1000.save()

    food_500, _ = Food.objects.get_or_create(
        branch=branch,
        name="Dish 500",
        defaults={"price": Decimal("500.00"), "category": cat, "is_active": True}
    )
    food_500.price = Decimal("500.00")
    food_500.save()

    food_600, _ = Food.objects.get_or_create(
        branch=branch,
        name="Dish 600",
        defaults={"price": Decimal("600.00"), "category": cat, "is_active": True}
    )
    food_600.price = Decimal("600.00")
    food_600.save()

    # Create coupons for testing
    now = datetime.now(dt_tz.utc)
    c_fixed, _ = Coupon.objects.get_or_create(
        branch=branch,
        code="FIXED100",
        defaults={
            "discount_type": Coupon.Type.FLAT,
            "discount_value": Decimal("100.00"),
            "min_order_value": Decimal("200.00"),
            "valid_from": now - timedelta(days=1),
            "valid_to": now + timedelta(days=30),
            "is_active": True
        }
    )
    c_fixed.discount_type = Coupon.Type.FLAT
    c_fixed.discount_value = Decimal("100.00")
    c_fixed.min_order_value = Decimal("200.00")
    c_fixed.is_active = True
    c_fixed.save()

    c_pct, _ = Coupon.objects.get_or_create(
        branch=branch,
        code="PCT10",
        defaults={
            "discount_type": Coupon.Type.PERCENT,
            "discount_value": Decimal("10.00"),
            "min_order_value": Decimal("200.00"),
            "valid_from": now - timedelta(days=1),
            "valid_to": now + timedelta(days=30),
            "is_active": True
        }
    )
    c_pct.discount_type = Coupon.Type.PERCENT
    c_pct.discount_value = Decimal("10.00")
    c_pct.min_order_value = Decimal("200.00")
    c_pct.is_active = True
    c_pct.save()

    # -------------------------------------------------------------------------
    # TEST 1: Fixed Amount Coupon (Subtotal=1000, Coupon=100 -> Final=900)
    # -------------------------------------------------------------------------
    try:
        lines = [Line(food_id=food_1000.id, quantity=1)]
        pricing = price_order(
            branch=branch,
            lines=lines,
            order_type="DINE_IN",
            coupon_codes=["FIXED100"]
        )
        assert pricing["coupon_discount_total"] == Decimal("100.00"), f"Expected coupon 100, got {pricing['coupon_discount_total']}"
        assert pricing["total_amount"] == Decimal("900.00"), f"Expected total 900, got {pricing['total_amount']}"
        print("✓ TEST 1 PASSED: Fixed Amount Coupon (1000 - 100 = 900)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 1 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 2: Percentage Coupon (Subtotal=1000, Coupon=10% -> Final=900)
    # -------------------------------------------------------------------------
    try:
        lines = [Line(food_id=food_1000.id, quantity=1)]
        pricing = price_order(
            branch=branch,
            lines=lines,
            order_type="DINE_IN",
            coupon_codes=["PCT10"]
        )
        assert pricing["coupon_discount_total"] == Decimal("100.00"), f"Expected coupon 100, got {pricing['coupon_discount_total']}"
        assert pricing["total_amount"] == Decimal("900.00"), f"Expected total 900, got {pricing['total_amount']}"
        print("✓ TEST 2 PASSED: Percentage Coupon 10% (1000 - 100 = 900)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 2 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 3: Coupon Never Increases Amount (Final <= Original)
    # -------------------------------------------------------------------------
    try:
        branch.gst_rate = Decimal("5.00")
        branch.service_charge_rate = Decimal("2.00")
        branch.save()

        lines = [Line(food_id=food_1000.id, quantity=1)]
        base_pricing = price_order(
            branch=branch,
            lines=lines,
            order_type="DINE_IN",
            coupon_codes=[]
        )
        coupon_pricing = price_order(
            branch=branch,
            lines=lines,
            order_type="DINE_IN",
            coupon_codes=["FIXED100"]
        )
        assert coupon_pricing["total_amount"] <= base_pricing["total_amount"], (
            f"Coupon price {coupon_pricing['total_amount']} cannot exceed base {base_pricing['total_amount']}"
        )
        assert coupon_pricing["total_amount"] < base_pricing["total_amount"]
        print(f"✓ TEST 3 PASSED: Coupon Never Increases Amount (Base: {base_pricing['total_amount']}, With Coupon: {coupon_pricing['total_amount']})")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 3 FAILED: {e}")
        failed += 1
    finally:
        branch.gst_rate = Decimal("0.00")
        branch.service_charge_rate = Decimal("0.00")
        branch.save()

    # -------------------------------------------------------------------------
    # TEST 4: Welcome100 Auto Apply First Successful Order (Subtotal=500 -> Auto Applied)
    # -------------------------------------------------------------------------
    try:
        phone_1 = f"99{uuid.uuid4().hex[:8]}"
        c1 = User.objects.create_user(phone=phone_1, name="First Timer")
        
        ensure_welcome100_coupon(branch, force=True)
        w100 = Coupon.objects.get(code="WELCOME100", branch=branch)
        
        assert is_first_time(c1) is True, "Customer should be first-time"
        
        lines = [Line(food_id=food_500.id, quantity=1)]
        pricing_auto = price_order(
            branch=branch,
            lines=lines,
            order_type="DINE_IN",
            customer=c1,
            coupon_codes=None,
            allow_auto=True
        )
        applied_codes = [c["code"] for c in pricing_auto["coupons"]]
        assert "WELCOME100" in applied_codes, f"WELCOME100 should be auto-applied for >= 500, got: {applied_codes}"
        assert pricing_auto["coupon_discount_total"] == Decimal("100.00"), f"Expected 100 discount, got {pricing_auto['coupon_discount_total']}"
        assert pricing_auto["total_amount"] == Decimal("400.00"), f"Expected total 400, got {pricing_auto['total_amount']}"
        print("✓ TEST 4 PASSED: Welcome100 Auto Apply First Successful Order (Subtotal=500 -> Auto Applied, Total=400)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 4 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 5: Welcome100 Second Order (Not Applied)
    # -------------------------------------------------------------------------
    try:
        order_num_1 = f"ORD-{uuid.uuid4().hex[:8]}"
        o1 = Order.objects.create(
            order_number=order_num_1,
            branch=branch,
            customer=c1,
            order_type=Order.Type.DINE_IN,
            table=table,
            table_label="T-99",
            status=Order.Status.COMPLETED,
            payment_status=Order.PaymentStatus.PAID,
            total_amount=Decimal("400.00")
        )
        # Redeem welcome100 on o1
        CouponRedemption.objects.create(
            coupon=w100,
            coupon_code="WELCOME100",
            customer=c1,
            order=o1,
            discount_amount=Decimal("100.00")
        )
        
        assert is_first_time(c1) is False, "Customer with completed order must not be first-time"
        
        lines2 = [Line(food_id=food_600.id, quantity=1)]
        pricing2 = price_order(
            branch=branch,
            lines=lines2,
            order_type="DINE_IN",
            customer=c1,
            coupon_codes=["WELCOME100"],
            allow_auto=True
        )
        applied_codes2 = [c["code"] for c in pricing2["coupons"]]
        assert "WELCOME100" not in applied_codes2, f"WELCOME100 must not apply on second order, got {applied_codes2}"
        assert pricing2["total_amount"] == Decimal("600.00"), f"Expected total 600, got {pricing2['total_amount']}"
        print("✓ TEST 5 PASSED: Welcome100 Second Order (Not Applied, Total=600)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 5 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 6: Failed Payment (Coupon Not Consumed)
    # -------------------------------------------------------------------------
    try:
        phone_2 = f"99{uuid.uuid4().hex[:8]}"
        c2 = User.objects.create_user(phone=phone_2, name="Failed Payment User")
        
        order_num_f = f"ORD-{uuid.uuid4().hex[:8]}"
        o_failed = Order.objects.create(
            order_number=order_num_f,
            branch=branch,
            customer=c2,
            order_type=Order.Type.DINE_IN,
            table=table,
            table_label="T-99",
            status=Order.Status.CANCELLED,
            payment_status=Order.PaymentStatus.FAILED,
            total_amount=Decimal("500.00")
        )
        CouponRedemption.objects.create(
            coupon=w100,
            coupon_code="WELCOME100",
            customer=c2,
            order=o_failed,
            discount_amount=Decimal("100.00")
        )
        
        assert is_first_time(c2) is True, "Failed payment must not consume first-time status"
        
        lines_fail = [Line(food_id=food_500.id, quantity=1)]
        pricing_fail = price_order(
            branch=branch,
            lines=lines_fail,
            order_type="DINE_IN",
            customer=c2,
            coupon_codes=["WELCOME100"],
            allow_auto=True
        )
        applied_codes_fail = [c["code"] for c in pricing_fail["coupons"]]
        assert "WELCOME100" in applied_codes_fail, f"WELCOME100 should still apply after failed payment, got {applied_codes_fail}"
        print("✓ TEST 6 PASSED: Failed Payment (Coupon Not Consumed, Auto-Applies for Next Order)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 6 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 7: Duplicate Apply Click (Single Discount)
    # -------------------------------------------------------------------------
    try:
        lines_dup = [Line(food_id=food_500.id, quantity=1)]
        pricing_dup = price_order(
            branch=branch,
            lines=lines_dup,
            order_type="DINE_IN",
            customer=c2,
            coupon_codes=["WELCOME100", "WELCOME100", "welcome100"],
            allow_auto=False
        )
        assert len(pricing_dup["coupons"]) == 1, f"Expected exactly 1 coupon applied, got {len(pricing_dup['coupons'])}"
        assert pricing_dup["coupon_discount_total"] == Decimal("100.00"), f"Expected discount 100, got {pricing_dup['coupon_discount_total']}"
        print("✓ TEST 7 PASSED: Duplicate Apply Click (Single Discount Enforced, Exactly 1 Applied)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 7 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 8: Coupon Visibility Kitchen Completed (Coupon Still Visible)
    # -------------------------------------------------------------------------
    try:
        phone_3 = f"99{uuid.uuid4().hex[:8]}"
        c3 = User.objects.create_user(phone=phone_3, name="Kitchen Lifecycle Customer")
        order_num_k = f"ORD-{uuid.uuid4().hex[:8]}"
        
        o_kitchen = Order.objects.create(
            order_number=order_num_k,
            branch=branch,
            customer=c3,
            order_type=Order.Type.DINE_IN,
            table=table,
            table_label="T-99",
            status=Order.Status.PREPARING,
            payment_status=Order.PaymentStatus.UNPAID,
            total_amount=Decimal("450.00"),
            coupon_discount_total=Decimal("50.00")
        )
        # Add redemption
        CouponRedemption.objects.create(
            coupon=c_fixed,
            coupon_code="FIXED100",
            customer=c3,
            order=o_kitchen,
            discount_amount=Decimal("50.00")
        )
        
        # Kitchen completes the order
        o_kitchen.status = Order.Status.SERVED
        o_kitchen.save(update_fields=["status"])
        
        serialized = serialize_order(o_kitchen)
        assert serialized.get("coupon_code") == "FIXED100" or "FIXED100" in serialized.get("coupon_codes", []), (
            f"Coupon must remain visible after kitchen completion! Got {serialized}"
        )
        assert Decimal(str(serialized.get("coupon_discount_total", 0))) == Decimal("50.00"), (
            f"Expected coupon_discount_total 50.00, got {serialized.get('coupon_discount_total')}"
        )
        print("✓ TEST 8 PASSED: Coupon Visibility Kitchen Completed (Coupon Still Visible)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 8 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 9: Invoice Generation (Coupon Visible, Discount Correct)
    # -------------------------------------------------------------------------
    try:
        bill_data = breakdown(order=o_kitchen)
        coupon_disc = Decimal(str(bill_data.get("coupon_discount_total", 0)))
        assert coupon_disc == Decimal("50.00"), (
            f"Invoice/Bill breakdown must include coupon discount. Got {bill_data}"
        )
        assert "FIXED100" in bill_data.get("coupon_codes", []) or bill_data.get("coupon_code") == "FIXED100", (
            f"Invoice must display coupon code. Got {bill_data.get('coupon_codes')}"
        )
        print("✓ TEST 9 PASSED: Invoice Generation (Coupon Visible, Discount Correct)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 9 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 10: POS vs Checkout (Identical Totals)
    # -------------------------------------------------------------------------
    try:
        branch.gst_rate = Decimal("5.00")
        branch.save()
        lines_pos = [Line(food_id=food_1000.id, quantity=1)]
        pricing_pos = price_order(
            branch=branch,
            lines=lines_pos,
            order_type="DINE_IN",
            coupon_codes=["FIXED100"]
        )
        pricing_checkout = price_order(
            branch=branch,
            lines=lines_pos,
            order_type="DINE_IN",
            coupon_codes=["FIXED100"]
        )
        assert pricing_pos["total_amount"] == pricing_checkout["total_amount"] == Decimal("945.00"), (
            f"POS ({pricing_pos['total_amount']}) and Checkout ({pricing_checkout['total_amount']}) must match exactly (945.00)"
        )
        print(f"✓ TEST 10 PASSED: POS vs Checkout (Identical Totals = {pricing_pos['total_amount']})")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 10 FAILED: {e}")
        failed += 1
    finally:
        branch.gst_rate = Decimal("0.00")
        branch.save()

    # -------------------------------------------------------------------------
    # TEST 11: Multiple Browser Refresh (Coupon Persists)
    # -------------------------------------------------------------------------
    try:
        for _ in range(5):
            refreshed_order = Order.objects.get(id=o_kitchen.id)
            serialized = serialize_order(refreshed_order)
            assert serialized["coupon_code"] == "FIXED100"
            assert Decimal(str(serialized["coupon_discount_total"])) == Decimal("50.00")
        print("✓ TEST 11 PASSED: Multiple Browser Refresh (Coupon Persists across repeated re-fetches)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 11 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 12: Order Snapshot (Coupon Data Stored Permanently)
    # -------------------------------------------------------------------------
    try:
        order_num_s = f"ORD-{uuid.uuid4().hex[:8]}"
        o_snap = Order.objects.create(
            order_number=order_num_s,
            branch=branch,
            customer=c3,
            order_type=Order.Type.DINE_IN,
            table=table,
            table_label="T-99",
            status=Order.Status.COMPLETED,
            payment_status=Order.PaymentStatus.PAID,
            total_amount=Decimal("900.00"),
            coupon_discount_total=Decimal("100.00")
        )
        # Add redemption record
        red = CouponRedemption.objects.create(
            coupon=w100,
            coupon_code="WELCOME100",
            customer=c3,
            order=o_snap,
            discount_amount=Decimal("100.00")
        )
        
        # Verify serialized order snapshot contains permanent coupon details
        serialized_snap = serialize_order(o_snap)
        assert serialized_snap["coupon_code"] == "WELCOME100"
        assert len(serialized_snap["applied_coupons"]) == 1
        app = serialized_snap["applied_coupons"][0]
        assert app["code"] == "WELCOME100"
        assert app["type"] == "FLAT"
        assert Decimal(app["value"]) == Decimal("100.00")
        assert Decimal(app["amount"]) == Decimal("100.00")
        assert "applied_at" in app
        print("✓ TEST 12 PASSED: Order Snapshot (Coupon Data Stored Permanently in Order & Redemptions)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 12 FAILED: {e}")
        failed += 1

    print("=" * 60)
    print(f"RESULTS: {passed} PASSED, {failed} FAILED out of 12")
    print("=" * 60)
    if failed > 0:
        sys.exit(1)

if __name__ == "__main__":
    run_tests()
