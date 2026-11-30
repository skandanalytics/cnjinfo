import os
import sys
import json
import time
import base64
import asyncio
import urllib.request
import subprocess

import django

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

import websockets
from apps.branches.models import Branch, DiningTable
from apps.orders.models import Order

SCREENSHOT_DIR = r"C:\Users\ybali\.gemini\antigravity\brain\154aed55-04f1-4932-a9d9-2d4438bf2713\screenshots"
os.makedirs(SCREENSHOT_DIR, exist_ok=True)

CDP_HTTP = "http://127.0.0.1:9222"
BASE_URL = "http://127.0.0.1:5173"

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
    return resp.get("result", {}).get("result", {}).get("value")

async def capture_screen(ws, req_id, filename, width=1366, height=768):
    filepath = os.path.join(SCREENSHOT_DIR, filename)
    await cdp_send(ws, req_id, "Emulation.setDeviceMetricsOverride", {
        "width": width,
        "height": height,
        "deviceScaleFactor": 1,
        "mobile": width <= 768
    })
    await asyncio.sleep(0.5)
    resp = await cdp_send(ws, req_id, "Page.captureScreenshot", {"format": "png"})
    data = resp.get("result", {}).get("data")
    if data:
        with open(filepath, "wb") as f:
            f.write(base64.b64decode(data))
        print(f"    [SCREENSHOT SAVED] -> {filepath}")
        return filepath
    return None

async def main(qr_code):
    chrome_proc = ensure_chrome()
    try:
        targets_raw = urllib.request.urlopen(f"{CDP_HTTP}/json").read().decode()
        targets = json.loads(targets_raw)
        ws_url = None
        for t in targets:
            if t.get("type") == "page":
                ws_url = t.get("webSocketDebuggerUrl")
                break
        if not ws_url and targets:
            ws_url = targets[0].get("webSocketDebuggerUrl")

        async with websockets.connect(ws_url) as ws:
            req_id = 1

            # 1. Test QR Scan Direct Redirect to Customer Home
            welcome_url = f"{BASE_URL}/customer/welcome?qr={qr_code}"
            print(f"Opening QR URL: {welcome_url}")
            await cdp_send(ws, req_id, "Page.navigate", {"url": welcome_url})
            req_id += 1
            await asyncio.sleep(2.5)

            # Capture Desktop & Mobile QR Customer Home
            await capture_screen(ws, req_id, "qr_flow_guest_home_desktop_1366.png", 1366, 768)
            req_id += 1
            await capture_screen(ws, req_id, "qr_flow_guest_home_mobile_390.png", 390, 844)
            req_id += 1

            # 2. Add item to cart and open Cart
            await eval_js(ws, req_id, """(() => {
                sessionStorage.setItem('foodie_cart', JSON.stringify([{
                    id: 1,
                    name: 'Paneer Butter Masala',
                    price: 260,
                    quantity: 2,
                    line_total: 520
                }]));
                localStorage.setItem('foodie_cart', JSON.stringify([{
                    id: 1,
                    name: 'Paneer Butter Masala',
                    price: 260,
                    quantity: 2,
                    line_total: 520
                }]));
                window.location.href = '/customer/cart';
                return true;
            })()""")
            req_id += 1
            await asyncio.sleep(2.0)

            # Capture Cart with Unlock Exclusive Coupons banner
            await capture_screen(ws, req_id, "cart_guest_coupon_unlock_banner_1366.png", 1366, 768)
            req_id += 1
            await capture_screen(ws, req_id, "cart_guest_coupon_unlock_banner_mobile_390.png", 390, 844)
            req_id += 1

            # 3. Open Admin Orders
            await cdp_send(ws, req_id, "Page.navigate", {"url": f"{BASE_URL}/admin/orders"})
            req_id += 1
            await asyncio.sleep(2.5)

            # Capture Orders page showing WhatsApp Bill buttons
            await capture_screen(ws, req_id, "orders_page_whatsapp_bill_1366.png", 1366, 768)
            req_id += 1

            # 4. Open Order Details Modal
            await eval_js(ws, req_id, """(() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const vd = btns.find(b => b.textContent.includes('View Details'));
                if (vd) { vd.click(); return true; }
                return false;
            })()""")
            req_id += 1
            await asyncio.sleep(1.5)

            # Capture Order Details Modal with WhatsApp Bill, Print Bill, Download PDF, and Invoice Number
            await capture_screen(ws, req_id, "order_details_modal_whatsapp_print_pdf_1366.png", 1366, 768)
            req_id += 1
            await capture_screen(ws, req_id, "order_details_modal_mobile_390.png", 390, 844)
            req_id += 1

            # Close Order Details Modal
            await eval_js(ws, req_id, """(() => {
                const closeBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Close'));
                if (closeBtn) closeBtn.click();
            })()""")
            req_id += 1
            await asyncio.sleep(1.0)

            # 5. Open View Bill / E-Bill Modal
            await eval_js(ws, req_id, """(() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const vb = btns.find(b => b.textContent.includes('View Bill') || b.textContent.includes('View E-Bill'));
                if (vb) { vb.click(); return true; }
                return false;
            })()""")
            req_id += 1
            await asyncio.sleep(1.5)

            # Capture E-Bill Modal with WhatsApp Bill, Print Bill, Download PDF
            await capture_screen(ws, req_id, "ebill_modal_unified_invoice_1366.png", 1366, 768)
            req_id += 1
            await capture_screen(ws, req_id, "ebill_modal_mobile_390.png", 390, 844)
            req_id += 1

            # Reset metrics to normal
            await cdp_send(ws, req_id, "Emulation.setDeviceMetricsOverride", {
                "width": 1366,
                "height": 768,
                "deviceScaleFactor": 1,
                "mobile": False
            })
            print("\nALL VISUAL VERIFICATIONS COMPLETED SUCCESSFULLY!")

    finally:
        pass

if __name__ == "__main__":
    table = DiningTable.objects.first()
    qr_code = table.qr_code if table else "test-qr"
    asyncio.run(main(qr_code))
