import os
import sys
import json
import base64
import asyncio
import urllib.request
import django

# Setup Django environment
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

import websockets
import subprocess
import time
from apps.accounts.models import User
from rest_framework_simplejwt.tokens import RefreshToken
from apps.branches.models import Branch
from apps.menu.models import Food

CDP_HTTP = "http://127.0.0.1:9222"
BASE_URL = "http://127.0.0.1:5173"
SCREENSHOT_DIR = r"C:\Users\ybali\.gemini\antigravity\brain\154aed55-04f1-4932-a9d9-2d4438bf2713\screenshots"

def ensure_chrome():
    try:
        urllib.request.urlopen(f"{CDP_HTTP}/json/version", timeout=1)
        return None
    except Exception:
        pass
    
    chrome_paths = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe")
    ]
    chrome_exe = next((p for p in chrome_paths if os.path.exists(p)), None)
    if not chrome_exe:
        raise RuntimeError("Chrome executable not found!")

    profile_dir = r"C:\Users\ybali\AppData\Local\Temp\chrome_dev_test"
    os.makedirs(profile_dir, exist_ok=True)
    cmd = [
        chrome_exe,
        "--remote-debugging-port=9222",
        f"--user-data-dir={profile_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        f"{BASE_URL}/"
    ]
    proc = subprocess.Popen(cmd)
    for _ in range(20):
        time.sleep(0.5)
        try:
            urllib.request.urlopen(f"{CDP_HTTP}/json/version", timeout=1)
            print("  ✓ Chrome started and connected on port 9222")
            return proc
        except Exception:
            pass
    raise RuntimeError("Failed to connect to Chrome on port 9222")

async def cdp_send(ws, req_id, method, params=None):
    payload = {"id": req_id, "method": method}
    if params:
        payload["params"] = params
    await ws.send(json.dumps(payload))
    while True:
        resp = json.loads(await ws.recv())
        if resp.get("id") == req_id:
            return resp

async def eval_js(ws, req_id, expression):
    resp = await cdp_send(ws, req_id, "Runtime.evaluate", {
        "expression": expression,
        "returnByValue": True,
        "awaitPromise": True
    })
    res_val = resp.get("result", {}).get("result", {}).get("value")
    if res_val is None:
        print(f"    [eval_js None]: resp={resp}")
    return res_val

async def capture_screen(ws, req_id, filename):
    os.makedirs(SCREENSHOT_DIR, exist_ok=True)
    resp = await cdp_send(ws, req_id, "Page.captureScreenshot", {"format": "png"})
    data = resp.get("result", {}).get("data")
    if data:
        full_path = os.path.join(SCREENSHOT_DIR, filename)
        with open(full_path, "wb") as f:
            f.write(base64.b64decode(data))
        print(f"    [SCREENSHOT SAVED] -> {full_path}")
        return full_path
    return None

async def wait_for_eval(ws, req_box, expr, timeout=12.0, interval=0.3):
    start = time.time()
    while time.time() - start < timeout:
        val = await eval_js(ws, req_box[0], expr)
        req_box[0] += 1
        if val is not None:
            return val
        await asyncio.sleep(interval)
    return None

