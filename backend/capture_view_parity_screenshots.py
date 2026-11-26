import os
import sys
import time
import json
import base64
import urllib.request
import websockets
import asyncio

CDP_HTTP = "http://127.0.0.1:9222"
BASE_URL = "http://127.0.0.1:5173"
SCREENSHOT_DIR = r"C:\Users\ybali\.gemini\antigravity\brain\154aed55-04f1-4932-a9d9-2d4438bf2713\screenshots"
os.makedirs(SCREENSHOT_DIR, exist_ok=True)

async def send_cmd(ws, msg_id, method, params=None):
    payload = {"id": msg_id, "method": method, "params": params or {}}
    await ws.send(json.dumps(payload))
    while True:
        resp = json.loads(await ws.recv())
        if resp.get("id") == msg_id:
            return resp.get("result", {})

import subprocess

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

async def capture_screenshots():
    ensure_chrome()
    # 1. Get targets
    req = urllib.request.urlopen(f"{CDP_HTTP}/json")
    targets = json.loads(req.read().decode())
    page_target = next((t for t in targets if t.get("type") == "page"), None)
    if not page_target:
        print("No page target found!")
        return

    ws_url = page_target["webSocketDebuggerUrl"]
    print(f"Connecting to CDP: {ws_url}")

    async with websockets.connect(ws_url, max_size=20*1024*1024) as ws:
        msg_id = 1
        await send_cmd(ws, msg_id, "Page.enable"); msg_id += 1
        await send_cmd(ws, msg_id, "Runtime.enable"); msg_id += 1
        await send_cmd(ws, msg_id, "Emulation.setDeviceMetricsOverride", {
            "width": 1440,
            "height": 900,
            "deviceScaleFactor": 1,
            "mobile": False
        }); msg_id += 1

        # Step 1: Menu Management in All Branches Mode
        print("Navigating to /admin/menu...")
        await send_cmd(ws, msg_id, "Page.navigate", {"url": f"{BASE_URL}/admin/menu"}); msg_id += 1
        await asyncio.sleep(2)

        # Set Working Branch to ALL
        await send_cmd(ws, msg_id, "Runtime.evaluate", {
            "expression": """
            (() => {
                localStorage.setItem('working_branch_id', 'ALL');
                window.location.reload();
            })()
            """
        }); msg_id += 1
        await asyncio.sleep(2.5)

        # Expand first branch if collapsed
        await send_cmd(ws, msg_id, "Runtime.evaluate", {
            "expression": """
            (() => {
                const header = document.querySelector('.card-header');
                if (header && !document.querySelector('.card-body')) {
                    header.click();
                }
            })()
            """
        }); msg_id += 1
        await asyncio.sleep(1)

        # Screenshot 1: Menu Grid View
        res1 = await send_cmd(ws, msg_id, "Page.captureScreenshot", {"format": "png"}); msg_id += 1
        path1 = os.path.join(SCREENSHOT_DIR, "menu_all_branches_grid_view.png")
        with open(path1, "wb") as f:
            f.write(base64.b64decode(res1["data"]))
        print(f"Saved: {path1}")

        # Click List View toggle
        await send_cmd(ws, msg_id, "Runtime.evaluate", {
            "expression": """
            (() => {
                const listBtn = document.querySelector('button[title="List View"], button[aria-label="List View"]');
                if (listBtn) listBtn.click();
            })()
            """
        }); msg_id += 1
        await asyncio.sleep(1)

        # Screenshot 2: Menu List View
        res2 = await send_cmd(ws, msg_id, "Page.captureScreenshot", {"format": "png"}); msg_id += 1
        path2 = os.path.join(SCREENSHOT_DIR, "menu_all_branches_list_view.png")
        with open(path2, "wb") as f:
            f.write(base64.b64decode(res2["data"]))
        print(f"Saved: {path2}")

        # Step 2: POS / Take Order in All Branches Mode
        print("Navigating to /admin/pos...")
        await send_cmd(ws, msg_id, "Page.navigate", {"url": f"{BASE_URL}/admin/pos"}); msg_id += 1
        await asyncio.sleep(2.5)

        # Expand first branch if collapsed
        await send_cmd(ws, msg_id, "Runtime.evaluate", {
            "expression": """
            (() => {
                const header = document.querySelector('.card-header');
                if (header && !document.querySelector('.card-body')) {
                    header.click();
                }
            })()
            """
        }); msg_id += 1
        await asyncio.sleep(1)

        # Screenshot 3: POS Grid View
        res3 = await send_cmd(ws, msg_id, "Page.captureScreenshot", {"format": "png"}); msg_id += 1
        path3 = os.path.join(SCREENSHOT_DIR, "pos_all_branches_grid_view.png")
        with open(path3, "wb") as f:
            f.write(base64.b64decode(res3["data"]))
        print(f"Saved: {path3}")

        # Click Table/List View toggle
        await send_cmd(ws, msg_id, "Runtime.evaluate", {
            "expression": """
            (() => {
                const tableBtn = document.querySelector('button[title="Table View"], button[aria-label="Table View"]');
                if (tableBtn) tableBtn.click();
            })()
            """
        }); msg_id += 1
        await asyncio.sleep(1)

        # Screenshot 4: POS Table View
        res4 = await send_cmd(ws, msg_id, "Page.captureScreenshot", {"format": "png"}); msg_id += 1
        path4 = os.path.join(SCREENSHOT_DIR, "pos_all_branches_table_view.png")
        with open(path4, "wb") as f:
            f.write(base64.b64decode(res4["data"]))
        print(f"Saved: {path4}")

        print("All 4 screenshots captured successfully!")

if __name__ == "__main__":
    asyncio.run(capture_screenshots())
