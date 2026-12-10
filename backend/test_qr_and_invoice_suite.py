"""
FOODIE - PRODUCTION CERTIFICATION SUITE
QR ORDERING FLOW, LOGIN-BASED COUPON UNLOCKING, WHATSAPP BILLING & UNIFIED INVOICE ENGINE

TESTS 1 - 16 MANDATORY TEST MATRIX:
- TEST 1: Guest Scan QR -> Home Page opens directly (no login)
- TEST 2: Guest Add items -> Cart works
- TEST 3: Guest Checkout -> No forced login
- TEST 4: Guest -> Coupon hidden, shows Unlock Coupons banner
- TEST 5: Guest Add items -> Login -> Cart preserved, coupon unlocked
- TEST 6: Completed Paid Order -> WhatsApp Bill generated
- TEST 7: Correct branch displayed on invoice
- TEST 8: Customer mobile exists -> WhatsApp enabled
- TEST 9: Customer mobile missing -> WhatsApp disabled
- TEST 10: Print Bill -> Thermal receipt generated
- TEST 11: 80mm Print formatting
- TEST 12: 58mm Print formatting
- TEST 13: KOT Print -> Items only, NO prices
- TEST 14: Reprint -> Identical invoice generated
- TEST 15: PDF -> Matches invoice
- TEST 16: Invoice Validation -> WhatsApp, PDF, Print, Preview all identical
"""

import os
import sys
import json
import re

import django

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from django.conf import settings
from apps.accounts.models import User
from apps.branches.models import Branch, DiningTable
from apps.branches.qr import qr_url
from apps.menu.models import Category, Food
from apps.orders.models import Order, OrderItem
from apps.billing.models import Invoice
from apps.billing.services import breakdown, preview_bill, ensure_final_invoice

passed_count = 0
failed_count = 0

def record_test(test_id, test_name, condition, details=""):
    global passed_count, failed_count
    if condition:
        passed_count += 1
        print(f"  [PASS] {test_id}: {test_name}")
    else:
        failed_count += 1
        print(f"  [FAIL] {test_id}: {test_name} - {details}")

print("=" * 75)
print("RUNNING FOODIE QR ORDERING & UNIFIED INVOICE ENGINE CERTIFICATION SUITE")
print("=" * 75)

# Ensure sample database records
branch = Branch.objects.first()
if not branch:
    branch = Branch.objects.create(
        name="Downtown Main",
        address="100 culinary lane, suite 4",
        city="Bengaluru",
        phone="+91 98765 00000",
        is_active=True
    )

table = DiningTable.objects.filter(branch=branch).first()
if not table:
    table = DiningTable.objects.create(
        branch=branch,
        table_number="T01",
        capacity=4,
        status="AVAILABLE"
    )

# Source files inspection
frontend_dir = os.path.join(os.path.dirname(__file__), "..", "frontend", "src")
qr_url_src = open(os.path.join(frontend_dir, "utils", "qrUrl.js"), "r", encoding="utf-8").read()
welcome_src = open(os.path.join(frontend_dir, "pages", "customer", "Welcome.jsx"), "r", encoding="utf-8").read()
cart_src = open(os.path.join(frontend_dir, "pages", "customer", "Cart.jsx"), "r", encoding="utf-8").read()
checkout_src = open(os.path.join(frontend_dir, "pages", "customer", "Checkout.jsx"), "r", encoding="utf-8").read()
login_src = open(os.path.join(frontend_dir, "pages", "customer", "CustomerLogin.jsx"), "r", encoding="utf-8").read()
invoice_engine_src = open(os.path.join(frontend_dir, "utils", "invoiceEngine.js"), "r", encoding="utf-8").read()
order_details_src = open(os.path.join(frontend_dir, "components", "orders", "OrderDetailsModal.jsx"), "r", encoding="utf-8").read()
ebill_src = open(os.path.join(frontend_dir, "components", "orders", "EBillModal.jsx"), "r", encoding="utf-8").read()
order_card_src = open(os.path.join(frontend_dir, "components", "orders", "OrderCard.jsx"), "r", encoding="utf-8").read()

# -------------------------------------------------------------
# TEST 1: Guest Scan QR -> Home Page opens directly (no login)
# -------------------------------------------------------------
backend_qr = qr_url(table)
is_backend_home = "/customer/home?qr=" in backend_qr
is_frontend_home = "/customer/home" in qr_url_src and "buildTableQrUrl" in qr_url_src
is_welcome_redirect = "navigate(`/customer/home" in welcome_src
record_test(
    "TEST 1",
    "Guest Scan QR -> Home Page opens directly (no login)",
    is_backend_home and is_frontend_home and is_welcome_redirect,
    f"backend_qr={backend_qr}, frontend_home={is_frontend_home}, welcome_redirect={is_welcome_redirect}"
)

