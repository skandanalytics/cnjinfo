from pathlib import Path
from django.test import SimpleTestCase


ROOT = Path(__file__).resolve().parents[2]
FRONTEND_SRC = ROOT / "frontend" / "src"


class Phase4UxAndParityTests(SimpleTestCase):
    """Verify Phase 4 Tables UX, QR Matrix, Food Icons, Quantity Controls, Popups, Dashboard & Responsive Parity."""

    def _read(self, rel_path: str) -> str:
        return (FRONTEND_SRC / rel_path).read_text(encoding="utf-8")

    def test_01_04_05_legacy_tables_ux_available_and_occupied(self):
        card = self._read("components/tables/TableCard.jsx")
        # Available: Seat Count, Large Table Number, QR Icon, Status Dot (no "Available" text badge)
        self.assertIn("{capacity} Seats", card)
        self.assertIn("{displayTableNum}", card)
        self.assertIn('data-testid="table-qr-btn"', card)
        # Occupied: Order ID ONLY, no customer data
        self.assertIn("`Order #${formattedOrderNo}`", card)
        self.assertIn("{isOccupied && displayOrderId && (", card)
        self.assertNotIn("customer_name", card)
        self.assertNotIn("customer_phone", card)
        # Bug 3 & Action Row Fix: equal height, spacing between actions & divider
        self.assertIn("minHeight: '176px'", card)
        self.assertIn("paddingTop: '10px', paddingBottom: '4px'", card)

    def test_02_03_qr_visibility_matrix_roles(self):
        tables = self._read("pages/admin/Tables.jsx")
        card = self._read("components/tables/TableCard.jsx")
        self.assertIn("['SUPER_ADMIN', 'ADMIN', 'OWNER', 'MANAGER'].includes(user?.backendRole?.toUpperCase())", tables)
        self.assertIn("['CASHIER', 'CHEF', 'STAFF', 'WAITER', 'EMPLOYEE'].includes(user?.backendRole?.toUpperCase())", tables)
        self.assertIn("canManage && !isOccupied && onViewQR", card)

    def test_06_take_order_page_header_text_only(self):
        pos = self._read("pages/admin/Pos.jsx")
        self.assertIn('<h4 className="fw-bold text-dark mb-0" style={{ fontSize: \'24px\', letterSpacing: \'-0.3px\' }}>', pos)
        self.assertNotIn('<TakeOrderIcon size={24} className="text-danger flex-shrink-0" />', pos)

    def test_07_circular_food_icons_everywhere(self):
        css = self._read("styles/global.css")
        self.assertIn(".non-veg-badge::after", css)
        self.assertIn("border-radius: 50% !important;", css)
        self.assertIn(".veg-badge::after", css)
        self.assertIn("border-radius: 50%;", css)

    def test_08_quantity_controls_standardized(self):
        pos = self._read("pages/admin/Pos.jsx")
        food_card = self._read("components/customer/FoodCard.jsx")
        self.assertIn("handleDecrementDish(dish)", pos)
        self.assertIn("handleIncrementDish(dish)", pos)
        self.assertIn("QuantityControl", food_card)

    def test_09_payment_popup_cleanup_and_scroll_lock(self):
        modal = self._read("components/common/PaymentModal.jsx")
        self.assertIn("document.body.style.overflow = 'hidden';", modal)
        self.assertIn("Pay Bill", modal)
        # No footer Close button
        footer_part = modal[modal.index("{/* Footer Actions */}"):]
        self.assertNotIn(">Close<", footer_part)

    def test_10_customizations_configured_only(self):
        pos = self._read("pages/admin/Pos.jsx")
        self.assertIn("dish.customizations.filter(c => c && c.is_active !== false && c.isActive !== false)", pos)
        self.assertNotIn("Extra Cheese", pos)

    def test_11_order_success_popup_no_kitchen_status(self):
        pos = self._read("pages/admin/Pos.jsx")
        start = pos.index("/* Order Placed Success Modal */")
        end = pos.index("/* Tracked Order Details Modal */")
        popup = pos[start:end]
        self.assertNotIn("dispatched to kitchen", popup)
        self.assertIn("Continue Ordering", popup)
        self.assertIn("Close", popup)

    def test_12_top_selling_items_always_display_branch(self):
        top = self._read("components/dashboard/TopDishes.jsx")
        svc = self._read("services/analyticsService.js")
        self.assertIn("Branch: {resolvedBranch}", top)
        self.assertIn("branchName", svc)

    def test_13_14_15_responsive_build_and_dashboard_graph_stabilized(self):
        chart = self._read("components/dashboard/RevenueChart.jsx")
        self.assertIn("Y-Axis Scale Labels", chart)
        self.assertIn("text-truncate", chart)
        dist_dir = ROOT / "frontend" / "dist" / "assets"
        self.assertTrue(dist_dir.exists())
        self.assertTrue(len(list(dist_dir.glob("index-*.css"))) >= 1)
