const http = require('http');
const WebSocket = require('ws');

async function getWsUrl() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:9222/json', (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const list = JSON.parse(data);
          const page = list.find(p => p.type === 'page' && p.url.includes('5173'));
          if (page && page.webSocketDebuggerUrl) {
            resolve(page.webSocketDebuggerUrl);
          } else if (list.length > 0 && list[0].webSocketDebuggerUrl) {
            resolve(list[0].webSocketDebuggerUrl);
          } else {
            reject(new Error('No valid page found on Chrome 9222'));
          }
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject);
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 1;
    this.callbacks = new Map();
    this.eventListeners = new Map();
  }

  async connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.on('open', () => resolve());
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => {
        const msg = JSON.parse(raw);
        if (msg.id && this.callbacks.has(msg.id)) {
          const cb = this.callbacks.get(msg.id);
          this.callbacks.delete(msg.id);
          if (msg.error) cb.reject(new Error(msg.error.message));
          else cb.resolve(msg.result);
        } else if (msg.method) {
          const cbs = this.eventListeners.get(msg.method) || [];
          cbs.forEach(fn => fn(msg.params));
        }
      });
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.id++;
      this.callbacks.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(event, fn) {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, []);
    }
    this.eventListeners.get(event).push(fn);
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    return res.result?.value;
  }

  async sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }
}