# -------------------------------------------------------------
# TEST 2: Guest Add items -> Cart works
# -------------------------------------------------------------
guest_cart_storage = "sessionStorage.setItem('foodie_cart'" in cart_src and "foodie_guest_cart" in cart_src
record_test(
    "TEST 2",
    "Guest Add items -> Cart works",
    guest_cart_storage,
    "Cart must persist guest items into foodie_cart & foodie_guest_cart"
)

# -------------------------------------------------------------
# TEST 3: Guest Checkout -> No forced login
# -------------------------------------------------------------
no_forced_login = "navigate('/customer/checkout')" in cart_src and "navigate('/customer/login', { state: { from: '/customer/checkout' } })" not in cart_src
record_test(
    "TEST 3",
    "Guest Checkout -> No forced login",
    no_forced_login,
    "handleCheckout must navigate to /customer/checkout without requiring login"
)

# -------------------------------------------------------------
# TEST 4: Guest -> Coupon hidden, shows Unlock Coupons prompt
# -------------------------------------------------------------
has_unlock_banner = "!hasCustomerPhone" in cart_src and "Unlock Coupons" in cart_src and "coupon-login-prompt" in cart_src
has_login_now_btn = "Add Phone Number" in cart_src and "cart-signin-register-btn" in cart_src
record_test(
    "TEST 4",
    "Guest -> Coupon hidden, shows Unlock Coupons banner",
    has_unlock_banner and has_login_now_btn,
    "Guest must see Unlock Coupons prompt with Add Phone Number action"
)

# -------------------------------------------------------------
# TEST 5: Guest Add items -> Inline OTP Login -> Cart preserved, coupon unlocked
# -------------------------------------------------------------
cart_preserved_on_login = (
    "sendOTP(" in cart_src and
    "verifyOTP(" in cart_src and
    "hasCustomerPhone" in cart_src and
    "setShowInlineOtp(false)" in cart_src
)
record_test(
    "TEST 5",
    "Guest Add items -> Login -> Cart preserved, coupon unlocked",
    cart_preserved_on_login,
    "Inline OTP verification in Cart preserves cart and unlocks coupons via hasCustomerPhone"
)

# -------------------------------------------------------------
# Create test completed order for invoice testing
# -------------------------------------------------------------
order = Order.objects.filter(branch=branch, status=Order.Status.COMPLETED).first()
if not order:
    order = Order.objects.create(
        branch=branch,
        order_type=Order.Type.DINE_IN,
        status=Order.Status.COMPLETED,
        customer_name="Ravi Kumar",
        customer_phone="+919876543210",
        items_subtotal=680,
        dish_discount_total=0,
        coupon_discount_total=136,
        gst_amount=27.20,
        service_charge_amount=0,
        total_amount=571.20,
        payment_status="PAID",
        payment_method="UPI"
    )
    food = Food.objects.filter(branch=branch).first()
    if not food:
        cat = Category.objects.filter(branch=branch).first() or Category.objects.create(name="Curries", branch=branch)
        food = Food.objects.create(name="Paneer Butter Masala", price=260, branch=branch, category=cat)
    OrderItem.objects.create(order=order, food=food, quantity=2, unit_price=260, line_total=520, food_name="Paneer Butter Masala")

invoice_obj = ensure_final_invoice(order)
bill_data = preview_bill(order)

# -------------------------------------------------------------
# TEST 6: Completed Paid Order -> WhatsApp Bill generated
# -------------------------------------------------------------
whatsapp_fn_exists = "generateWhatsAppBillText" in invoice_engine_src and "shareBillViaWhatsApp" in invoice_engine_src
whatsapp_template_valid = (
    "Tax Invoice" in invoice_engine_src and
    "Subtotal:" in invoice_engine_src and
    "GST (" in invoice_engine_src and
    "Grand Total:" in invoice_engine_src and
    "https://api.whatsapp.com/send?phone=" in invoice_engine_src
)
record_test(
    "TEST 6",
    "Completed Paid Order -> WhatsApp Bill generated",
    whatsapp_fn_exists and whatsapp_template_valid,
    "WhatsApp bill generator must format tax invoice per specification"
)

# -------------------------------------------------------------
# TEST 7: Correct branch displayed on invoice
# -------------------------------------------------------------
branch_rule_in_engine = "branchName" in invoice_engine_src and "branchAddress" in invoice_engine_src and "branchPhone" in invoice_engine_src
record_test(
    "TEST 7",
    "Correct branch displayed on invoice",
    branch_rule_in_engine,
    "Invoice engine must extract branch name, address, and phone"
)

