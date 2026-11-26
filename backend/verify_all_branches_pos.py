import os
import sys
import json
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
        "--window-size=1440,900"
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

async def main(user_data, token):
    ensure_chrome()
    # Get tabs from CDP
    res = urllib.request.urlopen(f"{CDP_HTTP}/json").read().decode()
    tabs = json.loads(res)
    page_tab = next((t for t in tabs if t.get("type") == "page" and "webSocketDebuggerUrl" in t), None)
    if not page_tab:
        print("No page tab found")
        return

    ws_url = page_tab["webSocketDebuggerUrl"]
    async with websockets.connect(ws_url, max_size=25*1024*1024) as ws:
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

        # Super admin auth
        # Navigate to POS with ALL branches selected
        await send("Page.navigate", {"url": f"{BASE_URL}/admin/pos"})
        await asyncio.sleep(2)

        # Clear cart to ensure no branch lock out
        await evaluate("""
            (() => {
                sessionStorage.removeItem('foodie_pos_cart');
                localStorage.removeItem('foodie_pos_cart');
                const clearBtn = Array.from(document.querySelectorAll('button, span')).find(el => el.innerText && el.innerText.includes('Clear All'));
                if (clearBtn) clearBtn.click();
                return true;
            })()
        """)
        await asyncio.sleep(1)

        # Set localStorage for ALL branches
        await evaluate(f"""
            (() => {{
                localStorage.setItem('foodie_auth_admin', JSON.stringify({{
                    user: {json.dumps(user_data)},
                    token: '{token}'
                }}));
                localStorage.setItem('foodie_admin_selected_branch', 'ALL');
                sessionStorage.setItem('foodie_admin_selected_branch', 'ALL');
                return true;
            }})()
        """)
        await send("Page.navigate", {"url": f"{BASE_URL}/admin/pos"})
        await asyncio.sleep(3)

        # Check DOM structure
        audit = await evaluate("""
            (() => {
                const heading = document.querySelector('h4')?.innerText || '';
                const subtitle = document.querySelector('h4 + div, h4 + p')?.innerText || '';
                
                // Count branch accordions
                const branchHeaders = Array.from(document.querySelectorAll('.card-header h5')).map(h => h.innerText);
                const branchCards = Array.from(document.querySelectorAll('.card.rounded-4'));
                
                return {
                    heading,
                    subtitle,
                    branchHeaders,
                    branchCount: branchCards.length
                };
            })()
        """)
        print("POS Audit initial:", audit)

        # Click specifically on foooooodi header (index 3 or by title)
        click_res = await evaluate("""
            (() => {
                const headers = Array.from(document.querySelectorAll('.card-header'));
                const fooHeader = headers.find(h => h.innerText.includes('fooooodi')) || headers[3];
                if (!fooHeader) return { found: false, count: headers.length };
                fooHeader.click();
                return { found: true, text: fooHeader.innerText };
            })()
        """)
        print("Click result:", click_res)

        await asyncio.sleep(2)

        # Check inside expanded accordion
        inside = await evaluate("""
            (() => {
                const bodies = Array.from(document.querySelectorAll('.card-body'));
                const cards = Array.from(document.querySelectorAll('.card'));
                const texts = bodies.map(b => b.innerText);
                const hasCardBody = bodies.length > 0;
                
                const expandedBody = document.querySelector('.card .card-body');
                if (!expandedBody) return { expanded: false, bodiesCount: bodies.length, texts };
                
                const search = expandedBody.querySelector('input[placeholder*="Search dishes"]');
                const statusSelect = expandedBody.querySelector('select');
                const categoryButtons = Array.from(expandedBody.querySelectorAll('.rounded-pill button, button.rounded-pill')).map(b => b.innerText.trim());
                const dishCards = Array.from(expandedBody.querySelectorAll('.pos-dish-card, .card')).map(c => {
                    const name = c.querySelector('h6')?.innerText || '';
                    const price = c.querySelector('.fw-bold')?.innerText || '';
                    return { name, price };
                });
                
                return {
                    expanded: true,
                    hasSearch: Boolean(search),
                    hasStatusSelect: Boolean(statusSelect),
                    categoryButtons: categoryButtons.slice(0, 10),
                    dishCardCount: dishCards.length,
                    firstThreeDishes: dishCards.slice(0, 3)
                };
            })()
        """)
        print("Expanded Accordion Audit:", inside)

        # Take screenshot
        screenshot_data = await send("Page.captureScreenshot", {"format": "png"})
        if "data" in screenshot_data:
            import base64
            img_bytes = base64.b64decode(screenshot_data["data"])
            out_path = r"C:\Users\ybali\.gemini\antigravity\brain\154aed55-04f1-4932-a9d9-2d4438bf2713\screenshots\pos_all_branches_verified.png"
            os.makedirs(os.path.dirname(out_path), exist_ok=True)
            with open(out_path, "wb") as f:
                f.write(img_bytes)
            print("Screenshot saved to", out_path)

u, t = get_auth()
asyncio.run(main(u, t))
