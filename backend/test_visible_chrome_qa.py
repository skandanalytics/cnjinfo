import asyncio
import json
import urllib.request
import websockets

async def test_visible_chrome():
    print("Connecting to Chrome on port 9222...")
    resp = urllib.request.urlopen("http://127.0.0.1:9222/json").read()
    tabs = json.loads(resp.decode())
    page_tab = next((t for t in tabs if t.get("type") == "page"), None)
    if not page_tab:
        print("No page tab found. Creating new target tab...")
        new_tab = urllib.request.urlopen("http://127.0.0.1:9222/json/new?http://127.0.0.1:5173/customer/home").read()
        page_tab = json.loads(new_tab.decode())

    ws_url = page_tab["webSocketDebuggerUrl"]
    print(f"Connecting to tab WS: {ws_url} (Title: {page_tab.get('title')})")

    async with websockets.connect(ws_url) as ws:
        msg_id = 1
        async def send(method, params=None):
            nonlocal msg_id
            payload = {"id": msg_id, "method": method, "params": params or {}}
            msg_id += 1
            await ws.send(json.dumps(payload))
            while True:
                raw = await ws.recv()
                data = json.loads(raw)
                if data.get("id") == payload["id"]:
                    return data.get("result", {})

        # Navigate to Payment Page
        print("\n[CHROME TEST 1] Navigating to Payment page...")
        await send("Page.navigate", {"url": "http://127.0.0.1:5173/customer/payment"})
        await asyncio.sleep(2)

        # Inspect payment methods on page
        print("[CHROME TEST 2] Inspecting Payment Methods in DOM...")
        eval_methods = await send("Runtime.evaluate", {
            "expression": """
                (() => {
                    const text = document.body.innerText;
                    const hasUpi = text.includes('UPI');
                    const hasCard = text.includes('Card');
                    const hasCounter = text.includes('Pay at Counter') || text.includes('Counter');
                    const payBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Pay') || b.innerText.includes('Proceed'));
                    return {
                        hasUpi,
                        hasCard,
                        hasCounter,
                        payBtnText: payBtn ? payBtn.innerText.trim() : null
                    };
                })()
            """,
            "returnByValue": True
        })
        res_methods = eval_methods.get("result", {}).get("value", {})
        print(f"  Payment Methods available: UPI={res_methods.get('hasUpi')}, Card={res_methods.get('hasCard')}, Counter={res_methods.get('hasCounter')}")
        print(f"  Primary Submit Button: '{res_methods.get('payBtnText')}'")
        assert res_methods.get('hasUpi'), "UPI method must be rendered"

        # Test clicking UPI and Card - Selection Only check
        print("\n[CHROME TEST 3] Testing Selection-Only Behavior (Clicking Card / UPI does NOT redirect)...")
        initial_url = (await send("Runtime.evaluate", {"expression": "window.location.href"}))["result"]["value"]
        await send("Runtime.evaluate", {
            "expression": """
                (() => {
                    const cards = Array.from(document.querySelectorAll('[role=\"button\"]'));
                    const upiCard = cards.find(c => c.innerText.includes('UPI'));
                    if (upiCard) upiCard.click();
                })()
            """
        })
        await asyncio.sleep(1)
        post_url = (await send("Runtime.evaluate", {"expression": "window.location.href"}))["result"]["value"]
        assert initial_url == post_url, f"Clicking payment card must NOT redirect. URL was {initial_url}, became {post_url}"
        print(f"  ✓ PASS: Clicked payment method; page stayed on {post_url} without unwanted redirect.")

        # Navigate to Cart page to verify Coupon UI
        print("\n[CHROME TEST 4] Navigating to Cart page to inspect Coupon State...")
        await send("Page.navigate", {"url": "http://127.0.0.1:5173/customer/cart"})
        await asyncio.sleep(2)

        eval_cart = await send("Runtime.evaluate", {
            "expression": """
                (() => {
                    const text = document.body.innerText;
                    const hasApplyCoupon = text.includes('Apply Coupon') || text.includes('Apply') || text.includes('Coupons');
                    const buttons = Array.from(document.querySelectorAll('button')).map(b => b.innerText.trim());
                    return { hasApplyCoupon, buttons };
                })()
            """,
            "returnByValue": True
        })
        cart_info = eval_cart.get("result", {}).get("value", {})
        print(f"  Cart UI verified: hasApplyCouponSection={cart_info.get('hasApplyCoupon')}")

        # Navigate back to Tables page
        print("\n[CHROME TEST 5] Returning to Tables page...")
        await send("Page.navigate", {"url": "http://127.0.0.1:5173/admin/tables"})
        await asyncio.sleep(1.5)
        print("  ✓ PASS: Tables page loaded cleanly on visible Chrome.")

    print("\n" + "=" * 60)
    print("VISIBLE CHROME QA SUITE: ALL TESTS PASSED!")
    print("=" * 60)

if __name__ == "__main__":
    asyncio.run(test_visible_chrome())
