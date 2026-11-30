import asyncio
import json
import urllib.request
import websockets
import django
import os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
django.setup()

from apps.accounts.models import User
from rest_framework_simplejwt.tokens import RefreshToken

CDP_HTTP = "http://127.0.0.1:9222"
BASE_URL = "http://127.0.0.1:5173"

os.environ["DJANGO_ALLOW_ASYNC_UNSAFE"] = "true"

def get_admin_auth():
    admin_user = User.objects.filter(is_superuser=True).first() or User.objects.filter(role="ADMIN").first()
    token = str(RefreshToken.for_user(admin_user).access_token)
    user_info = {
        "id": admin_user.id,
        "email": admin_user.email,
        "role": getattr(admin_user, "role", "ADMIN"),
        "is_superuser": admin_user.is_superuser,
        "is_staff": admin_user.is_staff,
    }
    return token, user_info

async def main():
    token, user_info = get_admin_auth()

    try:
        urllib.request.urlopen(f"{CDP_HTTP}/json/version", timeout=1)
    except Exception:
        import subprocess
        chrome_path = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
        cmd = f'"{chrome_path}" --remote-debugging-port=9222 --remote-allow-origins=* --headless=new'
        subprocess.Popen(cmd, shell=True)
        await asyncio.sleep(2)

    res = urllib.request.urlopen(f"{CDP_HTTP}/json")
    targets = json.loads(res.read())
    page = next((t for t in targets if t.get('type') == 'page'), targets[0])
    
    async with websockets.connect(page['webSocketDebuggerUrl']) as ws:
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

        await send("Page.navigate", {"url": f"{BASE_URL}/admin/pos"})
        await asyncio.sleep(1.0)
        inject_script = f"""
            (() => {{
                localStorage.setItem('foodie_token_admin', '{token}');
                localStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_info)} }}));
                sessionStorage.setItem('foodie_auth_admin', JSON.stringify({{ token: '{token}', user: {json.dumps(user_info)} }}));
                localStorage.setItem('foodie_admin_selected_branch', 'ALL');
                sessionStorage.setItem('foodie_admin_selected_branch', 'ALL');
                return true;
            }})()
        """
        await send("Runtime.evaluate", {"expression": inject_script})
        await send("Page.navigate", {"url": f"{BASE_URL}/admin/pos"})
        await asyncio.sleep(2.0)

        eval_res = await send("Runtime.evaluate", {
            "expression": """
                (() => {
                    const btns = Array.from(document.querySelectorAll('[role="button"]'));
                    const allButtons = Array.from(document.querySelectorAll('button')).map(b => b.innerText.trim());
                    const roleButtons = btns.map(b => ({
                        tabindex: b.getAttribute('tabindex'),
                        className: b.className,
                        text: b.innerText.trim().slice(0, 30)
                    }));
                    return {
                        url: window.location.href,
                        title: document.title,
                        bodySnippet: document.body.innerText.slice(0, 300),
                        roleButtons,
                        buttonCount: allButtons.length
                    };
                })()
            """,
            "returnByValue": True
        })
        print(json.dumps(eval_res.get("result", {}).get("value", {}), indent=2))

if __name__ == '__main__':
    asyncio.run(main())
