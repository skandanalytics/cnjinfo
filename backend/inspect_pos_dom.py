import urllib.request, json, asyncio, websockets

async def check():
    res = urllib.request.urlopen('http://127.0.0.1:9222/json')
    tabs = json.loads(res.read())
    ws_url = [t['webSocketDebuggerUrl'] for t in tabs if t.get('type') == 'page'][0]
    async with websockets.connect(ws_url) as ws:
        expr = """
        (() => {
            const el = document.querySelector('main') || document.body;
            return {
                text: el.innerText.slice(0, 1500),
                loading: !!document.querySelector('.spinner-border'),
                error: !!document.querySelector('.alert-danger'),
                selectedBranchStorage: localStorage.getItem('foodie_admin_selected_branch'),
            };
        })()
        """
        await ws.send(json.dumps({'id': 1, 'method': 'Runtime.evaluate', 'params': {'expression': expr, 'returnByValue': True}}))
        msg = await ws.recv()
        print('POS details:', msg)

asyncio.run(check())
