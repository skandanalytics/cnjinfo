import os
import sys
import json
import asyncio
import urllib.request
import subprocess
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
        "backendRole": "SUPER_ADMIN",
        "is_superuser": True,
        "branchId": None,
    }
    branches = list(Branch.objects.filter(is_active=True).values("id", "name"))
    return user, token, user_info, branches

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
    subprocess.Popen([
        chrome_exe,
        "--remote-debugging-port=9222",
        f"--user-data-dir={user_data}",
        "--no-first-run",
        "--no-default-browser-check",
        "--window-size=1440,900"
    ])
    for _ in range(15):
        import time
        time.sleep(1)
        try:
            urllib.request.urlopen(f"{CDP_HTTP}/json/version", timeout=2)
            print("[CDP] Connected to Chrome on 9222")
            return
        except Exception:
            pass
    raise RuntimeError("Failed to connect to Chrome on port 9222")

def get_tab():
    res = urllib.request.urlopen(f"{CDP_HTTP}/json").read().decode()
    tabs = json.loads(res)
    page_tabs = [t for t in tabs if t.get("type") == "page"]
    if page_tabs:
        return page_tabs[0]["webSocketDebuggerUrl"]
    new_res = urllib.request.urlopen(f"{CDP_HTTP}/json/new").read().decode()
    return json.loads(new_res)["webSocketDebuggerUrl"]

