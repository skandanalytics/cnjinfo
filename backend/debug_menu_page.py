import sys, os, urllib.request, json, asyncio, websockets
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
os.environ["DJANGO_ALLOW_ASYNC_UNSAFE"] = "true"
import django; django.setup()
from apps.accounts.models import User
from rest_framework_simplejwt.tokens import RefreshToken

def ensure_chrome():
    try:
        urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=1)
        return None
    except Exception:
        pass
    chrome_path = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
    import subprocess, time
    proc = subprocess.Popen(f'"{chrome_path}" --remote-debugging-port=9222 --remote-allow-origins=* --headless=new', shell=True)
    time.sleep(2)
    return proc

async def debug_menu():
    ensure_chrome()
    admin = User.objects.filter(is_superuser=True).first() or User.objects.filter(role='ADMIN').first()
    token = str(RefreshToken.for_user(admin).access_token)
    user_info = {
        'id': admin.id,
        'email': admin.email,
        'role': 'admin',
        'backendRole': 'SUPER_ADMIN',
        'is_superuser': True,
        'is_staff': True,
        'employeeCode': 'ADMIN',
        'branchId': None
    }
    res = urllib.request.urlopen('http://127.0.0.1:9222/json')
    targets = json.loads(res.read())
    page = next(t for t in targets if t.get('type') == 'page')
    async with websockets.connect(page['webSocketDebuggerUrl']) as ws:
        msg_id = 1
        async def send(method, params=None):
            nonlocal msg_id
            p = {'id': msg_id, 'method': method, 'params': params or {}}
            msg_id += 1
            await ws.send(json.dumps(p))
            while True:
                d = json.loads(await ws.recv())
                if d.get('id') == p['id']: return d.get('result', {})
        await send("Log.enable")
        await send("Console.enable")
        await send('Page.navigate', {'url': 'http://127.0.0.1:5173/admin/pos'})
        await asyncio.sleep(1.0)
        inject = f"""
            localStorage.setItem('foodie_token_admin', '{token}');
            sessionStorage.setItem('foodie_token_admin', '{token}');
            localStorage.setItem('foodie_staff_access', '{token}');
            sessionStorage.setItem('foodie_staff_access', '{token}');
            localStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_info)}, isAuthenticated: true }}));
            sessionStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_info)}, isAuthenticated: true }}));
            localStorage.setItem('foodie_admin_selected_branch', 'ALL');
            sessionStorage.setItem('foodie_admin_selected_branch', 'ALL');
            localStorage.setItem('foodie_public_branch', 'ALL');
            sessionStorage.setItem('foodie_public_branch', 'ALL');
        """
        await send('Runtime.evaluate', {'expression': inject})
        await asyncio.sleep(0.5)
        await send('Page.navigate', {'url': 'http://127.0.0.1:5173/admin/menus'})
        
        # Wait up to 10 seconds for card-header or body text
        h_count = 0
        for i in range(20):
            await asyncio.sleep(0.5)
            headers = await send('Runtime.evaluate', {'expression': "document.querySelectorAll('.card-header').length", 'returnByValue': True})
            h_count = headers.get('result', {}).get('value', 0)
            if h_count > 0:
                break
        
        body = await send('Runtime.evaluate', {'expression': 'document.body.innerText', 'returnByValue': True})
        text = body.get('result', {}).get('value', '')
        url = await send('Runtime.evaluate', {'expression': "window.location.href", 'returnByValue': True})
        print('MENU PAGE URL:', url.get('result', {}).get('value'))
        print('MENU PAGE HEADERS:', h_count)
        print('MENU PAGE BODY:', text[:500])

if __name__ == '__main__':
    asyncio.run(debug_menu())