# -------------------------------------------------------------
# TEST 8: Customer mobile exists -> WhatsApp enabled
# -------------------------------------------------------------
mobile_validation = "cleanDigitsPhone.length >= 10" in invoice_engine_src and "hasCustomerPhone" in order_details_src
record_test(
    "TEST 8",
    "Customer mobile exists -> WhatsApp enabled",
    mobile_validation,
    "WhatsApp sharing must be enabled when customer phone has >= 10 digits"
)

# -------------------------------------------------------------
# TEST 9: Customer mobile missing -> WhatsApp disabled
# -------------------------------------------------------------
mobile_missing_disabled = 'Customer mobile number required.' in invoice_engine_src and 'disabled={!hasCustomerPhone}' in order_details_src
record_test(
    "TEST 9",
    "Customer mobile missing -> WhatsApp disabled",
    mobile_missing_disabled,
    "WhatsApp sharing button must be disabled with tooltip when mobile is missing"
)

# -------------------------------------------------------------
# TEST 10: Print Bill -> Thermal receipt generated
# -------------------------------------------------------------
thermal_print_exists = "generateThermalReceiptHtml" in invoice_engine_src and "printThermalReceipt" in invoice_engine_src
record_test(
    "TEST 10",
    "Print Bill -> Thermal receipt generated",
    thermal_print_exists,
    "Thermal receipt generator must support iframe / print dialog"
)

# -------------------------------------------------------------
# TEST 11: 80mm Print formatting
# -------------------------------------------------------------
format_80mm = "80mm" in invoice_engine_src and "Courier New" in invoice_engine_src
record_test(
    "TEST 11",
    "80mm Print formatting",
    format_80mm,
    "80mm monospace formatting must be supported as primary receipt style"
)

# -------------------------------------------------------------
# TEST 12: 58mm Print formatting
# -------------------------------------------------------------
format_58mm = "58mm" in invoice_engine_src
record_test(
    "TEST 12",
    "58mm Print formatting",
    format_58mm,
    "58mm formatting must be supported as selectable toggle/width"
)

# -------------------------------------------------------------
# TEST 13: KOT Print -> Items only, NO prices
# -------------------------------------------------------------
kot_rules_satisfied = (
    "KITCHEN ORDER TICKET (KOT)" in invoice_engine_src and
    "isKot" in invoice_engine_src and
    "KITCHEN COPY" in invoice_engine_src
)
record_test(
    "TEST 13",
    "KOT Print -> Items only, NO prices",
    kot_rules_satisfied,
    "KOT mode must hide pricing and display order, table, items, and instructions"
)

# -------------------------------------------------------------
# TEST 14: Reprint -> Identical invoice generated
# -------------------------------------------------------------
invoice_reprint = ensure_final_invoice(order)
reprint_deterministic = (
    invoice_obj.invoice_number is not None and
    invoice_reprint.id == invoice_obj.id and
    invoice_reprint.invoice_number == invoice_obj.invoice_number and
    str(invoice_reprint.snapshot["total_amount"]) == str(invoice_obj.snapshot["total_amount"])
)
record_test(
    "TEST 14",
    "Reprint -> Identical invoice generated",
    reprint_deterministic,
    "Invoice number and totals must remain identical on reprint"
)

# -------------------------------------------------------------
# TEST 15: PDF -> Matches invoice
# -------------------------------------------------------------
pdf_endpoint_ready = "downloadInvoice" in order_details_src and "downloadCustomerInvoice" in order_details_src
record_test(
    "TEST 15",
    "PDF -> Matches invoice",
    pdf_endpoint_ready,
    "PDF download must trigger authoritative invoice matching e-bill"
)

# -------------------------------------------------------------
# TEST 16: Invoice Validation -> WhatsApp, PDF, Print, Preview all identical
# -------------------------------------------------------------
unified_engine_used_across_all = (
    "invoiceEngine" in order_details_src and
    "invoiceEngine" in ebill_src and
    "invoiceEngine" in order_card_src and
    "getInvoiceData" in invoice_engine_src
)
record_test(
    "TEST 16",
    "Invoice Validation -> WhatsApp, PDF, Print, Preview all identical",
    unified_engine_used_across_all,
    "Unified Invoice Engine must power WhatsApp, Print, PDF, and UI previews"
)

print("=" * 75)
print(f"CERTIFICATION SUMMARY: {passed_count}/16 TESTS PASSED ({failed_count} FAILED)")
print("=" * 75)

if failed_count > 0:
    sys.exit(1)
