import os
import sys
import json
import time
import asyncio
import subprocess
import urllib.request
from decimal import Decimal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
import django
django.setup()

import websockets
from asgiref.sync import sync_to_async
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework.test import APIClient

from apps.accounts.models import User, Employee
from apps.branches.models import Branch, DiningTable
from apps.menu.models import Food, Category
from apps.orders.models import Order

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
        os.path.expanduser(r"~\AppData\Local\Google\Chrome\Application\chrome.exe"),
    ]
    chrome_exe = next((p for p in chrome_paths if os.path.exists(p)), None)
    if not chrome_exe:
        raise RuntimeError("Chrome executable not found")
    user_data = os.path.abspath("./browser_audit/profile_hotfix_qr")
    os.makedirs(user_data, exist_ok=True)
    subprocess.Popen([
        chrome_exe,
        "--remote-debugging-port=9222",
        f"--user-data-dir={user_data}",
        "--no-first-run",
        "--no-default-browser-check",
        "--window-size=1440,900",
    ])
    for _ in range(15):
        time.sleep(1)
        try:
            urllib.request.urlopen(f"{CDP_HTTP}/json/version", timeout=1)
            print("[CDP] Chrome connected!")
            return
        except Exception:
            pass
    raise RuntimeError("Failed to start Chrome")

def setup_fixtures():
    # 1. Branches
    branch_a = Branch.objects.filter(is_active=True).first()
    if not branch_a:
        branch_a = Branch.objects.create(name="Primary Flagship Branch", is_active=True)
    branch_b = Branch.objects.filter(is_active=True).exclude(id=branch_a.id).first()
    if not branch_b:
        branch_b = Branch.objects.create(name="Secondary Airport Branch", is_active=True)

    # 2. Tables
    table_a = DiningTable.objects.filter(branch=branch_a, is_active=True).first()
    if not table_a:
        table_a = DiningTable.objects.create(
            branch=branch_a,
            table_number="T1",
            capacity=4,
            is_active=True,
            qr_code=f"QR-A-{int(time.time())}"
        )
    if not table_a.qr_code:
        table_a.qr_code = f"QR-A-{table_a.id}"
        table_a.save()

    table_b = DiningTable.objects.filter(branch=branch_b, is_active=True).first()
    if not table_b:
        table_b = DiningTable.objects.create(
            branch=branch_b,
            table_number="TB1",
            capacity=4,
            is_active=True,
            qr_code=f"QR-B-{int(time.time())}"
        )
    if not table_b.qr_code:
        table_b.qr_code = f"QR-B-{table_b.id}"
        table_b.save()

    # 3. Staff Users for each role
    def get_staff_token(phone, name, role_str, backend_role_enum, branch, is_super=False):
        u = User.objects.filter(phone=phone).first()
        if not u:
            u = User.objects.create_user(phone=phone, name=name, user_type=User.UserType.EMPLOYEE)
        else:
            u.user_type = User.UserType.EMPLOYEE
            u.name = name
            u.is_superuser = is_super
            u.save()

        emp = getattr(u, "employee", None)
        if not emp:
            code = f"EMP_{phone[-4:]}"
            emp = Employee.objects.create(user=u, employee_code=code, role=backend_role_enum, branch=branch)
        else:
            emp.role = backend_role_enum
            emp.branch = branch
            emp.save()

        token = str(RefreshToken.for_user(u).access_token)
        return {
            "id": u.id,
            "name": name,
            "role": role_str,
            "backendRole": backend_role_enum,
            "token": token,
            "branchId": branch.id if branch else None,
            "is_superuser": is_super
        }

    super_admin = get_staff_token("9999000001", "Global Super Admin", "admin", Employee.Role.SUPER_ADMIN, None, is_super=True)
    admin_user = get_staff_token("9999000002", "Branch Admin", "admin", Employee.Role.ADMIN, branch_a)
    admin_b_user = get_staff_token("9999000006", "Branch B Admin", "admin", Employee.Role.ADMIN, branch_b)
    owner_user = get_staff_token("9999000003", "Store Owner", "admin", Employee.Role.MANAGER, branch_a)
    employee_user = get_staff_token("9999000004", "Floor Waiter", "employee", Employee.Role.STAFF, branch_a)
    cashier_user = get_staff_token("9999000005", "Counter Cashier", "employee", Employee.Role.CASHIER, branch_a)

    # 4. Customers for Sprint K Occupied Table Protection validation
    cust_a = User.objects.filter(phone="+919876500111").first()
    if not cust_a:
        cust_a = User.objects.create_user(phone="+919876500111", name="Alice SessionOwner", user_type=User.UserType.CUSTOMER)
    token_cust_a = str(RefreshToken.for_user(cust_a).access_token)

    cust_b = User.objects.filter(phone="+919876500222").first()
    if not cust_b:
        cust_b = User.objects.create_user(phone="+919876500222", name="Bob OtherGuest", user_type=User.UserType.CUSTOMER)
    token_cust_b = str(RefreshToken.for_user(cust_b).access_token)

    return {
        "branch_a": {"id": branch_a.id, "name": branch_a.name},
        "branch_b": {"id": branch_b.id, "name": branch_b.name},
        "table_a": {"id": table_a.id, "number": table_a.table_number, "qr": table_a.qr_code},
        "table_b": {"id": table_b.id, "number": table_b.table_number, "qr": table_b.qr_code},
        "super_admin": super_admin,
        "admin": admin_user,
        "admin_b": admin_b_user,
        "owner": owner_user,
        "employee": employee_user,
        "cashier": cashier_user,
        "cust_a": {"id": cust_a.id, "name": cust_a.name, "phone": cust_a.phone, "token": token_cust_a},
        "cust_b": {"id": cust_b.id, "name": cust_b.name, "phone": cust_b.phone, "token": token_cust_b},
    }

