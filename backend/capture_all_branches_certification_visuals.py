import os
import sys
import json
import base64
import asyncio
import urllib.request
import django

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

import websockets
from apps.accounts.models import User
from rest_framework_simplejwt.tokens import RefreshToken

CDP_HTTP = "http://127.0.0.1:9222"
BASE_URL = "http://127.0.0.1:5173"
SCREENSHOT_DIR = r"C:\Users\ybali\.gemini\antigravity\brain\154aed55-04f1-4932-a9d9-2d4438bf2713\screenshots"

def ensure_chrome():
    try:
        urllib.request.urlopen(f"{CDP_HTTP}/json/version", timeout=2)
        print("[CDP] Chrome already running on 9222")
        return
    except Exception:
        pass
    
    print("[CDP] Starting Chrome on 9222...")
    chrome_paths = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        os.path.expanduser(r"~\AppData\Local\Google\Chrome\Application\chrome.exe")
    ]
    chrome_exe = next((p for p in chrome_paths if os.path.exists(p)), None)
    if not chrome_exe:
        raise RuntimeError("Chrome executable not found")

    user_data = os.path.abspath("./browser_audit/profile_sprint_h")
    os.makedirs(user_data, exist_ok=True)
    import subprocess
    subprocess.Popen([
        chrome_exe,
        "--remote-debugging-port=9222",
        f"--user-data-dir={user_data}",
        "--no-first-run",
        "--no-default-browser-check",
        "--window-size=1920,1080"
    ])
    import time
    for _ in range(15):
        time.sleep(1)
        try:
            urllib.request.urlopen(f"{CDP_HTTP}/json/version", timeout=1)
            print("[CDP] Chrome connected!")
            return
        except Exception:
            pass
    raise RuntimeError("Failed to start Chrome")

def get_auth():
    super_user = User.objects.filter(is_superuser=True).first()
    token = str(RefreshToken.for_user(super_user).access_token)
    user_data = {
        "id": super_user.id,
        "name": super_user.name or "Super Admin",
        "email": super_user.email,
        "role": "admin",
        "backendRole": "SUPER_ADMIN",
        "is_superuser": True,
        "branchId": None,
    }
    return user_data, token

