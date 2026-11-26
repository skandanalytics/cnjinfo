import os
import sys
import json
import asyncio
import urllib.request
import django
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

import websockets
from apps.accounts.models import User
from rest_framework_simplejwt.tokens import RefreshToken
from apps.branches.models import Branch

CDP_HTTP = "http://127.0.0.1:9222"
BASE_URL = "http://127.0.0.1:5173"
ARTIFACT_DIR = r"C:\Users\ybali\.gemini\antigravity\brain\154aed55-04f1-4932-a9d9-2d4438bf2713\screenshots"

os.makedirs(ARTIFACT_DIR, exist_ok=True)

def get_auth_data():
    user = User.objects.filter(is_superuser=True).first() or User.objects.filter(role="ADMIN").first()
    token = str(RefreshToken.for_user(user).access_token)
    user_info = {
        "id": user.id,
        "name": user.name or user.username,
        "email": user.email,
        "role": "admin",
        "branchId": None,
    }
    return token, user_info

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

async def capture_screen(ws, req_box, url, filename, branch="ALL", click_first_header=False, click_first_category=False):
    req_box[0] += 1
    # Set branch
    await cdp_send(ws, req_box[0], "Runtime.evaluate", {
        "expression": f"""
            (() => {{
                localStorage.setItem('foodie_admin_selected_branch', '{branch}');
                sessionStorage.setItem('foodie_admin_selected_branch', '{branch}');
                window.dispatchEvent(new CustomEvent('foodie_branch_selected', {{ detail: {{ branchId: '{branch}' }} }}));
                return true;
            }})()
        """
    })
    req_box[0] += 1
    await cdp_send(ws, req_box[0], "Page.navigate", {"url": url})
    await asyncio.sleep(1.5)
    
    if click_first_header:
        req_box[0] += 1
        await cdp_send(ws, req_box[0], "Runtime.evaluate", {
            "expression": "(() => { const h = document.querySelector('.card-header'); if (h) h.click(); })()"
        })
        await asyncio.sleep(0.5)

    if click_first_category:
        req_box[0] += 1
        await cdp_send(ws, req_box[0], "Runtime.evaluate", {
            "expression": "(() => { const c = document.querySelector('.card-body .cursor-pointer') || document.querySelector('.card-body div[style*=\"cursor: pointer\"]'); if (c) c.click(); })()"
        })
        await asyncio.sleep(0.5)

    req_box[0] += 1
    res = await cdp_send(ws, req_box[0], "Page.captureScreenshot", {"format": "png"})
    data = res.get("data")
    if data:
        path = os.path.join(ARTIFACT_DIR, filename)
        with open(path, "wb") as f:
            f.write(base64.b64decode(data))
        print(f"Captured: {filename}")

async def main(token, user_info):
    tabs_data = urllib.request.urlopen(f"{CDP_HTTP}/json").read().decode("utf-8")
    tabs = json.loads(tabs_data)
    target_tab = next((t for t in tabs if t.get("type") == "page"), None)
    ws_url = target_tab["webSocketDebuggerUrl"]

    req_box = [1]
    async with websockets.connect(ws_url, max_size=15*1024*1024) as ws:
        await cdp_send(ws, req_box[0], "Runtime.enable"); req_box[0] += 1
        await cdp_send(ws, req_box[0], "Page.enable"); req_box[0] += 1

        # Authenticate
        await cdp_send(ws, req_box[0], "Page.navigate", {"url": f"{BASE_URL}/admin/dashboard"}); req_box[0] += 1
        await asyncio.sleep(0.5)
        inject_script = f"""
            (() => {{
                localStorage.setItem('foodie_token_admin', '{token}');
                localStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_info)} }}));
                sessionStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_info)} }}));
                return true;
            }})()
        """
        req_box[0] += 1
        await cdp_send(ws, req_box[0], "Runtime.evaluate", {"expression": inject_script})

        # 1. POS Collapsed
        await capture_screen(ws, req_box, f"{BASE_URL}/admin/pos", "pos_accordion_collapsed.png")

        # 2. POS Expanded Branch & Categories
        await capture_screen(ws, req_box, f"{BASE_URL}/admin/pos", "pos_accordion_nested_categories.png", click_first_header=True, click_first_category=True)

        # 3. Orders Branch Visibility
        await capture_screen(ws, req_box, f"{BASE_URL}/admin/orders", "orders_branch_visibility.png")

        # 4. Inventory Branch Visibility
        await capture_screen(ws, req_box, f"{BASE_URL}/admin/inventory", "inventory_branch_visibility.png")

        # 5. Coupons Branch Visibility
        await capture_screen(ws, req_box, f"{BASE_URL}/admin/offers", "coupons_branch_visibility.png")

        # 6. Kitchen Queue Branch Visibility
        await capture_screen(ws, req_box, f"{BASE_URL}/admin/kitchen", "kitchen_branch_visibility.png")

        print("All screenshot captures complete!")

if __name__ == "__main__":
    token, user_info = get_auth_data()
    asyncio.run(main(token, user_info))
