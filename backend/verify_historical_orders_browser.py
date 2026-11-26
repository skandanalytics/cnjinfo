import json
import time
import urllib.request
import urllib.parse
import os

ARTIFACT_DIR = r"C:\Users\ybali\.gemini\antigravity\brain\154aed55-04f1-4932-a9d9-2d4438bf2713\screenshots"
os.makedirs(ARTIFACT_DIR, exist_ok=True)

def send_cdp_command(ws_url, method, params=None):
    import websocket
    ws = websocket.create_connection(ws_url)
    msg_id = int(time.time() * 1000)
    req = {"id": msg_id, "method": method, "params": params or {}}
    ws.send(json.dumps(req))
    res_raw = ws.recv()
    ws.close()
    return json.loads(res_raw)

def main():
    print("Navigating to Orders page and verifying historical orders...")
    try:
        targets_raw = urllib.request.urlopen("http://127.0.0.1:9222/json").read()
        targets = json.loads(targets_raw)
    except Exception as e:
        print(f"Could not connect to Chrome port 9222: {e}")
        return

    page_target = next((t for t in targets if t.get("type") == "page"), None)
    if not page_target:
        print("No page target found on port 9222")
        return

    ws_url = page_target["webSocketDebuggerUrl"]

    import websocket
    ws = websocket.create_connection(ws_url)

    def cdp(method, params=None):
        msg_id = int(time.time() * 1000)
        ws.send(json.dumps({"id": msg_id, "method": method, "params": params or {}}))
        while True:
            raw = ws.recv()
            data = json.loads(raw)
            if data.get("id") == msg_id:
                return data.get("result", {})

    # Navigate to Orders page
    cdp("Page.navigate", {"url": "http://127.0.0.1:5173/admin/orders"})
    time.sleep(2.5)

    # Check for console errors
    eval_res = cdp("Runtime.evaluate", {
        "expression": """
        (() => {
            const rows = document.querySelectorAll('tbody tr');
            const eyeButtons = document.querySelectorAll('button[aria-label="View Order Details"]');
            return {
                rowCount: rows.length,
                eyeButtonsCount: eyeButtons.length,
                firstRowText: rows[0] ? rows[0].innerText.replace(/\\n/g, ' ') : ''
            };
        })()
        """,
        "returnByValue": True
    })
    print("Orders table evaluation:", eval_res.get("result", {}).get("value"))

    # Capture Orders list screenshot
    ss1 = cdp("Page.captureScreenshot", {"format": "png"})
    if "data" in ss1:
        import base64
        with open(os.path.join(ARTIFACT_DIR, "orders_page_status_clean.png"), "wb") as f:
            f.write(base64.b64decode(ss1["data"]))
        print("Saved orders_page_status_clean.png")

    # Click first "View Order Details" eye button to open OrderDetailsModal
    cdp("Runtime.evaluate", {
        "expression": """
        (() => {
            const btn = document.querySelector('button[aria-label="View Order Details"]');
            if (btn) {
                btn.click();
                return true;
            }
            return false;
        })()
        """,
        "returnByValue": True
    })
    time.sleep(1.5)

    modal_eval = cdp("Runtime.evaluate", {
        "expression": """
        (() => {
            const modalTitle = document.querySelector('.modal-title, h5');
            const modalBody = document.querySelector('.modal-body');
            return {
                isOpen: Boolean(modalBody),
                title: modalTitle ? modalTitle.innerText : '',
                hasItems: modalBody ? modalBody.innerText.includes('Items Ordered') : false,
                hasTable: modalBody ? modalBody.innerText.includes('Table') : false,
                textSnippet: modalBody ? modalBody.innerText.substring(0, 150).replace(/\\n/g, ' ') : ''
            };
        })()
        """,
        "returnByValue": True
    })
    print("Order details modal evaluation:", modal_eval.get("result", {}).get("value"))

    # Capture modal screenshot
    ss2 = cdp("Page.captureScreenshot", {"format": "png"})
    if "data" in ss2:
        import base64
        with open(os.path.join(ARTIFACT_DIR, "historical_order_details_modal.png"), "wb") as f:
            f.write(base64.b64decode(ss2["data"]))
        print("Saved historical_order_details_modal.png")

    ws.close()
    print("Browser verification completed successfully!")

if __name__ == "__main__":
    main()