async def run_visual_verification(user_data, token):
    ensure_chrome()
    os.makedirs(SCREENSHOT_DIR, exist_ok=True)
    
    res = urllib.request.urlopen(f"{CDP_HTTP}/json").read().decode()
    tabs = json.loads(res)
    page_tab = next((t for t in tabs if t.get("type") == "page" and "webSocketDebuggerUrl" in t), None)
    if not page_tab:
        print("No page tab found")
        return

    ws_url = page_tab["webSocketDebuggerUrl"]
    async with websockets.connect(ws_url, max_size=30*1024*1024) as ws:
        msg_id = 1
        async def send(method, params=None):
            nonlocal msg_id
            msg_id += 1
            payload = {"id": msg_id, "method": method, "params": params or {}}
            await ws.send(json.dumps(payload))
            while True:
                resp = json.loads(await ws.recv())
                if resp.get("id") == payload["id"]:
                    return resp.get("result", {})

        async def evaluate(expr):
            r = await send("Runtime.evaluate", {
                "expression": expr,
                "returnByValue": True,
                "awaitPromise": True
            })
            return r.get("result", {}).get("value")

        async def set_viewport(width, height, is_mobile=False):
            await send("Emulation.setDeviceMetricsOverride", {
                "width": width,
                "height": height,
                "deviceScaleFactor": 1,
                "mobile": is_mobile
            })
            await send("Emulation.setVisibleSize", {"width": width, "height": height})
            await asyncio.sleep(0.5)

        async def capture_screen(name):
            data = await send("Page.captureScreenshot", {"format": "png"})
            if "data" in data:
                img_bytes = base64.b64decode(data["data"])
                path = os.path.join(SCREENSHOT_DIR, name)
                with open(path, "wb") as f:
                    f.write(img_bytes)
                print(f"[SCREENSHOT] Saved: {path} ({len(img_bytes)} bytes)")

        # Enable Page domain
        await send("Page.enable")
        await send("DOM.enable")

        # 1. Desktop 1920x1080 Viewport
        await set_viewport(1920, 1080, False)
        await send("Page.navigate", {"url": f"{BASE_URL}/admin/pos"})
        await asyncio.sleep(2)

        # Set Auth & ALL branches mode
        await evaluate(f"""
            (() => {{
                localStorage.setItem('foodie_token_admin', '{token}');
                localStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_data)} }}));
                sessionStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_data)} }}));
                localStorage.setItem('foodie_admin_selected_branch', 'ALL');
                sessionStorage.setItem('foodie_admin_selected_branch', 'ALL');
                sessionStorage.removeItem('foodie_pos_cart');
                localStorage.removeItem('foodie_pos_cart');
                return true;
            }})()
        """)
        await send("Page.navigate", {"url": f"{BASE_URL}/admin/pos"})
        await asyncio.sleep(2.5)

        # Audit initial view
        audit_init = await evaluate("""
            (() => {
                const headers = Array.from(document.querySelectorAll('.card-header h5')).map(h => h.innerText);
                const firstCardExpanded = Boolean(document.querySelector('.card .card-body'));
                return { headers, firstCardExpanded };
            })()
        """)
        print("[AUDIT] Initial Accordions:", audit_init)
        await capture_screen("pos_all_branches_desktop_1920x1080.png")

        # 2. Desktop 1366x768 Viewport
        await set_viewport(1366, 768, False)
        await asyncio.sleep(1)
        await capture_screen("pos_all_branches_desktop_1366x768.png")

        # 3. Mobile Viewports (768px, 412px, 390px, 360px)
        await set_viewport(768, 1024, True)
        await asyncio.sleep(1)
        await capture_screen("pos_all_branches_mobile_768x1024.png")

        await set_viewport(412, 915, True)
        await asyncio.sleep(1)
        await capture_screen("pos_all_branches_mobile_412x915.png")

        await set_viewport(390, 844, True)
        await asyncio.sleep(1)
        await capture_screen("pos_all_branches_mobile_390x844.png")

        await set_viewport(360, 800, True)
        await asyncio.sleep(1)
        await capture_screen("pos_all_branches_mobile_360x800.png")

        # Reset to Desktop for interactive functional validation
        await set_viewport(1920, 1080, False)
        await asyncio.sleep(1)

        # 4. Verify Nested Category Accordion inside expanded branch
        nested_audit = await evaluate("""
            (() => {
                const categoryHeaders = Array.from(document.querySelectorAll('.card-body button[aria-expanded]')).map(b => b.innerText.trim());
                const categoryCards = Array.from(document.querySelectorAll('.card-body .border.rounded-3'));
                return {
                    categoryCount: categoryCards.length,
                    categoryHeaders: categoryHeaders.slice(0, 5)
                };
            })()
        """)
        print("[AUDIT] Nested Category Accordion:", nested_audit)

        # 5. Table selection for Dine-in
        table_open = await evaluate("""
            (() => {
                const tableBtn = document.querySelector('[role="button"][tabindex="0"]') || Array.from(document.querySelectorAll('div, button')).find(el => el.innerText && el.innerText.includes('Select Table'));
                if (tableBtn) {
                    tableBtn.click();
                    return { clicked: true };
                }
                return { clicked: false };
            })()
        """)
        print("[AUDIT] Table picker opened:", table_open)
        await asyncio.sleep(1.5)
        await capture_screen("pos_all_branches_table_picker_empty_cart.png")

        # Select first available table
        table_selected = await evaluate("""
            (() => {
                const modal = document.querySelector('.modal.show');
                if (!modal) return { success: false, reason: 'Modal not found' };
                const availCard = Array.from(modal.querySelectorAll('.card')).find(c => c.innerText && c.innerText.includes('Available'));
                if (availCard) {
                    availCard.click();
                    return { success: true, text: availCard.innerText };
                }
                // Try clicking any table card
                const anyCard = modal.querySelector('.card');
                if (anyCard) {
                    anyCard.click();
                    return { success: true, text: anyCard.innerText };
                }
                return { success: false, reason: 'No card found' };
            })()
        """)
        print("[AUDIT] Table card selected:", table_selected)
        await asyncio.sleep(1.5)

        # 6. Add a dish to cart from Branch 1
        add_result = await evaluate("""
            (() => {
                const firstAddBtn = document.querySelector('.card-body button.btn-danger');
                if (firstAddBtn) {
                    firstAddBtn.click();
                    return { clicked: true, text: firstAddBtn.innerText };
                }
                return { clicked: false };
            })()
        """)
        print("[AUDIT] Added dish to cart:", add_result)
        await asyncio.sleep(1.5)
        await capture_screen("pos_all_branches_cart_branch_locked.png")

        # Verify other branches are locked
        lock_audit = await evaluate("""
            (() => {
                const lockedBadges = Array.from(document.querySelectorAll('.badge')).filter(b => b.innerText && b.innerText.includes('Locked')).map(b => b.innerText);
                const disabledCards = Array.from(document.querySelectorAll('.card.opacity-50'));
                return {
                    lockedBadgeCount: lockedBadges.length,
                    disabledCardsCount: disabledCards.length
                };
            })()
        """)
        print("[AUDIT] Branch Lock Engagement:", lock_audit)

        # 7. Open Table Picker with active cart branch
        await evaluate("""
            (() => {
                const tableBtn = document.querySelector('[role="button"][tabindex="0"]') || Array.from(document.querySelectorAll('div, button')).find(el => el.innerText && (el.innerText.includes('Table') || el.innerText.includes('Seats')));
                if (tableBtn) tableBtn.click();
                return true;
            })()
        """)
        await asyncio.sleep(1.5)
        await capture_screen("pos_all_branches_table_picker_cart_branch_filtered.png")

        # Close Table Picker
        await evaluate("""
            (() => {
                const closeBtn = document.querySelector('.modal.show .btn-close, .modal.show button.btn-outline-secondary');
                if (closeBtn) closeBtn.click();
                return true;
            })()
        """)
        await asyncio.sleep(1)

        # 8. Clear Cart -> Verify Unlock
        clear_audit = await evaluate("""
            (() => {
                const clearBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText && b.innerText.includes('Clear All'));
                if (clearBtn) clearBtn.click();
                return { clicked: Boolean(clearBtn) };
            })()
        """)
        print("[AUDIT] Clicked Clear All:", clear_audit)
        await asyncio.sleep(1)

        # Confirm clear modal if open
        await evaluate("""
            (() => {
                const confirmBtn = Array.from(document.querySelectorAll('.modal.show button')).find(b => b.innerText && (b.innerText.includes('Clear') || b.innerText.includes('Confirm') || b.innerText.includes('Yes')));
                if (confirmBtn) confirmBtn.click();
                return true;
            })()
        """)
        await asyncio.sleep(1.5)
        await capture_screen("pos_all_branches_cart_cleared_unlocked.png")

        unlock_audit = await evaluate("""
            (() => {
                const lockedBadges = Array.from(document.querySelectorAll('.badge')).filter(b => b.innerText && b.innerText.includes('Locked'));
                const disabledCards = Array.from(document.querySelectorAll('.card.opacity-50'));
                return {
                    lockedBadgeCount: lockedBadges.length,
                    disabledCardsCount: disabledCards.length
                };
            })()
        """)
        print("[AUDIT] Post-Clear Unlock State:", unlock_audit)

        print("[SUCCESS] All visual verifications and screenshots completed!")

if __name__ == "__main__":
    u, t = get_auth()
    asyncio.run(run_visual_verification(u, t))
