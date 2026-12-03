import os
from pathlib import Path
from unittest.mock import patch

from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient

from apps.accounts.otp import OTPError, send_otp, verify_otp
from apps.branches.models import Branch
from tests.helpers import make_branch, make_staff


ROOT = Path(__file__).resolve().parents[2]
FRONTEND_SRC = ROOT / "frontend" / "src"
FRONTEND_ADMIN = FRONTEND_SRC / "pages" / "admin"
FRONTEND_CUSTOMER = FRONTEND_SRC / "pages" / "customer"


class Phase3StaticParityTests(SimpleTestCase):
    """Tests 1-6, 9-11, 15-17, 20-21: Menu/POS parity, popup, notifications, checkout, responsive & network guards."""

    def _read(self, path: Path) -> str:
        return path.read_text(encoding="utf-8")

    def test_01_expanded_menu_matches_single_branch_menu(self):
        menu = self._read(FRONTEND_ADMIN / "MenuEditor.jsx")
        for token in (
            "allMenuBranches",
            "branchSearch[b.id]",
            "branchFoodTypes[b.id]",
            "branchStatusFilter[b.id]",
            "setViewMode('grid')",
            "setViewMode('list')",
            "branchCategories.map",
            "DishCard",
            "renderMenuDishRow",
        ):
            self.assertIn(token, menu)

    def test_02_expanded_take_order_matches_single_branch_take_order(self):
        pos = self._read(FRONTEND_ADMIN / "Pos.jsx")
        for token in (
            "branchAccordionData.map",
            "branchSearch[group.branchId]",
            "branchStatusFilter[group.branchId]",
            "branchFoodTypeFilter[group.branchId]",
            "setPosViewMode('grid')",
            "setPosViewMode('table')",
            "hasVeganInScope",
            "targetBranchId = cartBranch || (isAllBranchesMode ? expandedBranchId",
        ):
            self.assertIn(token, pos)

    def test_03_grid_list_toggle_visible_everywhere(self):
        menu = self._read(FRONTEND_ADMIN / "MenuEditor.jsx")
        pos = self._read(FRONTEND_ADMIN / "Pos.jsx")
        self.assertGreaterEqual(menu.count("setViewMode('grid')"), 2)
        self.assertGreaterEqual(menu.count("setViewMode('list')"), 2)
        self.assertGreaterEqual(pos.count("setPosViewMode('grid')"), 2)
        self.assertGreaterEqual(pos.count("setPosViewMode('table')"), 2)

    def test_04_take_order_success_popup_has_no_ebill_actions(self):
        pos = self._read(FRONTEND_ADMIN / "Pos.jsx")
        start = pos.index("/* Order Placed Success Modal */")
        end = pos.index("/* Tracked Order Details Modal */")
        popup_block = pos[start:end]
        self.assertNotIn("View / Print E-Bill", popup_block)
        self.assertNotIn("fetchBillPreview", popup_block)
        self.assertIn("Continue Ordering", popup_block)
        self.assertIn("Close", popup_block)

    def test_05_notification_filtering_excludes_historical_completed_cancelled(self):
        notif = self._read(FRONTEND_SRC / "services" / "notificationService.js")
        self.assertIn("['COMPLETED', 'CANCELLED', 'SERVED', 'READY'].includes(rawStatus)", notif)
        self.assertIn("notification.isHistorical ||", notif)
        self.assertIn("MAX_NOTIFICATION_AGE_MS", notif)

    def test_06_notification_auto_dismiss_5_seconds(self):
        layout = self._read(FRONTEND_SRC / "components" / "layout" / "AdminLayout.jsx")
        self.assertIn("if (!toastOrder) return;", layout)
        self.assertIn("setToastOrder(null);", layout)
        self.assertIn("5000", layout)

    def test_09_checkout_continue_ordering_returns_to_menu_preserving_session(self):
        checkout = self._read(FRONTEND_CUSTOMER / "Checkout.jsx")
        self.assertIn('data-testid="continue-ordering-btn"', checkout)
        self.assertIn("Continue Ordering", checkout)
        self.assertIn("navigate('/customer/home')", checkout)

    def test_10_and_11_order_type_switching_rules(self):
        checkout = self._read(FRONTEND_CUSTOMER / "Checkout.jsx")
        # Dine-In -> Takeaway clears table selection and recalculates context
        self.assertIn("setSelectedTableId(null);", checkout)
        self.assertIn("applyOrderContext(TAKEAWAY)", checkout)
        # Takeaway -> Dine-In requires table selection and preserves cart
        self.assertIn("applyOrderContext(DINE_IN)", checkout)
        self.assertIn("orderType === TAKEAWAY || cartView?.table || hasScannedTable() || getSelectedTableId()", checkout)

    def test_15_create_branch_auto_refreshes_branch_list(self):
        branches_jsx = self._read(FRONTEND_ADMIN / "Branches.jsx")
        self.assertIn("await refreshBranches();", branches_jsx)
        self.assertIn("foodie_branches_updated", branches_jsx)

    def test_16_and_17_local_cloud_responsive_viewport_and_build_parity(self):
        index_html = self._read(ROOT / "frontend" / "index.html")
        self.assertIn('name="viewport"', index_html)
        self.assertIn("width=device-width, initial-scale=1.0", index_html)
        dist_dir = ROOT / "frontend" / "dist" / "assets"
        self.assertTrue(dist_dir.exists(), "Production dist/assets must exist")
        css_files = list(dist_dir.glob("index-*.css"))
        self.assertTrue(len(css_files) >= 1, "Single deterministic CSS bundle expected")


