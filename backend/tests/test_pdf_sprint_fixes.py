from datetime import timedelta
from decimal import Decimal
from pathlib import Path
from django.test import SimpleTestCase, TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.branches.models import DiningTable
from apps.inventory.models import InventoryItem
from apps.menu.models import Category, Food
from apps.orders.lifecycle import create_assisted
from apps.orders.models import Order
from tests.helpers import make_branch, make_staff


ROOT = Path(__file__).resolve().parents[2]
FRONTEND_SRC = ROOT / "frontend" / "src"


class PdfSprintUiAndGuestCleanupTests(SimpleTestCase):
    """Verify all 16 PDF UI/UX fixes, Add+Customize, and Guest Session Cleanup."""

    def _read(self, rel: str) -> str:
        return (FRONTEND_SRC / rel).read_text(encoding="utf-8")

    def test_02_add_and_customize_buttons_present(self):
        pos = self._read("pages/admin/Pos.jsx")
        food_card = self._read("components/customer/FoodCard.jsx")
        self.assertNotIn("// If dish has customizations, open modal directly for choice", pos)
        self.assertIn("Customize", pos)
        self.assertIn("Customize", food_card)

    def test_06_guest_session_cleanup_keys_present(self):
        auth = self._read("context/AuthContext.jsx")
        for key in (
            "foodie_guest_session",
            "foodie_cart",
            "foodie_selected_table",
            "foodie_order_tracking",
            "foodie_coupon",
            "foodie_checkout",
            "foodie_public_branch",
        ):
            self.assertIn(key, auth)

    def test_07_to_22_pdf_ui_fixes_verified(self):
        menu = self._read("pages/admin/MenuEditor.jsx")
        self.assertIn("gap-2.5 px-2 py-1", menu)

        details = self._read("components/orders/OrderDetailsModal.jsx")
        self.assertIn("mt-4 mb-3 pt-3.5 border-top", details)
        self.assertIn('<span className="d-lg-none">Bill</span>', details)

        home = self._read("pages/customer/Home.jsx")
        self.assertNotIn("<span>Order Again</span>", home)
        self.assertIn("<span>Track Order</span>", home)
        self.assertIn("<span>View Bill</span>", home)

        pos = self._read("pages/admin/Pos.jsx")
        self.assertIn("Saved order available", pos)

        history = self._read("pages/customer/OrderHistory.jsx")
        modal_part = history[history.index("selectedOrder &&"):]
        self.assertNotIn("View Invoice", modal_part)
        self.assertNotIn("Track Order", modal_part)

        qr_modal = self._read("components/tables/QRDisplayModal.jsx")
        self.assertIn('size="sm"', qr_modal)

        chart = self._read("components/dashboard/RevenueChart.jsx")
        self.assertIn("Responsive Bar Graph", chart)
        self.assertIn("<rect", chart)

        orders = self._read("pages/admin/Orders.jsx")
        self.assertIn("const tabs = ['All', 'Pending', 'Preparing', 'Ready', 'Serving', 'Completed'];", orders)

        sidebar = self._read("components/layout/Sidebar.jsx")
        self.assertIn("gap: '16px'", sidebar)

        emp_dash = self._read("pages/employee/EmployeeDashboard.jsx")
        self.assertIn('title="Select From Date"', emp_dash)
        self.assertIn('title="Select To Date"', emp_dash)

        tracking = self._read("pages/customer/OrderTracking.jsx")
        self.assertNotIn("<span>Proceed to Pay</span>", tracking)

        order_card = self._read("components/orders/OrderCard.jsx")
        self.assertNotIn("width: '6px', height: '6px', borderRadius: '50%'", order_card)

        add_dish = self._read("components/menu/AddDishModal.jsx")
        edit_dish = self._read("components/menu/EditDishModal.jsx")
        self.assertIn("col-12 col-sm-6", add_dish)
        self.assertIn("col-12 col-sm-6", edit_dish)

        kitchen = self._read("pages/admin/Kitchen.jsx")
        self.assertIn("gap-3 mb-3 overflow-x-auto", kitchen)

        # Phase 5 UX & Operational Polish checks
        dashboard = self._read("pages/admin/Dashboard.jsx")
        self.assertIn('title="Orders Preparing"', dashboard)
        self.assertNotIn('title="Orders In Progress"', dashboard)

        header = self._read("components/layout/Header.jsx")
        self.assertNotIn("Sign In / Register", header)

        self.assertNotIn("expandedCategories", menu)

        order_num_util = self._read("utils/orderNumber.js")
        self.assertIn("stripFdPrefix", order_num_util)


class PdfSprintBackendTests(TestCase):
    """Verify QR exact mapping and Daily Display Order Number strategy."""

    def setUp(self):
        self.client = APIClient()
        self.branch = make_branch("PDF_BR")
        self.t01 = DiningTable.objects.create(branch=self.branch, table_number="T01", capacity=4, is_active=True)
        self.t02 = DiningTable.objects.create(branch=self.branch, table_number="T02", capacity=4, is_active=True)
        self.t03 = DiningTable.objects.create(branch=self.branch, table_number="T03", capacity=4, is_active=True)
        self.cat = Category.objects.create(branch=self.branch, name="Mains", is_active=True)
        self.food = Food.objects.create(branch=self.branch, category=self.cat, name="Pizza", price=Decimal("200.00"), diet_type="VEG", is_active=True)
        InventoryItem.objects.update_or_create(food=self.food, defaults={"branch": self.branch, "quantity": 100})
        self.admin = make_staff("+919999955555", "ADMIN", self.branch, code="EPDF", is_superuser=True).user

    def test_01_qr_maps_exact_table_t01_t02_t03(self):
        for tbl in (self.t01, self.t02, self.t03):
            res = self.client.get(f"/api/public/qr/{tbl.qr_code}/")
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["table"]["id"], tbl.id)
            self.assertEqual(res.json()["table"]["table_number"], tbl.table_number)
            self.assertEqual(res.json()["branch"]["id"], self.branch.id)

    def test_05_daily_display_order_number_restarts_daily_while_pk_continues(self):
        # Yesterday's order
        o_yest, _ = create_assisted(
            self.admin, self.t01.id, [{"food": self.food.id, "quantity": 1}], "pdf-yest-1", branch_id=self.branch.id
        )
        yesterday = timezone.now() - timedelta(days=1)
        Order.objects.filter(pk=o_yest.pk).update(created_at=yesterday, display_order_number="99")

        # Today's first order must restart display_order_number at "1" while PK > o_yest.pk
        o_today_1, _ = create_assisted(
            self.admin, self.t02.id, [{"food": self.food.id, "quantity": 1}], "pdf-today-1", branch_id=self.branch.id
        )
        o_today_2, _ = create_assisted(
            self.admin, self.t03.id, [{"food": self.food.id, "quantity": 1}], "pdf-today-2", branch_id=self.branch.id
        )
        self.assertGreater(o_today_1.id, o_yest.id)
        self.assertEqual(o_today_1.display_order_number, "1")
        self.assertEqual(o_today_2.display_order_number, "2")
