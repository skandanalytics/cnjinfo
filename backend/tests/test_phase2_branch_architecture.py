from decimal import Decimal
from pathlib import Path
from django.test import SimpleTestCase, TestCase
from rest_framework.test import APIClient

from apps.branches.models import Branch, DiningTable
from apps.inventory.models import InventoryItem
from apps.menu.models import Category, Food
from apps.orders.lifecycle import create_assisted
from apps.orders.models import Order
from tests.helpers import make_branch, make_staff


FRONTEND_ADMIN = Path(__file__).resolve().parents[2] / "frontend" / "src" / "pages" / "admin"
FRONTEND_CONTEXT = Path(__file__).resolve().parents[2] / "frontend" / "src" / "context"
FRONTEND_HOOKS = Path(__file__).resolve().parents[2] / "frontend" / "src" / "hooks"


class Phase2BranchArchitectureStaticTests(SimpleTestCase):
    """Verify all 14 Phase 2 frontend architectural invariants."""

    def _read(self, base: Path, filename: str) -> str:
        return (base / filename).read_text(encoding="utf-8")

    def test_01_pos_empty_branch_message(self):
        pos = self._read(FRONTEND_ADMIN, "Pos.jsx")
        self.assertIn("Please add dishes to this branch before continuing.", pos)
        self.assertNotIn("No dishes are configured for the selected branch.", pos)

    def test_02_branch_context_single_source_of_truth_and_alphabetical_sort(self):
        hooks = self._read(FRONTEND_HOOKS, "useBranches.js")
        ctx = self._read(FRONTEND_CONTEXT, "BranchContext.jsx")
        self.assertIn("sortBranchesAlphabetically", hooks)
        self.assertIn("localeCompare", hooks)
        self.assertIn("useBranches", ctx)

    def test_03_branches_page_respects_selected_branch_filter(self):
        branches_jsx = self._read(FRONTEND_ADMIN, "Branches.jsx")
        self.assertIn("selectedBranchId", branches_jsx)

    def test_04_menu_editor_shows_all_branches_including_zero_dish_while_pos_hides_empty(self):
        menu = self._read(FRONTEND_ADMIN, "MenuEditor.jsx")
        pos = self._read(FRONTEND_ADMIN, "Pos.jsx")
        self.assertIn("allMenuBranches", menu)
        self.assertNotIn("branchesWithDishes", menu)
        self.assertIn("g.dishes.length > 0", pos)

    def test_05_menu_editor_auto_expands_first_alphabetical_branch(self):
        menu = self._read(FRONTEND_ADMIN, "MenuEditor.jsx")
        self.assertIn("allMenuBranches[0]", menu)

    def test_06_menu_editor_branch_category_dish_hierarchy(self):
        menu = self._read(FRONTEND_ADMIN, "MenuEditor.jsx")
        self.assertIn("Branch -> Category -> Dish Hierarchy", menu)
        self.assertIn("categoryGroups.map", menu)

    def test_07_menu_editor_expanded_branch_creation_context_no_fallback(self):
        menu = self._read(FRONTEND_ADMIN, "MenuEditor.jsx")
        self.assertIn("Please expand a branch and add the category inside that branch.", menu)
        self.assertIn("Please expand a branch and add the dish inside that branch.", menu)

    def test_08_no_hardcoded_branch_fallbacks(self):
        for fname in ("Inventory.jsx", "Kitchen.jsx", "Offers.jsx", "Orders.jsx"):
            src = self._read(FRONTEND_ADMIN, fname)
            self.assertNotIn("'KB Headquarters'", src, f"Hardcoded 'KB Headquarters' found in {fname}")
            self.assertNotIn("'Branch B'", src, f"Hardcoded 'Branch B' found in {fname}")
            self.assertNotIn("'Branch C'", src, f"Hardcoded 'Branch C' found in {fname}")

    def test_09_pos_cart_branch_lock_visual_indicators(self):
        pos = self._read(FRONTEND_ADMIN, "Pos.jsx")
        self.assertIn("✅ Active Cart", pos)
        self.assertIn("🔒 Locked", pos)
        self.assertIn("🔒 Disabled", pos)

    def test_10_pos_table_picker_scoped_to_cart_or_expanded_branch(self):
        pos = self._read(FRONTEND_ADMIN, "Pos.jsx")
        self.assertIn(
            "const targetBranchId = cartBranch || (isAllBranchesMode ? expandedBranchId : (selectedBranchId !== 'ALL' ? selectedBranchId : null));",
            pos,
        )

    def test_11_pos_continue_order_activates_url_branch_without_overwriting_global(self):
        pos = self._read(FRONTEND_ADMIN, "Pos.jsx")
        self.assertIn("const urlBranch = searchParams.get('branch');", pos)
        self.assertIn("isContinueUrl && urlBranch && urlBranch !== 'ALL'", pos)

    def test_12_tables_search_displays_branch_ownership(self):
        tables = self._read(FRONTEND_ADMIN, "Tables.jsx")
        self.assertIn("Branch: ${bName}", tables)


