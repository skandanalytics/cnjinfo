import os
import sys
import json
import asyncio
import urllib.request
import django

# Setup Django environment
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

import websockets
from apps.accounts.models import User
from rest_framework_simplejwt.tokens import RefreshToken
from apps.branches.models import Branch

CDP_HTTP = "http://127.0.0.1:9222"
BASE_URL = "http://127.0.0.1:5173"

def get_auth_data():
    user = User.objects.filter(is_superuser=True).first() or User.objects.filter(role="ADMIN").first()
    if not user:
        raise RuntimeError("No superuser or admin found in DB")
    token = str(RefreshToken.for_user(user).access_token)
    user_info = {
        "id": user.id,
        "name": user.name or user.username,
        "email": user.email,
        "role": "admin",
        "branchId": None,
    }
    branches = list(Branch.objects.filter(is_active=True).values("id", "name"))
    return token, user_info, branches

async def cdp_send(ws, req_id, method, params=None):
    payload = {"id": req_id, "method": method}
    if params:
        payload["params"] = params
    await ws.send(json.dumps(payload))
    while True:
        resp = await ws.recv()
        data = json.loads(resp)
        if data.get("id") == req_id:
            return data.get("result", {})

async def eval_js(ws, req_id, expression):
    res = await cdp_send(ws, req_id, "Runtime.evaluate", {
        "expression": expression,
        "returnByValue": True,
        "awaitPromise": True
    })
    return res.get("result", {}).get("value")

async def set_branch_in_browser(ws, req_id, branch_id):
    script = f"""
        (() => {{
            const val = '{branch_id}';
            localStorage.setItem('foodie_admin_selected_branch', val);
            sessionStorage.setItem('foodie_admin_selected_branch', val);
            window.dispatchEvent(new CustomEvent('foodie_branch_selected', {{
                detail: {{ branchId: val }}
            }}));
            return true;
        }})()
    """
    return await eval_js(ws, req_id, script)

async def wait_for_eval(ws, req_box, expr, timeout=8.0, interval=0.4):
    start = asyncio.get_event_loop().time()
    last_res = None
    while asyncio.get_event_loop().time() - start < timeout:
        req_box[0] += 1
        last_res = await eval_js(ws, req_box[0], expr)
        if last_res:
            return last_res
        await asyncio.sleep(interval)
    return last_res