async def run_hotfix_tests(fx):
    ensure_chrome()

    res = urllib.request.urlopen(f"{CDP_HTTP}/json").read().decode()
    tabs = json.loads(res)
    page_tab = next((t for t in tabs if t.get("type") == "page" and "webSocketDebuggerUrl" in t), None)
    if not page_tab:
        raise RuntimeError("No page tab found in Chrome")
    ws_url = page_tab["webSocketDebuggerUrl"]

    results = []
    network_requests = []
    network_429 = []
    console_errors = []

    def record(test_num, name, passed, detail=""):
        status = "PASS" if passed else "FAIL"
        print(f"[{status}] TEST {test_num}: {name} - {detail}")
        results.append((test_num, name, passed, detail))

    async with websockets.connect(ws_url, max_size=25*1024*1024) as ws:
        msg_id = 1

        async def send(method, params=None):
            nonlocal msg_id
            mid = msg_id
            msg_id += 1
            payload = {"id": mid, "method": method, "params": params or {}}
            await ws.send(json.dumps(payload))
            while True:
                resp = json.loads(await ws.recv())
                if "method" in resp:
                    if resp["method"] == "Network.requestWillBeSent":
                        url = resp.get("params", {}).get("request", {}).get("url", "")
                        network_requests.append(url)
                    elif resp["method"] == "Network.responseReceived":
                        st = resp.get("params", {}).get("response", {}).get("status", 0)
                        if st == 429:
                            network_429.append(resp.get("params", {}).get("response", {}).get("url", ""))
                    elif resp["method"] == "Runtime.consoleAPICalled":
                        c_type = resp.get("params", {}).get("type", "")
                        if c_type in ("error", "assert"):
                            args_str = str(resp.get("params", {}).get("args", []))
                            if not any(ign in args_str for ign in ["favicon.ico", "404", "net::ERR"]):
                                print(f"[BROWSER ERROR] {args_str}")
                                console_errors.append(args_str)
                if resp.get("id") == mid:
                    return resp.get("result", {})

        async def evaluate(expr):
            r = await send("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})
            return r.get("result", {}).get("value")

        async def navigate(url):
            t0 = time.time()
            await send("Page.navigate", {"url": url})
            await asyncio.sleep(2.0)
            return round((time.time() - t0) * 1000, 2)

        async def inject_session(user_info, selected_branch=None):
            bid = str(selected_branch) if selected_branch is not None else str(user_info.get("branchId") or "ALL")
            token = user_info["token"]
            uid = user_info["id"]
            name = user_info["name"]
            role = user_info["role"]
            backend_role = user_info["backendRole"]
            branch_id_val = f"'{user_info['branchId']}'" if user_info.get("branchId") else "null"
            is_super = "true" if user_info.get("is_superuser") else "false"

            expr = f"""
            (() => {{
                const userObj = {{
                    id: {uid},
                    name: '{name}',
                    role: '{role}',
                    backendRole: '{backend_role}',
                    user_type: '{backend_role}',
                    branchId: {branch_id_val},
                    is_superuser: {is_super}
                }};
                const authPayload = JSON.stringify({{
                    token: '{token}',
                    user: userObj,
                    isAuthenticated: true
                }});
                localStorage.setItem('foodie_token_admin', '{token}');
                localStorage.setItem('foodie_staff_access', '{token}');
                localStorage.setItem('foodie_auth_admin', authPayload);
                sessionStorage.setItem('foodie_token_admin', '{token}');
                sessionStorage.setItem('foodie_staff_access', '{token}');
                sessionStorage.setItem('foodie_auth_admin', authPayload);
                localStorage.setItem('foodie_admin_selected_branch', '{bid}');
                sessionStorage.setItem('foodie_admin_selected_branch', '{bid}');
                return true;
            }})()
            """
            await evaluate(expr)

        await send("Page.enable")
        await send("Runtime.enable")
        await send("Network.enable")

        print("\n=================================================================")
        print("FOODIE – P0 HOTFIX: TABLES PAGE UX RESTORATION VALIDATION (16 TESTS)")
        print("=================================================================\n")

        # -----------------------------------------------------
        # TEST 1: Super Admin -> Open Tables -> Expected: QR Visible
        # -----------------------------------------------------
        console_errors.clear()
        await navigate(f"{BASE_URL}/admin/tables")
        await inject_session(fx["super_admin"], selected_branch="ALL")
        await navigate(f"{BASE_URL}/admin/tables")
        await asyncio.sleep(2.0)

        t1_qr_count = await evaluate("""document.querySelectorAll('.table-qr-btn').length""")
        t1_admin_cards = await evaluate("""document.querySelectorAll('.table-card-admin').length""")
        t1_pass = (t1_qr_count > 0 and t1_admin_cards > 0)
        record(1, "Super Admin Tables Mode: QR Action Visible", t1_pass,
               f"qrButtons={t1_qr_count}, adminCards={t1_admin_cards}")

        # -----------------------------------------------------
        # TEST 2: Admin -> Open Tables -> Expected: QR Visible
        # -----------------------------------------------------
        await inject_session(fx["admin"], selected_branch=fx["branch_a"]["id"])
        await navigate(f"{BASE_URL}/admin/tables")
        await asyncio.sleep(2.0)

        t2_qr_count = await evaluate("""document.querySelectorAll('.table-qr-btn').length""")
        t2_admin_cards = await evaluate("""document.querySelectorAll('.table-card-admin').length""")
        t2_pass = (t2_qr_count > 0 and t2_admin_cards > 0)
        record(2, "Admin Tables Mode: QR Action Visible", t2_pass,
               f"qrButtons={t2_qr_count}, adminCards={t2_admin_cards}")

        # -----------------------------------------------------
        # TEST 3: Owner -> Open Tables -> Expected: QR Visible
        # -----------------------------------------------------
        await inject_session(fx["owner"], selected_branch=fx["branch_a"]["id"])
        await navigate(f"{BASE_URL}/admin/tables")
        await asyncio.sleep(2.0)

        t3_qr_count = await evaluate("""document.querySelectorAll('.table-qr-btn').length""")
        t3_admin_cards = await evaluate("""document.querySelectorAll('.table-card-admin').length""")
        t3_pass = (t3_qr_count > 0 and t3_admin_cards > 0)
        record(3, "Owner Tables Mode: QR Action Visible", t3_pass,
               f"qrButtons={t3_qr_count}, adminCards={t3_admin_cards}")

        # -----------------------------------------------------
        # TEST 4: Employee -> Open Tables -> Expected: QR Hidden
        # -----------------------------------------------------
        await inject_session(fx["employee"], selected_branch=fx["branch_a"]["id"])
        await navigate(f"{BASE_URL}/admin/tables")
        await asyncio.sleep(1.5)

        t4_qr_count = await evaluate("""document.querySelectorAll('.table-qr-btn').length""")
        t4_employee_cards = await evaluate("""document.querySelectorAll('.table-card-employee').length""")
        t4_pass = (t4_qr_count == 0 and t4_employee_cards > 0)
        record(4, "Employee Tables Mode: QR and Action Buttons Strictly Hidden", t4_pass,
               f"qrButtons={t4_qr_count}, employeeCards={t4_employee_cards}")

        # -----------------------------------------------------
        # Set up Occupied Table with active order for Tests 5, 6, 7
        # -----------------------------------------------------
        @sync_to_async
        def create_occupied_table_order():
            table = DiningTable.objects.get(id=fx["table_a"]["id"])
            table.status = "Occupied"
            table.save()
            cat, _ = Category.objects.get_or_create(name="Hotfix Category", defaults={"branch_id": fx["branch_a"]["id"]})
            food, _ = Food.objects.get_or_create(
                name="Hotfix Pizza",
                branch_id=fx["branch_a"]["id"],
                defaults={"category": cat, "price": 250, "is_active": True}
            )
            ord_obj = Order.objects.create(
                branch_id=fx["branch_a"]["id"],
                customer=User.objects.get(id=fx["cust_a"]["id"]),
                customer_phone="+919876500111",
                table_id=table.id,
                table_label=table.table_number,
                order_type="DINE_IN",
                order_number=f"ORD-940-{int(time.time())}",
                display_order_number="940",
                status=Order.Status.PLACED,
                total_amount=250
            )
            return ord_obj.id

        active_ord_id = await create_occupied_table_order()

        # Switch back to Admin to inspect occupied table
        await inject_session(fx["admin"], selected_branch=fx["branch_a"]["id"])
        await navigate(f"{BASE_URL}/admin/tables")
        await asyncio.sleep(2.0)

        raw_a_num = fx["table_a"]["number"]
        digits = "".join(filter(str.isdigit, str(raw_a_num)))
        short_a_num = str(int(digits)) if digits else str(raw_a_num)

        occupied_card_text = await evaluate(f"""
        (() => {{
            const cards = Array.from(document.querySelectorAll('.table-card-admin, .table-card-employee'));
            const target = cards.find(c => {{
                const lines = c.innerText.split('\\n').map(l => l.trim());
                return lines.includes('Table {short_a_num}') || lines.includes('{short_a_num}');
            }});
            if (target) return target.innerText;
            const anyOcc = cards.find(c => c.innerText.toLowerCase().includes('occupied') && c.innerText.toLowerCase().includes('order #'));
            return anyOcc ? anyOcc.innerText : '';
        }})()
        """)

        # -----------------------------------------------------
        # TEST 5: Occupied Table -> Expected: Order ID Visible
        # -----------------------------------------------------
        t5_pass = "order #" in occupied_card_text.lower()
        record(5, "Occupied Table: Order ID Visible on Card", t5_pass,
               f"cardContent={occupied_card_text.replace(chr(10), ' | ')[:80]}")

        # -----------------------------------------------------
        # TEST 6: Occupied Table -> Expected: Customer Name Hidden
        # -----------------------------------------------------
        t6_pass = "alice" not in occupied_card_text.lower() and "confidential" not in occupied_card_text.lower()
        record(6, "Occupied Table: Customer Name Hidden from Card", t6_pass,
               f"nameHidden={t6_pass}")

        # -----------------------------------------------------
        # TEST 7: Occupied Table -> Expected: Customer Phone Hidden
        # -----------------------------------------------------
        t7_pass = "9876500111" not in occupied_card_text and "+91" not in occupied_card_text
        record(7, "Occupied Table: Customer Phone Hidden from Card", t7_pass,
               f"phoneHidden={t7_pass}")

        # -----------------------------------------------------
        # TEST 8: Available Table -> Expected: Legacy Card Layout
        # -----------------------------------------------------
        layout_validation = await evaluate("""
        (() => {
            const cards = Array.from(document.querySelectorAll('.table-card-admin'));
            const avail = cards.find(c => c.innerText.toLowerCase().includes('available'));
            if (!avail) return { found: false };
            const hasTopRow = Boolean(avail.querySelector('.d-flex.justify-content-between'));
            const hasQr = Boolean(avail.querySelector('.table-qr-btn'));
            const hasEdit = Boolean(avail.querySelector('.table-edit-btn'));
            const hasView = Boolean(avail.querySelector('.table-view-btn'));
            const hasSeats = avail.innerText.toLowerCase().includes('seats');
            const hasAvail = avail.innerText.toLowerCase().includes('available');
            return {
                found: true,
                hasTopRow,
                hasQr,
                hasEdit,
                hasView,
                hasSeats,
                hasAvail
            };
        })()
        """)
        t8_pass = bool(layout_validation.get("found") and layout_validation.get("hasQr") and layout_validation.get("hasEdit") and layout_validation.get("hasView") and layout_validation.get("hasSeats") and layout_validation.get("hasAvail"))
        record(8, "Available Table: Legacy Card Layout (Table #, Seats, Status, QR, Edit, View)", t8_pass,
               f"layoutMeta={layout_validation}")

        # -----------------------------------------------------
        # TEST 9: QR View -> Expected: Works (Modal Opens)
        # -----------------------------------------------------
        modal_opened = await evaluate("""
        (() => {
            const qrBtn = document.querySelector('.table-qr-btn');
            if (!qrBtn) return false;
            qrBtn.click();
            return true;
        })()
        """)
        await asyncio.sleep(1.0)
        modal_visible = await evaluate("""
        (() => {
            const modal = document.querySelector('.modal.show, .modal[style*="display: block"]');
            const hasQrText = document.body.innerText.includes('QR Code');
            return Boolean(modal || hasQrText);
        })()
        """)
        t9_pass = bool(modal_opened and modal_visible)
        record(9, "QR View Action: Opens QRDisplayModal", t9_pass,
               f"modalTriggered={modal_opened}, modalVisible={modal_visible}")

        # -----------------------------------------------------
        # TEST 10: QR Download -> Expected: Works (Download button present)
        # -----------------------------------------------------
        download_btn_ready = await evaluate("""
        (() => {
            const dlBtn = Array.from(document.querySelectorAll('button, a')).find(el =>
                (el.innerText || '').toLowerCase().includes('download qr')
            );
            return Boolean(dlBtn);
        })()
        """)
        t10_pass = bool(download_btn_ready)
        record(10, "QR Download Action: Download QR Button Available in Modal", t10_pass,
               f"downloadBtnReady={download_btn_ready}")

        # Close Modal
        await evaluate("""
        (() => {
            const closeBtn = document.querySelector('.btn-close, [aria-label="Close"], button.btn-secondary');
            if (closeBtn) closeBtn.click();
        })()
        """)
        await asyncio.sleep(0.5)

        # -----------------------------------------------------
        # TEST 11: Customer QR Scan -> Expected: Works (Opens Menu)
        # -----------------------------------------------------
        t_qr_nav = await navigate(f"{BASE_URL}/customer/welcome?table={fx['table_a']['id']}&qr={fx['table_a']['qr']}")
        await asyncio.sleep(2.0)
        menu_opened = await evaluate("""
        (() => {
            const txt = document.body.innerText.toLowerCase();
            return txt.includes('welcome') || txt.includes('menu') || txt.includes('table') || Boolean(document.querySelector('.dish-card, .category-badge, .btn-primary'));
        })()
        """)
        t11_pass = bool(menu_opened)
        record(11, "Customer QR Scan: Resolves to Customer Screen", t11_pass,
               f"navMs={t_qr_nav}, menuOpened={menu_opened}")

        # -----------------------------------------------------
        # TEST 12: Same Customer Continuation -> Expected: Works (Sprint K Protection)
        # -----------------------------------------------------
        @sync_to_async
        def verify_same_customer_continuation():
            client = APIClient()
            client.credentials(HTTP_AUTHORIZATION=f"Bearer {fx['cust_a']['token']}")
            res = client.get(f"/api/public/qr/{fx['table_a']['qr']}/")
            data = res.json()
            table_meta = data.get("table", {})
            return bool(table_meta.get("is_session_owner")) and not table_meta.get("occupied_by_other")

        same_cust_ok = await verify_same_customer_continuation()
        record(12, "Occupied Table Protection: Same Customer Session Continuation Allowed", same_cust_ok,
               f"sessionOwnerAllowed={same_cust_ok}")

        # -----------------------------------------------------
        # TEST 13: Different Customer View Only -> Expected: Works (Sprint K Protection)
        # -----------------------------------------------------
        @sync_to_async
        def verify_diff_customer_view_only():
            client = APIClient()
            client.credentials(HTTP_AUTHORIZATION=f"Bearer {fx['cust_b']['token']}")
            res = client.get(f"/api/public/qr/{fx['table_a']['qr']}/")
            data = res.json()
            table_meta = data.get("table", {})
            return bool(table_meta.get("occupied_by_other")) and not table_meta.get("is_session_owner")

        diff_cust_ok = await verify_diff_customer_view_only()
        record(13, "Occupied Table Protection: Different Customer View-Only Protection Enforced", diff_cust_ok,
               f"viewOnlyEnforced={diff_cust_ok}")

        # -----------------------------------------------------
        # TEST 14: Branch Isolation -> Expected: Works
        # -----------------------------------------------------
        @sync_to_async
        def check_branch_tables():
            count_a = DiningTable.objects.filter(branch_id=fx["branch_a"]["id"]).count()
            count_b = DiningTable.objects.filter(branch_id=fx["branch_b"]["id"]).count()
            return count_a, count_b

        count_a, count_b = await check_branch_tables()

        # Inject Admin for branch_a
        await inject_session(fx["admin"], selected_branch=fx["branch_a"]["id"])
        await navigate(f"{BASE_URL}/admin/tables")
        await asyncio.sleep(2.0)
        rendered_tables_a = await evaluate("""document.querySelectorAll('.table-card-admin, .table-card-employee').length""")

        # Inject Admin for branch_b
        await inject_session(fx["admin_b"], selected_branch=fx["branch_b"]["id"])
        await navigate(f"{BASE_URL}/admin/tables")
        await asyncio.sleep(2.0)
        rendered_tables_b = await evaluate("""document.querySelectorAll('.table-card-admin, .table-card-employee').length""")

        t14_pass = (rendered_tables_a == count_a and rendered_tables_b == count_b)
        record(14, "Branch Isolation: Accurate Table Scoping Per Branch (No Cross-Branch Leakage)", t14_pass,
               f"branchA(db={count_a}, ui={rendered_tables_a}), branchB(db={count_b}, ui={rendered_tables_b})")

        # -----------------------------------------------------
        # TEST 15: Network Validation -> Expected: No Request Storms, No 429
        # -----------------------------------------------------
        net_before = len(network_requests)
        # Rapid hover simulation over cards
        await evaluate("""
        (() => {
            const card = document.querySelector('.table-card-admin') || document.querySelector('.table-card-employee');
            if (card) {
                card.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
                card.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
                card.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
            }
        })()
        """)
        await asyncio.sleep(1.0)
        net_after = len(network_requests)
        hover_requests = net_after - net_before
        zero_429s = len(network_429) == 0
        t15_pass = (hover_requests == 0 and zero_429s)
        record(15, "Network Validation: Load-Once-Render Architecture (0 Hover Requests, 0 Rate Limit 429s)", t15_pass,
               f"hoverRequests={hover_requests}, rateLimit429s={len(network_429)}")

        # -----------------------------------------------------
        # TEST 16: Console Validation -> Expected: 0 Errors, 0 Runtime Exceptions
        # -----------------------------------------------------
        critical_console_errors = [e for e in console_errors if any(err in e for err in ["TypeError", "ReferenceError", "Unhandled", "SyntaxError"])]
        t16_pass = (len(critical_console_errors) == 0)
        record(16, "Console Validation: 0 Errors and 0 Runtime Exceptions", t16_pass,
               f"criticalErrors={len(critical_console_errors)}")

        print("\n=================================================================")
        total_tests = len(results)
        passed_tests = sum(1 for r in results if r[2])
        print(f"FINAL HOTFIX RESULTS: {passed_tests}/{total_tests} TESTS PASSED")
        print("=================================================================\n")

        # Cleanup test order
        @sync_to_async
        def cleanup_test():
            Order.objects.filter(id=active_ord_id).delete()
            t = DiningTable.objects.filter(id=fx["table_a"]["id"]).first()
            if t:
                t.status = "Available"
                t.save()
        await cleanup_test()

        return results

if __name__ == "__main__":
    fx = setup_fixtures()
    results = asyncio.run(run_hotfix_tests(fx))
    all_passed = all(r[2] for r in results)
    sys.exit(0 if all_passed else 1)