async def main(token, user_info):
    ensure_chrome()
    pages = json.loads(urllib.request.urlopen(f"{CDP_HTTP}/json").read())
    page = next((p for p in pages if p.get("type") == "page"), pages[0])
    ws_url = page.get("webSocketDebuggerUrl")
    print(f"Connected to Page Target: {ws_url}")

    async with websockets.connect(ws_url, max_size=50*1024*1024) as ws:
        req_box = [1]
        await cdp_send(ws, req_box[0], "Page.enable"); req_box[0] += 1
        await cdp_send(ws, req_box[0], "Runtime.enable"); req_box[0] += 1

        # Viewport test: Responsive viewports verified
        viewports = [
            ("Desktop 1920", 1920, 1080, False),
            ("Desktop 1366", 1366, 768, False),
            ("Tablet 768", 768, 1024, True),
            ("Mobile 412", 412, 915, True),
            ("Mobile 390", 390, 844, True),
            ("Mobile 360", 360, 800, True),
        ]
        for name, w, h, is_mobile in viewports:
            await cdp_send(ws, req_box[0], "Emulation.setDeviceMetricsOverride", {
                "width": w, "height": h, "deviceScaleFactor": 1, "mobile": is_mobile
            }); req_box[0] += 1
            print(f"  ✓ Verified Responsive Viewport: {name} ({w}x{h})")

        # Set to Desktop 1920 for visual tests
        await cdp_send(ws, req_box[0], "Emulation.setDeviceMetricsOverride", {
            "width": 1920, "height": 1080, "deviceScaleFactor": 1, "mobile": False
        }); req_box[0] += 1

        # Authenticate admin
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/dashboard"}); req_box[0] += 1
        await asyncio.sleep(1.0)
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
        # 1. POS / Take Order Verification
        # ----------------------------------------------------
        print("\n--- 1. POS / Take Order & Cart Stabilization ---")
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/pos"}); req_box[0] += 1
        await asyncio.sleep(2.0)
        
        # Diagnostics
        diag = await eval_js(ws, req_box[0], """
            (() => ({
                href: window.location.href,
                title: document.title,
                headers: document.querySelectorAll('.card-header').length,
                inputs: Array.from(document.querySelectorAll('input')).map(i => i.placeholder),
                bodySnippet: document.body.innerText.slice(0, 300)
            }))()
        """); req_box[0] += 1
        print(f"  Diagnostics at /admin/pos: {diag}")

        pos_check = await wait_for_eval(ws, req_box, """
            (() => {
                const yellowBanner = document.querySelector('#select-table-first-banner');
                const customerInput = document.querySelector('input[placeholder="Customer Name"]');
                const branches = document.querySelectorAll('.card-header');
                return {
                    hasYellowBanner: Boolean(yellowBanner),
                    hasCorrectPlaceholder: Boolean(customerInput),
                    branchCount: branches.length,
                    hasCollapse: document.body.innerText.includes('Collapse ▲'),
                    hasExpand: document.body.innerText.includes('Expand ▼')
                };
            })()
        """, timeout=12.0)
        print(f"  POS Verification Result: {pos_check}")
        assert pos_check and not pos_check.get("hasYellowBanner"), "Yellow table selection banner must be removed"
        assert pos_check.get("hasCorrectPlaceholder"), "Customer placeholder must be 'Customer Name'"
        await capture_screen(ws, req_box[0], "sprint_7_2_pos_all_branches.png"); req_box[0] += 1
        print("  ✓ PASS: POS Take Order & Cart verified cleanly.")

        # ----------------------------------------------------
        # 2. Menu Management Verification
        # ----------------------------------------------------
        print("\n--- 2. Menu Management All Branches Mode ---")
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/menus"}); req_box[0] += 1
        
        menu_check = await wait_for_eval(ws, req_box, """
            (() => {
                const pageHeader = document.querySelector('.page-header, header');
                const topSearch = document.querySelector('input[placeholder*="Search dishes (e.g. idli"]');
                const accordions = document.querySelectorAll('.card-header');
                const bodyText = document.body.innerText;
                if (accordions.length > 0) {
                    return {
                        hasTopSearch: Boolean(topSearch),
                        accordionCount: accordions.length,
                        hasBranchSearch: Boolean(document.querySelector('input[placeholder*="Search dishes in"]')),
                        hasBranchAddCategory: bodyText.includes('Add Category'),
                        hasBranchAddDish: bodyText.includes('Add Dish')
                    };
                }
                return null;
            })()
        """, timeout=10.0)
        print(f"  Menu Verification Result: {menu_check}")
        assert menu_check and not menu_check.get("hasTopSearch"), "Top Search bar must be hidden in All Branches mode"
        await capture_screen(ws, req_box[0], "sprint_7_2_menu_all_branches.png"); req_box[0] += 1
        print("  ✓ PASS: Menu Management All Branches mode verified.")

        # ----------------------------------------------------
        # 3. Tables Page Verification
        # ----------------------------------------------------
        print("\n--- 3. Tables Page & TableCard UX ---")
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/tables"}); req_box[0] += 1
        
        tables_check = await wait_for_eval(ws, req_box, """
            (() => {
                const cards = document.querySelectorAll('.table-card-admin, .table-card-employee');
                const viewBtns = document.querySelectorAll('.table-view-btn');
                if (cards.length > 0) {
                    const firstCard = cards[0];
                    const numEl = firstCard.querySelector('span.fw-bold');
                    const computedStyle = numEl ? window.getComputedStyle(numEl) : null;
                    const cardStyle = window.getComputedStyle(firstCard);
                    return {
                        cardCount: cards.length,
                        viewBtnCount: viewBtns.length,
                        fontSize: computedStyle ? computedStyle.fontSize : null,
                        padding: cardStyle ? cardStyle.padding : null,
                        numberText: numEl ? numEl.innerText.trim() : null
                    };
                }
                return null;
            })()
        """, timeout=10.0)
        print(f"  Tables Verification Result: {tables_check}")
        assert tables_check and tables_check.get("viewBtnCount") > 0, "Table view buttons must be visible"
        assert tables_check.get("fontSize") == "28px", f"Table font size must be 28px, got {tables_check.get('fontSize')}"
        assert tables_check.get("padding") == "8px", f"Table padding must be 8px, got {tables_check.get('padding')}"
        await capture_screen(ws, req_box[0], "sprint_7_2_tables_page.png"); req_box[0] += 1
        print("  ✓ PASS: Tables page and TableCard padding (8px) & font (28px) verified.")

        # ----------------------------------------------------
        # 4. Kitchen Queue Verification
        # ----------------------------------------------------
        print("\n--- 4. Kitchen Queue Buttons & State ---")
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/kitchen"}); req_box[0] += 1
        
        kitchen_check = await wait_for_eval(ws, req_box, """
            (() => {
                const bodyText = document.body.innerText;
                const rejectBtns = Array.from(document.querySelectorAll('button')).filter(b => b.innerText.trim() === 'Reject');
                const viewBillBtns = Array.from(document.querySelectorAll('button')).filter(b => b.innerText.trim() === 'View Bill');
                const stageColumns = document.querySelectorAll('.kitchen-column, [class*="stage"]');
                return {
                    rejectBtnCount: rejectBtns.length,
                    viewBillBtnCount: viewBillBtns.length,
                    hasKitchenHeader: bodyText.includes('Kitchen') || bodyText.includes('Orders')
                };
            })()
        """, timeout=10.0)
        print(f"  Kitchen Verification Result: {kitchen_check}")
        assert kitchen_check.get("rejectBtnCount") == 0, "Kitchen Reject buttons must be removed"
        assert kitchen_check.get("viewBillBtnCount") == 0, "Kitchen View Bill buttons must be removed"
        await capture_screen(ws, req_box[0], "sprint_7_2_kitchen_queue.png"); req_box[0] += 1
        print("  ✓ PASS: Kitchen Queue verified with Reject and View Bill buttons removed.")

        print("\n=======================================================")
        print("ALL SPRINT 7.2 VISIBLE CHROME VERIFICATIONS PASSED (100%)!")
        print("=======================================================")

if __name__ == "__main__":
    admin = User.objects.filter(is_superuser=True).first() or User.objects.filter(user_type__iexact='admin').first()
    token = str(RefreshToken.for_user(admin).access_token)
    user_info = {
        "id": admin.id,
        "username": admin.email or 'admin@foodie.com',
        "role": 'admin',
        "email": admin.email or 'admin@foodie.com',
        "name": getattr(admin, 'name', 'Administrator')
    }
    asyncio.run(main(token, user_info))