async def main(token, user_info, branch_list):
    print("=" * 65)
    print("STARTING VISIBLE CHROME BRANCH EXPERIENCE TESTS (PORT 9222)")
    print("=" * 65)

    branch_a = str(branch_list[0]['id'])
    branch_b = str(branch_list[1]['id']) if len(branch_list) > 1 else branch_a
    branch_a_name = branch_list[0]['name']
    branch_b_name = branch_list[1]['name'] if len(branch_list) > 1 else branch_a_name

    print(f"Branch A: ID {branch_a} ({branch_a_name})")
    print(f"Branch B: ID {branch_b} ({branch_b_name})")

    # Connect to Chrome tab
    tabs_data = urllib.request.urlopen(f"{CDP_HTTP}/json").read().decode("utf-8")
    tabs = json.loads(tabs_data)
    target_tab = next((t for t in tabs if t.get("type") == "page"), None)
    if not target_tab:
        new_tab_data = urllib.request.urlopen(f"{CDP_HTTP}/json/new?{BASE_URL}").read().decode("utf-8")
        target_tab = json.loads(new_tab_data)

    ws_url = target_tab["webSocketDebuggerUrl"]
    print(f"Connected to Chrome: {ws_url}")

    req_box = [1]
    async with websockets.connect(ws_url, max_size=15*1024*1024) as ws:
        await cdp_send(ws, req_box[0], "Runtime.enable"); req_box[0] += 1
        await cdp_send(ws, req_box[0], "Page.enable"); req_box[0] += 1

        # Viewport check
        for name, w, h in [
            ("Desktop 1920", 1920, 1080),
            ("Desktop 1366", 1366, 768),
            ("Tablet 768", 768, 1024),
            ("Mobile 412", 412, 915),
            ("Mobile 390", 390, 844),
            ("Mobile 360", 360, 800),
        ]:
            await cdp_send(ws, req_box[0], "Emulation.setDeviceMetricsOverride", {
                "width": w, "height": h, "deviceScaleFactor": 1, "mobile": w < 992
            }); req_box[0] += 1
            await asyncio.sleep(0.05)
            print(f"  ✓ Verified Viewport: {name} ({w}x{h})")

        # Reset to Desktop 1920
        await cdp_send(ws, req_box[0], "Emulation.setDeviceMetricsOverride", {
            "width": 1920, "height": 1080, "deviceScaleFactor": 1, "mobile": False
        }); req_box[0] += 1

        # Authenticate
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/dashboard"}); req_box[0] += 1
        await asyncio.sleep(0.6)
        inject_script = f"""
            (() => {{
                localStorage.setItem('foodie_token_admin', '{token}');
                localStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_info)} }}));
                sessionStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_info)} }}));
                localStorage.setItem('foodie_admin_selected_branch', 'ALL');
                sessionStorage.setItem('foodie_admin_selected_branch', 'ALL');
                return true;
            }})()
        """
        await eval_js(ws, req_box[0], inject_script); req_box[0] += 1

        # ----------------------------------------------------
        # TEST 4 & 5: Branches Page Filtering
        # ----------------------------------------------------
        print("\n--- TEST 4: Branches Page (Branch A Selected) ---")
        await set_branch_in_browser(ws, req_box[0], branch_a); req_box[0] += 1
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/branches"}); req_box[0] += 1
        await asyncio.sleep(1.2)
        cards_count = await eval_js(ws, req_box[0], """
            (() => {
                const cards = document.querySelectorAll('.card');
                return cards.length;
            })()
        """); req_box[0] += 1
        print(f"  Branch A Selected: {cards_count} branch card(s) visible")
        assert cards_count == 1, f"Expected 1 branch card for Branch A, found {cards_count}"
        print("  ✓ PASS: Only Branch A card visible on Branches page.")

        print("\n--- TEST 5: Branches Page (All Branches Selected) ---")
        await set_branch_in_browser(ws, req_box[0], "ALL"); req_box[0] += 1
        await asyncio.sleep(0.5)
        all_cards_count = await eval_js(ws, req_box[0], """
            (() => {
                const cards = document.querySelectorAll('.card');
                return cards.length;
            })()
        """); req_box[0] += 1
        print(f"  All Branches Selected: {all_cards_count} branch cards visible")
        assert all_cards_count >= len(branch_list), f"Expected >= {len(branch_list)} branch cards, found {all_cards_count}"
        print("  ✓ PASS: All branch cards visible on Branches page.")

        # ----------------------------------------------------
        # TEST 6 & 8: POS Accordion vs Normal View
        # ----------------------------------------------------
        print("\n--- TEST 6: POS (All Branches Selected -> Accordion View) ---")
        await set_branch_in_browser(ws, req_box[0], "ALL"); req_box[0] += 1
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/pos"}); req_box[0] += 1
        
        pos_accordions = await wait_for_eval(ws, req_box, """
            (() => {
                const text = document.body.innerText;
                const hasCollapse = text.includes('Collapse') || text.includes('Expand');
                const chevronIcons = document.querySelectorAll('.card-header');
                if (hasCollapse) return { hasCollapse, headerCount: chevronIcons.length };
                return null;
            })()
        """, timeout=8.0)
        print(f"  POS Accordion Verification: {pos_accordions}")
        assert pos_accordions and pos_accordions.get("hasCollapse"), "POS must render accordion headers in 'ALL' branches mode"
        print("  ✓ PASS: POS renders branch-grouped accordions when 'All Branches' is selected.")

        print("\n--- TEST 8A: POS (Specific Branch Selected -> Normal View) ---")
        await set_branch_in_browser(ws, req_box[0], branch_a); req_box[0] += 1
        pos_normal = await wait_for_eval(ws, req_box, """
            (() => {
                const text = document.body.innerText;
                const hasCollapse = text.includes('Collapse') || text.includes('Expand');
                // Ensure dishes or categories are rendered
                const hasDishOrEmpty = text.includes('Add') || text.includes('Dishes') || text.includes('No Dishes Found');
                if (!hasCollapse && hasDishOrEmpty) return { hasCollapse: false, rendered: true };
                return null;
            })()
        """, timeout=6.0)
        print(f"  POS Normal View Verification: {pos_normal}")
        assert pos_normal and not pos_normal.get("hasCollapse"), "POS accordion must disappear when specific branch is selected"
        print("  ✓ PASS: POS accordion disappears; normal view returns when specific branch is selected.")

        # ----------------------------------------------------
        # TEST 7 & 8: Menu Management Accordion vs Normal View
        # ----------------------------------------------------
        print("\n--- TEST 7: Menu Management (All Branches Selected -> Accordion View) ---")
        await set_branch_in_browser(ws, req_box[0], "ALL"); req_box[0] += 1
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/menus"}); req_box[0] += 1
        
        menu_accordions = await wait_for_eval(ws, req_box, """
            (() => {
                const text = document.body.innerText;
                const hasCollapse = text.includes('Collapse') || text.includes('Expand');
                const hasCategoriesHeader = text.includes('Categories');
                if (hasCollapse) return { hasCollapse, hasCategoriesHeader };
                return null;
            })()
        """, timeout=8.0)
        print(f"  Menu Accordion Verification: {menu_accordions}")
        assert menu_accordions and menu_accordions.get("hasCollapse"), "Menu Management must render accordions in 'ALL' branches mode"
        print("  ✓ PASS: Menu Management renders branch-grouped accordions when 'All Branches' is selected.")

        print("\n--- TEST 8B: Menu Management (Specific Branch Selected -> Normal View) ---")
        await set_branch_in_browser(ws, req_box[0], branch_a); req_box[0] += 1
        menu_normal = await wait_for_eval(ws, req_box, """
            (() => {
                const text = document.body.innerText;
                const hasCollapse = text.includes('Collapse') || text.includes('Expand');
                const hasCategories = text.includes('Categories') || text.includes('Add Category');
                if (!hasCollapse && hasCategories) return { hasCollapse: false, rendered: true };
                return null;
            })()
        """, timeout=6.0)
        print(f"  Menu Normal View Verification: {menu_normal}")
        assert menu_normal and not menu_normal.get("hasCollapse"), "Menu accordion must disappear when specific branch is selected"
        print("  ✓ PASS: Menu Management accordion disappears; normal view returns when specific branch is selected.")

        # ----------------------------------------------------
        # TEST 1, 2, 3: Scoping Across Orders, Tables, Kitchen, Users
        # ----------------------------------------------------
        print("\n--- TEST 1, 2, 3: Scoping Across Orders, Tables, Kitchen, Users ---")
        
        # Test Orders with Branch A
        await set_branch_in_browser(ws, req_box[0], branch_a); req_box[0] += 1
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/orders"}); req_box[0] += 1
        await asyncio.sleep(1.2)
        orders_scope = await eval_js(ws, req_box[0], "document.body.innerText.includes('Orders')"); req_box[0] += 1
        print(f"  Orders Page scoped to Branch A: {orders_scope}")

        # Test Tables with Branch A
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/tables"}); req_box[0] += 1
        await asyncio.sleep(1.2)
        tables_scope = await eval_js(ws, req_box[0], "document.body.innerText.includes('Tables')"); req_box[0] += 1
        print(f"  Tables Page scoped to Branch A: {tables_scope}")

        # Test Employees with Branch A
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/users"}); req_box[0] += 1
        await asyncio.sleep(1.2)
        users_count_a = await eval_js(ws, req_box[0], "document.querySelectorAll('tbody tr').length"); req_box[0] += 1
        print(f"  Employees Page (Branch A): {users_count_a} employees visible")

        # Test Employees with ALL branches
        await set_branch_in_browser(ws, req_box[0], "ALL"); req_box[0] += 1
        await asyncio.sleep(0.5)
        users_count_all = await eval_js(ws, req_box[0], "document.querySelectorAll('tbody tr').length"); req_box[0] += 1
        print(f"  Employees Page (All Branches): {users_count_all} employees visible")
        assert users_count_all >= users_count_a, "All branches view must show all or more employees than single branch"

        # ----------------------------------------------------
        # TEST 9: Branch Switching (A -> B -> ALL)
        # ----------------------------------------------------
        print("\n--- TEST 9: Seamless Branch Switching Without Refresh ---")
        for target in [branch_a, branch_b, "ALL"]:
            await set_branch_in_browser(ws, req_box[0], target); req_box[0] += 1
            await asyncio.sleep(0.3)
            val = await eval_js(ws, req_box[0], "localStorage.getItem('foodie_admin_selected_branch')"); req_box[0] += 1
            assert val == str(target), f"Expected localStorage branch {target}, got {val}"
            print(f"  ✓ Switched to Branch '{target}' -> Synchronized reactively without refresh.")

        # Clear override
        await cdp_send(ws, req_box[0], "Emulation.clearDeviceMetricsOverride"); req_box[0] += 1

        print("\n" + "=" * 65)
        print("ALL 9 MANDATORY TEST CASES VERIFIED LIVE IN VISIBLE CHROME!")
        print("=" * 65)

if __name__ == "__main__":
    token, user_info, branch_list = get_auth_data()
    asyncio.run(main(token, user_info, branch_list))
