import urllib.request
import json
import time

def check_chrome():
    try:
        with urllib.request.urlopen('http://127.0.0.1:9222/json') as resp:
            tabs = json.loads(resp.read().decode())
            print(f'Chrome port 9222 is active with {len(tabs)} tabs:')
            for t in tabs:
                print(f" - [{t.get('type')}] {t.get('title')}: {t.get('url')}")
            return tabs
    except Exception as e:
        print('Failed to reach Chrome port 9222:', e)
        return []

if __name__ == '__main__':
    check_chrome()