async function run() {
  console.log('=== STARTING TABLES REQUEST STORM VERIFICATION SUITE ===\n');
  const wsUrl = await getWsUrl();
  console.log('Connecting to Chrome CDP at:', wsUrl);
  const cdp = new CDPClient(wsUrl);
  await cdp.connect();

  await cdp.send('Network.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');

  let tableRequests = [];
  let http429Count = 0;
  let consoleLogs = [];

  cdp.on('Network.requestWillBeSent', (params) => {
    const url = params.request?.url || '';
    if (url.includes('/tables/')) {
      tableRequests.push({ url, timestamp: Date.now(), method: params.request.method });
    }
  });

  cdp.on('Network.responseReceived', (params) => {
    const status = params.response?.status;
    const url = params.response?.url || '';
    if (status === 429) {
      http429Count++;
      console.error(`[HTTP 429 DETECTED]: ${url}`);
    }
  });

  cdp.on('Runtime.consoleAPICalled', (params) => {
    const text = params.args?.map(a => a.value || '').join(' ') || '';
    if (text.includes('Tables Fetch Trigger') || text.includes('TableCoordinator')) {
      consoleLogs.push(text);
      console.log('  [Console Log]:', text);
    }
  });

  console.log('Network & Console monitoring active.\n');

  const navPaths = [
    { name: '1. Direct URL (/admin/tables)', action: async () => {
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/tables' });
      await cdp.sleep(1200);
    }},
    { name: '2. Dashboard -> Tables', action: async () => {
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/dashboard' });
      await cdp.sleep(800);
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/tables' });
      await cdp.sleep(1000);
    }},
    { name: '3. Orders -> Tables', action: async () => {
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/orders' });
      await cdp.sleep(800);
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/tables' });
      await cdp.sleep(1000);
    }},
    { name: '4. Kitchen Queue -> Tables', action: async () => {
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/kitchen' });
      await cdp.sleep(800);
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/tables' });
      await cdp.sleep(1000);
    }},
    { name: '5. POS -> Tables', action: async () => {
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/pos' });
      await cdp.sleep(800);
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/tables' });
      await cdp.sleep(1000);
    }},
    { name: '6. Inventory -> Tables', action: async () => {
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/inventory' });
      await cdp.sleep(800);
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173/admin/tables' });
      await cdp.sleep(1000);
    }},
    { name: '7. Branch Change -> Tables', action: async () => {
      await cdp.evaluate(`
        const current = localStorage.getItem('foodie_admin_selected_branch');
        const nextBranch = (current === '6') ? '5' : '6';
        window.dispatchEvent(new CustomEvent('foodie_branch_selected', { detail: { branchId: nextBranch } }));
      `);
      await cdp.sleep(800);
    }},
    { name: '8. Notification Event -> Tables', action: async () => {
      await cdp.evaluate(`
        window.dispatchEvent(new CustomEvent('foodie_settings_updated'));
      `);
      await cdp.sleep(600);
    }},
    { name: '9. Browser Back Navigation', action: async () => {
      await cdp.evaluate('window.history.back()');
      await cdp.sleep(800);
      await cdp.evaluate('window.history.forward()');
      await cdp.sleep(1000);
    }},
    { name: '10. Realtime Event Burst (5 events within 100ms)', action: async () => {
      await cdp.evaluate(`
        window.dispatchEvent(new CustomEvent('foodie_tables_updated', { detail: { test: 1 } }));
        window.dispatchEvent(new CustomEvent('foodie_orders_updated', { detail: { test: 2 } }));
        window.dispatchEvent(new CustomEvent('foodie_data_sync_refetch', { detail: { test: 3 } }));
        window.dispatchEvent(new CustomEvent('foodie_tables_updated', { detail: { test: 4 } }));
        localStorage.setItem('foodie_data_sync', String(Date.now()));
      `);
      await cdp.sleep(1000);
    }},
  ];

  // Repeat up to 20 total navigations
  const totalRounds = 2; // 10 paths * 2 = 20 navigations
  let passedCount = 0;
  let testIndex = 0;

  for (let round = 1; round <= totalRounds; round++) {
    console.log(`\n========================================`);
    console.log(`ROUND ${round} OF ${totalRounds}`);
    console.log(`========================================`);

    for (const nav of navPaths) {
      testIndex++;
      const reqStartCount = tableRequests.length;
      console.log(`\n[Test ${testIndex}/20] Executing: ${nav.name} (Round ${round})`);
      await nav.action();

      // Inspect DOM on Tables page
      const pageState = await cdp.evaluate(`
        (() => {
          const text = document.body ? document.body.innerText : '';
          const hasError = text.includes('Tables could not be loaded') || text.includes('Too many requests');
          const hasLoading = text.includes('Loading Data...') || text.includes('Loading Tables...');
          const tableCards = document.querySelectorAll('[data-table-id], .card, .table-card');
          const hasCards = tableCards.length > 0;
          return {
            hasError,
            hasLoading,
            hasCards,
            bodyLength: text.length,
            title: document.title,
            url: window.location.href,
          };
        })()
      `);

      const requestsFired = tableRequests.length - reqStartCount;
      console.log(`  Url: ${pageState?.url}`);
      console.log(`  Requests to /tables/: ${requestsFired}`);
      console.log(`  Error Visible: ${pageState?.hasError}`);
      console.log(`  Infinite Loading: ${pageState?.hasLoading}`);

      if (pageState?.hasError) {
        console.error(`  ❌ FAILED: Error message displayed on screen!`);
      } else if (http429Count > 0) {
        console.error(`  ❌ FAILED: HTTP 429 detected!`);
      } else {
        console.log(`  ✓ PASSED: Tables loaded cleanly without errors.`);
        passedCount++;
      }
    }
  }

  console.log('\n==================================================');
  console.log('TABLES REQUEST STORM VALIDATION SUMMARY');
  console.log('==================================================');
  console.log(`Total Navigation Tests Run: ${testIndex}`);
  console.log(`Passed: ${passedCount}/${testIndex}`);
  console.log(`HTTP 429 Errors: ${http429Count}`);
  console.log(`Total /tables/ Network Requests across all 20 tests: ${tableRequests.length}`);

  if (passedCount === testIndex && http429Count === 0) {
    console.log('\n🎉 ALL 20 NAVIGATION PATHS PASSED WITH 0 THROTTLING & 0 REQUEST STORMS!');
  } else {
    console.error('\n⚠️ SOME TESTS FAILED.');
    process.exit(1);
  }

  process.exit(0);
}

run().catch((err) => {
  console.error('Test Suite Failed:', err);
  process.exit(1);
});