class Phase3BackendValidationTests(TestCase):
    """Tests 7-8, 12-14: Local/Production OTP & Branch email/phone/name validation."""

    def setUp(self):
        self.client = APIClient()
        self.branch = make_branch("HQ Main")
        self.staff_emp = make_staff("+919999988888", "ADMIN", self.branch, code="EP3", is_superuser=True)
        self.admin = self.staff_emp.user
        self.client.force_authenticate(user=self.admin)

    @override_settings(DEBUG=True, FOODIE_MODE="local", LOCAL_DEFAULT_OTP="0000", OTP_PROVIDER="console")
    def test_07_local_default_otp_works_locally(self):
        with patch.dict(os.environ, {"ENVIRONMENT": "local"}):
            send_otp("+919876543210")
            self.assertTrue(verify_otp("+919876543210", "0000"))

    @override_settings(DEBUG=False, FOODIE_MODE="cloud", LOCAL_DEFAULT_OTP="0000", OTP_PROVIDER="console")
    def test_08_production_otp_rejects_default_otp(self):
        with patch.dict(os.environ, {"ENVIRONMENT": "production"}):
            with self.assertRaises(OTPError):
                verify_otp("+919876543211", "0000")

    def test_12_duplicate_branch_email_blocked_on_create_and_update(self):
        b1 = Branch.objects.create(name="Branch Alpha", code="BA1", email="alpha@foodie.test", contact_number="+919876500001")
        b2 = Branch.objects.create(name="Branch Beta", code="BB1", email="beta@foodie.test", contact_number="+919876500002")

        # Duplicate on create
        res_create = self.client.post(
            "/api/branches/",
            {
                "name": "Branch Gamma",
                "email": "ALPHA@foodie.test",
                "contact_number": "9876500003",
                "address": "123 Main St",
                "opening_hours": "09:00 AM - 10:00 PM",
            },
            format="json",
        )
        self.assertEqual(res_create.status_code, 400)
        self.assertIn("email", res_create.data)

        # Duplicate on update
        res_update = self.client.patch(
            f"/api/branches/{b2.id}/",
            {"email": "alpha@foodie.test"},
            format="json",
        )
        self.assertEqual(res_update.status_code, 400)
        self.assertIn("email", res_update.data)

        # Updating same branch with its own email is allowed
        res_self = self.client.patch(
            f"/api/branches/{b1.id}/",
            {"email": "alpha@foodie.test"},
            format="json",
        )
        self.assertEqual(res_self.status_code, 200)

    def test_13_duplicate_branch_phone_blocked_on_create_and_update(self):
        Branch.objects.create(name="Phone One", code="P01", email="p1@foodie.test", contact_number="+919876511111")
        b2 = Branch.objects.create(name="Phone Two", code="P02", email="p2@foodie.test", contact_number="+919876522222")

        res_create = self.client.post(
            "/api/branches/",
            {
                "name": "Phone Three",
                "email": "p3@foodie.test",
                "contact_number": "9876511111",
                "address": "123 Main St",
                "opening_hours": "09:00 AM - 10:00 PM",
            },
            format="json",
        )
        self.assertEqual(res_create.status_code, 400)
        self.assertIn("contact_number", res_create.data)

        res_update = self.client.patch(
            f"/api/branches/{b2.id}/",
            {"contact_number": "9876511111"},
            format="json",
        )
        self.assertEqual(res_update.status_code, 400)
        self.assertIn("contact_number", res_update.data)

    def test_14_branch_name_with_numbers_allowed(self):
        for valid_name, phone in (
            ("Branch 1", "9876533331"),
            ("HQ 2", "9876533332"),
            ("Store 101", "9876533333"),
            ("Branch A3", "9876533334"),
        ):
            res = self.client.post(
                "/api/branches/",
                {
                    "name": valid_name,
                    "contact_number": phone,
                    "address": f"123 Main St {phone[-2:]}",
                    "opening_hours": "09:00 AM - 10:00 PM",
                },
                format="json",
            )
            self.assertEqual(res.status_code, 201, f"Expected 201 for {valid_name}, got {res.data}")

    def test_15_duplicate_branch_address_blocked(self):
        res1 = self.client.post(
            "/api/branches/",
            {
                "name": "Addr Branch 1",
                "contact_number": "9876533341",
                "address": "456 Park Avenue",
                "opening_hours": "09:00 AM - 10:00 PM",
            },
            format="json",
        )
        self.assertEqual(res1.status_code, 201)
        res2 = self.client.post(
            "/api/branches/",
            {
                "name": "Addr Branch 2",
                "contact_number": "9876533342",
                "address": "456 park avenue",
                "opening_hours": "09:00 AM - 10:00 PM",
            },
            format="json",
        )
        self.assertEqual(res2.status_code, 400)
        self.assertIn("address", res2.data)
        self.assertIn("Address already exists.", str(res2.data["address"]))