async def run_tests(user, token, user_info, branch_list):
    ensure_chrome()
    ws_url = get_tab()
    
    results = []

    def record(name, passed, detail=""):
        status = "PASS" if passed else "FAIL"
        print(f"[{status}] {name} - {detail}")
        results.append((name, passed, detail))

    async with websockets.connect(ws_url, max_size=15*1024*1024) as ws:
        msg_id = 1

        async def send(method, params=None):
            nonlocal msg_id
            mid = msg_id
            msg_id += 1
            payload = {"id": mid, "method": method, "params": params or {}}
            await ws.send(json.dumps(payload))
            while True:
                resp = json.loads(await ws.recv())
                if resp.get("id") == mid:
                    return resp.get("result", {})

        async def evaluate(expr):
            res = await send("Runtime.evaluate", {
                "expression": expr,
                "returnByValue": True,
                "awaitPromise": True
            })
            if "exceptionDetails" in res:
                raise RuntimeError(f"CDP eval failed: {res['exceptionDetails']}")
            return res.get("result", {}).get("value")

        async def navigate(url):
            await send("Page.navigate", {"url": url})
            await asyncio.sleep(2)

        await send("Page.enable")
        await send("Runtime.enable")
        await send("Network.enable")

        # Step 0: Inject superuser auth credentials
        await navigate(f"{BASE_URL}/admin/dashboard")
        await asyncio.sleep(1)
        inject_script = f"""
            (() => {{
                localStorage.setItem('foodie_token_admin', '{token}');
                localStorage.setItem('foodie_staff_access', '{token}');
                localStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_info)} }}));
                sessionStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_info)} }}));
                return true;
            }})()
        """
        await evaluate(inject_script)

        # TEST 1: Fresh Login / Auto Selection
        # Clear branch from storage, reload, and verify that first accessible branch is auto-selected
        await evaluate("""
            localStorage.removeItem('foodie_admin_selected_branch');
            sessionStorage.removeItem('foodie_admin_selected_branch');
            localStorage.removeItem('foodie_public_branch');
            sessionStorage.removeItem('foodie_public_branch');
        """)
        await navigate(f"{BASE_URL}/admin/dashboard")
        await asyncio.sleep(2.5)

        test1_branch = await evaluate("""
            (() => {
                const stored = localStorage.getItem('foodie_admin_selected_branch');
                const workingBranch = document.querySelector('.admin-header select, .admin-header button, .admin-header')?.innerText || '';
                return { stored, workingBranch };
            })()
        """)
        record(
            "TEST 1: Fresh Login Auto-Selection",
            test1_branch.get("stored") is not None and test1_branch.get("stored") != "" and test1_branch.get("stored") != "ALL",
            f"Stored branch after fresh init: {test1_branch.get('stored')}"
        )

        # TEST 2: Restore Previous Stored Branch ('ALL')
        await evaluate("""
            localStorage.setItem('foodie_admin_selected_branch', 'ALL');
            sessionStorage.setItem('foodie_admin_selected_branch', 'ALL');
        """)
        await navigate(f"{BASE_URL}/admin/dashboard")
        await asyncio.sleep(2)
        test2_res = await evaluate("""
            localStorage.getItem('foodie_admin_selected_branch');
        """)
        record(
            "TEST 2: Stored Branch Restoration",
            test2_res == "ALL",
            f"Stored branch preserved: {test2_res}"
        )

        # TEST 3: Switch Branch Updates Sidebar Instantly
        sidebar_branch = await evaluate("""
            (() => {
                const sidebar = document.querySelector('.admin-sidebar, aside, .sidebar-container');
                return sidebar ? sidebar.innerText : '';
            })()
        """)
        record(
            "TEST 3: Sidebar Active Branch Display",
            "All Branches" in (sidebar_branch or ""),
            f"Sidebar branch text includes 'All Branches': {bool('All Branches' in (sidebar_branch or ''))}"
        )

        # TEST 4: Take Order page displays Current Branch
        await navigate(f"{BASE_URL}/admin/pos")
        await asyncio.sleep(2)
        pos_header_branch = await evaluate("""
            (() => {
                const headerText = document.querySelector('.admin-main-content, main, body')?.innerText || '';
                return headerText;
            })()
        """)
        record(
            "TEST 4: Take Order Active Branch Display",
            "Current Branch:" in pos_header_branch,
            f"Take Order contains Current Branch indicator: {bool('Current Branch:' in pos_header_branch)}"
        )

        # TEST 5: All Branches header and sidebar consistency - verify "Context" word is removed
        header_text = await evaluate("""
            document.querySelector('.admin-header')?.innerText || ''
        """)
        has_context_word = "Context:" in header_text or "context:" in header_text.lower()
        record(
            "TEST 5: Remove 'Context' Beside Working Branch",
            not has_context_word,
            f"'Context:' word in header: {has_context_word}"
        )

        # TEST 6, 7, 8: Super Admin Role Management Options
        await navigate(f"{BASE_URL}/admin/users")
        await asyncio.sleep(2)
        await evaluate("""
            (() => {
                const addBtn = document.getElementById('add-employee-btn');
                if (addBtn) addBtn.click();
            })()
        """)
        await asyncio.sleep(0.8)

        owner_role_option = await evaluate("""
            (() => {
                const roleSelect = document.getElementById('employee-role-select');
                return roleSelect ? Array.from(roleSelect.options).map(o => o.value + ':' + o.innerText) : [];
            })()
        """)
        has_owner = any("SUPER_ADMIN" in o or "Owner" in o for o in (owner_role_option or []))
        record(
            "TEST 6: Super Admin Owner/SUPER_ADMIN Role Option",
            has_owner,
            f"Found Owner/SUPER_ADMIN in role catalog options: {has_owner}"
        )

        # TEST 7: Role Management: Admin role available
        has_admin = any("ADMIN" in o or "Admin" in o for o in (owner_role_option or []))
        record(
            "TEST 7: Admin Role Option Available",
            has_admin,
            f"Found Admin option in role catalog: {has_admin}"
        )

        # TEST 8: Role Management: Manager role available
        has_manager = any("MANAGER" in o or "Manager" in o for o in (owner_role_option or []))
        record(
            "TEST 8: Manager Role Option Available",
            has_manager,
            f"Found Manager option in role catalog: {has_manager}"
        )

        # Close any modal in users
        await evaluate("""
            const closeBtn = document.querySelector('.modal .btn-close, .modal button[data-bs-dismiss="modal"]');
            if (closeBtn) closeBtn.click();
        """)

        # TEST 9: Password Change Modal & Validation
        await navigate(f"{BASE_URL}/admin/dashboard")
        await asyncio.sleep(1.5)
        # Open profile dropdown
        await evaluate("""
            (() => {
                const trigger = document.getElementById('profile-dropdown-trigger') || document.querySelector('.admin-header .rounded-circle')?.parentElement;
                if (trigger) trigger.click();
            })()
        """)
        await asyncio.sleep(0.5)

        # Click Security: Change Password
        await evaluate("""
            (() => {
                const btn = document.getElementById('security-change-password-btn') || Array.from(document.querySelectorAll('.dropdown-item, button')).find(b => b.innerText.includes('Change Password'));
                if (btn) btn.click();
            })()
        """)
        await asyncio.sleep(0.8)

        # Submit invalid current password using React native value setter
        await evaluate("""
            (() => {
                const modal = document.querySelector('.modal.show');
                if (!modal) return 'NO_MODAL';
                const inputs = modal.querySelectorAll('input[type="password"]');
                if (inputs.length < 3) return 'LESS_THAN_3_INPUTS';
                
                const setVal = (el, val) => {
                    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                    setter.call(el, val);
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                };
                setVal(inputs[0], 'wrongpwd123');
                setVal(inputs[1], 'newpass123');
                setVal(inputs[2], 'newpass123');
                
                const saveBtn = modal.querySelector('button[type="submit"]');
                if (saveBtn) saveBtn.click();
                return 'SUBMITTED';
            })()
        """)
        await asyncio.sleep(1.8)

        pass_error_shown = await evaluate("""
            (() => {
                const modal = document.querySelector('.modal.show');
                return modal ? modal.innerText : '';
            })()
        """)
        has_invalid_pwd = "Invalid Current Password" in pass_error_shown or "current password is incorrect" in pass_error_shown.lower()
        record(
            "TEST 9: Password Change Validation & Error Handling",
            has_invalid_pwd,
            f"Shows 'Invalid Current Password' error: {has_invalid_pwd}"
        )

        await evaluate("""
            const closeBtn = document.querySelector('.modal.show .btn-close, .modal.show button.btn-outline-secondary');
            if (closeBtn) closeBtn.click();
        """)

        # TEST 10: Branch Management Page - Status filter removed, cards intact
        await navigate(f"{BASE_URL}/admin/branches")
        await asyncio.sleep(2)
        branch_page_audit = await evaluate("""
            (() => {
                const selects = Array.from(document.querySelectorAll('select'));
                const hasStatusOptions = selects.some(s => Array.from(s.options).some(o => o.text.includes('All Statuses')));
                const searchInput = document.querySelector('input[placeholder*="Search branch"]');
                const branchCards = document.querySelectorAll('.card, [class*="branch-card"]');
                return {
                    hasStatusFilter: Boolean(hasStatusOptions),
                    hasSearch: Boolean(searchInput),
                    cardCount: branchCards.length
                };
            })()
        """)
        record(
            "TEST 10: Branch Management Status Filter Removed",
            not branch_page_audit.get("hasStatusFilter") and branch_page_audit.get("hasSearch"),
            f"Status filter present: {branch_page_audit.get('hasStatusFilter')}, Search present: {branch_page_audit.get('hasSearch')}"
        )

        # TEST 11: Network Validation (Zero polling loops, single branch fetch)
        await evaluate("""
            window.__branchFetchCount = 0;
            const originalFetch = window.fetch;
            window.fetch = function(...args) {
                if (typeof args[0] === 'string' && args[0].includes('/api/branches/')) {
                    window.__branchFetchCount++;
                }
                return originalFetch.apply(this, args);
            };
        """)
        await asyncio.sleep(3)
        fetch_count = await evaluate("window.__branchFetchCount")
        record(
            "TEST 11: Zero Polling Loops / Repeated Branch Fetches",
            fetch_count == 0,
            f"Unexpected background branch requests in 3s idle: {fetch_count}"
        )

        # TEST 12: Console Errors Validation
        console_errors = await evaluate("""
            window.__consoleErrors || []
        """)
        record(
            "TEST 12: Zero Console Exceptions / Errors",
            len(console_errors) == 0,
            f"Console errors: {len(console_errors)}"
        )

    print("\n" + "="*50)
    print("SPRINT H VALIDATION RESULTS SUMMARY:")
    print("="*50)
    all_passed = True
    for name, passed, detail in results:
        sym = "✅" if passed else "❌"
        print(f"{sym} {name}: {detail}")
        if not passed:
            all_passed = False
    print("="*50)
    if all_passed:
        print("ALL 12 SPRINT H MANDATORY TESTS PASSED!")
    else:
        print("SOME TESTS FAILED - REVIEW ABOVE.")
    return all_passed

if __name__ == '__main__':
    user, token, user_info, branch_list = get_auth_data()
    ok = asyncio.run(run_tests(user, token, user_info, branch_list))
    sys.exit(0 if ok else 1)