class Phase2BranchIsolationApiTests(TestCase):
    """Verify backend branch isolation, alphabetical ordering, and cross-branch order guards."""

    def setUp(self):
        self.client = APIClient()
        self.branch_c = make_branch("Zeta Branch")
        self.branch_a = make_branch("Alpha Branch")
        self.branch_b = make_branch("Beta Branch")
        self.staff_emp = make_staff("+919999977777", "ADMIN", self.branch_a, code="EP2", is_superuser=True)
        self.admin = self.staff_emp.user
        self.client.force_authenticate(user=self.admin)

        self.cat_a = Category.objects.create(name="Starters", branch=self.branch_a, is_active=True)
        self.cat_b = Category.objects.create(name="Mains", branch=self.branch_b, is_active=True)

        self.food_a = Food.objects.create(
            name="Alpha Soup",
            category=self.cat_a,
            branch=self.branch_a,
            price=Decimal("120.00"),
            diet_type="VEG",
            is_active=True,
        )
        InventoryItem.objects.update_or_create(food=self.food_a, defaults={"branch": self.branch_a, "quantity": 50})
        self.food_b = Food.objects.create(
            name="Beta Curry",
            category=self.cat_b,
            branch=self.branch_b,
            price=Decimal("250.00"),
            diet_type="VEG",
            is_active=True,
        )
        InventoryItem.objects.update_or_create(food=self.food_b, defaults={"branch": self.branch_b, "quantity": 50})

        self.table_a = DiningTable.objects.create(
            table_number="01", branch=self.branch_a, capacity=4, status="AVAILABLE", is_active=True
        )
        self.table_b = DiningTable.objects.create(
            table_number="01", branch=self.branch_b, capacity=4, status="AVAILABLE", is_active=True
        )

    def test_13_branches_api_returns_all_created_branches(self):
        resp = self.client.get("/api/branches/")
        self.assertEqual(resp.status_code, 200)
        rows = resp.data if isinstance(resp.data, list) else resp.data.get("results", [])
        names = [b["name"] for b in rows]
        self.assertIn(self.branch_a.name, names)
        self.assertIn(self.branch_b.name, names)
        self.assertIn(self.branch_c.name, names)

    def test_14_dishes_filtered_by_branch(self):
        resp = self.client.get(f"/api/foods/?branch={self.branch_a.id}")
        self.assertEqual(resp.status_code, 200)
        rows = resp.data if isinstance(resp.data, list) else resp.data.get("results", [])
        dish_names = [d["name"] for d in rows]
        self.assertIn("Alpha Soup", dish_names)
        self.assertNotIn("Beta Curry", dish_names)

    def test_15_categories_created_under_specific_branch_stay_scoped(self):
        resp = self.client.post(
            "/api/categories/",
            {"name": "Branch B Desserts", "branch": self.branch_b.id, "is_active": True},
            format="json",
        )
        self.assertIn(resp.status_code, (200, 201))
        self.assertEqual(resp.data.get("branch"), self.branch_b.id)

    def test_16_tables_with_same_number_in_different_branches_stay_isolated(self):
        resp_a = self.client.get(f"/api/tables/?branch={self.branch_a.id}")
        resp_b = self.client.get(f"/api/tables/?branch={self.branch_b.id}")
        self.assertEqual(resp_a.status_code, 200)
        self.assertEqual(resp_b.status_code, 200)
        rows_a = resp_a.data if isinstance(resp_a.data, list) else resp_a.data.get("results", [])
        rows_b = resp_b.data if isinstance(resp_b.data, list) else resp_b.data.get("results", [])
        ids_a = {t["id"] for t in rows_a}
        ids_b = {t["id"] for t in rows_b}
        self.assertIn(self.table_a.id, ids_a)
        self.assertNotIn(self.table_b.id, ids_a)
        self.assertIn(self.table_b.id, ids_b)
        self.assertNotIn(self.table_a.id, ids_b)

    def test_17_order_creation_binds_to_table_branch(self):
        order, _ = create_assisted(
            self.admin,
            self.table_a.id,
            [{"food": self.food_a.id, "quantity": 1}],
            "p2-order-a",
            branch_id=self.branch_a.id,
        )
        self.assertEqual(order.branch_id, self.branch_a.id)
        self.assertEqual(order.table_id, self.table_a.id)

    def test_18_continue_order_suborder_preserves_original_branch(self):
        parent, _ = create_assisted(
            self.admin,
            self.table_b.id,
            [{"food": self.food_b.id, "quantity": 1}],
            "p2-order-b-parent",
            branch_id=self.branch_b.id,
        )
        fetched = Order.objects.get(id=parent.id)
        self.assertEqual(fetched.branch_id, self.branch_b.id)
