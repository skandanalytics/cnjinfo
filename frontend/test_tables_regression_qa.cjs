const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ARTIFACT_DIR = 'C:\\Users\\ybali\\.gemini\\antigravity\\brain\\154aed55-04f1-4932-a9d9-2d4438bf2713\\screenshots';
if (!fs.existsSync(ARTIFACT_DIR)) {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
}

const SUPER_ADMIN_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0b2tlbl90eXBlIjoiYWNjZXNzIiwiZXhwIjoxNzk2MDY4MDQ1LCJpYXQiOjE3OTYwMzkyNDUsImp0aSI6IjA2NGYyNmY1MjVhODQ2MTk4YTNkOWU2NDc0NzkxNDM0IiwidXNlcl9pZCI6IjEifQ.290Dtu91XjPAQ9DOzbUrv1f-Fu-y-L6cYW4vCVTWqlw';

async function getPageTarget() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:9222/json/list', (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const list = JSON.parse(data);
          const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl) || list.find(t => t.webSocketDebuggerUrl);
          if (!page) reject(new Error('No inspectable page found in Chrome'));
          else resolve(page);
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
    this.pending = new Map();
    this.consoleErrors = [];
    this.exceptions = [];
  }

  async connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (err) => reject(err);
      this.ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.method === 'Runtime.consoleAPICalled') {
          if (msg.params.type === 'error') {
            const text = msg.params.args.map(a => a.value || a.description || '').join(' ');
            this.consoleErrors.push(text);
          }
        }
        if (msg.method === 'Runtime.exceptionThrown') {
          const desc = msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || 'Unknown Exception';
          this.exceptions.push(desc);
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        }
      };
    });
  }

  async send(method, params = {}) {
    const id = this.id++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 768,
      fitWindow: false
    });
    await this.sleep(400);
  }

  async navigate(url) {
    await this.send('Page.navigate', { url });
    await this.sleep(1500);
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    return res.result ? res.result.value : null;
  }

  async captureScreenshot(filename) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const fullPath = path.join(ARTIFACT_DIR, filename);
    fs.writeFileSync(fullPath, Buffer.from(data, 'base64'));
    console.log(`  [Screenshot Saved] -> ${fullPath}`);
    return fullPath;
  }

  sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function ensureChrome() {
  try {
    return await getPageTarget();
  } catch (e) {
    console.log('Launching visible Chrome on port 9222...');
    const chromeProc = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
      '--remote-debugging-port=9222',
      '--user-data-dir=C:\\Users\\ybali\\.chrome_debug_test',
      '--no-first-run',
      '--no-default-browser-check',
      'http://127.0.0.1:5173/admin/dashboard'
    ], { detached: true, stdio: 'ignore' });
    chromeProc.unref();

    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 600));
      try {
        const page = await getPageTarget();
        console.log('Visible Chrome connected!');
        return page;
      } catch (err) {}
    }
    throw new Error('Chrome did not respond on port 9222 within timeout');
  }
}

async function run() {
  console.log('======================================================================');
  console.log('FOODIE – TABLES PAGE REGRESSION & REFERENCE ERROR QA SUITE');
  console.log('======================================================================');

  const page = await ensureChrome();
  const cdp = new CDPClient(page.webSocketDebuggerUrl);
  await cdp.connect();

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  const setAuth = async (branch = 'ALL') => {
    await cdp.evaluate(`(() => {
      const token = '${SUPER_ADMIN_TOKEN}';
      const superAdminUser = {
        id: 1,
        name: 'Super Admin',
        role: 'SUPER_ADMIN',
        staffRole: 'SUPER_ADMIN',
        isSuperUser: true,
        is_superuser: true,
        branchId: null,
        branch_id: null,
        employee_code: 'ADMIN'
      };
      sessionStorage.setItem('foodie_auth_admin', JSON.stringify({ token: token, user: superAdminUser, isAuthenticated: true }));
      localStorage.setItem('foodie_auth_admin', JSON.stringify({ token: token, user: superAdminUser, isAuthenticated: true }));
      sessionStorage.setItem('foodie_auth_staff', JSON.stringify({ token: token, user: superAdminUser, isAuthenticated: true }));
      localStorage.setItem('foodie_auth_staff', JSON.stringify({ token: token, user: superAdminUser, isAuthenticated: true }));
      sessionStorage.setItem('foodie_staff_access', token);
      localStorage.setItem('foodie_staff_access', token);
      sessionStorage.setItem('foodie_token_admin', token);
      localStorage.setItem('foodie_token_admin', token);
      sessionStorage.setItem('foodie_token_staff', token);
      localStorage.setItem('foodie_token_staff', token);
      localStorage.setItem('foodie_admin_selected_branch', '${branch}');
      sessionStorage.setItem('foodie_admin_selected_branch', '${branch}');
      localStorage.setItem('working_branch_id', '${branch}');
      sessionStorage.setItem('working_branch_id', '${branch}');
    })()`);
  };

  const results = [];

  // ------------------------------------------------------------------
  // TEST 1: Open /admin/tables -> No ErrorBoundary, Page Loads
  // ------------------------------------------------------------------
  console.log('\n[TEST 1] Open /admin/tables & ErrorBoundary Check');
  await cdp.setViewport(1366, 768);
  await cdp.navigate('http://127.0.0.1:5173/admin/tables');
  await setAuth('ALL');
  await cdp.navigate('http://127.0.0.1:5173/admin/tables');
  await cdp.sleep(1500);

  const test1Check = await cdp.evaluate(`(() => {
    const text = document.body.innerText;
    const hasErrorBoundary = text.includes('Something went wrong') || text.includes('ReferenceError') || text.includes('ErrorBoundary');
    const hasTablesPage = text.includes('Tables') || text.includes('Total Tables') || text.includes('Available');
    const tableCards = document.querySelectorAll('.table-card-admin, .card');
    return {
      hasErrorBoundary,
      hasTablesPage,
      tableCardCount: tableCards.length,
      currentUrl: window.location.href
    };
  })()`);

  console.log('TEST 1 Result:', test1Check);
  const pass1 = !test1Check.hasErrorBoundary && test1Check.hasTablesPage && test1Check.tableCardCount > 0;
  results.push({ name: 'TEST 1: Page Loads & No ErrorBoundary', pass: pass1 });
  await cdp.captureScreenshot('tables_page_test1_no_errorboundary.png');

  // ------------------------------------------------------------------
  // TEST 2: Working Branch: Specific Branch (e.g. branch 50 fooooodi)
  // ------------------------------------------------------------------
  console.log('\n[TEST 2] Working Branch: Specific Branch (Branch 50 fooooodi)');
  await setAuth('50');
  await cdp.navigate('http://127.0.0.1:5173/admin/tables');
  await cdp.sleep(1500);

  const test2Check = await cdp.evaluate(`(() => {
    const text = document.body.innerText;
    const hasErrorBoundary = text.includes('Something went wrong') || text.includes('ReferenceError');
    const tableCards = document.querySelectorAll('.table-card-admin, .card');
    return {
      hasErrorBoundary,
      tableCardCount: tableCards.length,
      pageTextSnippet: text.slice(0, 100).replace(/\\n/g, ' ')
    };
  })()`);

  console.log('TEST 2 Result:', test2Check);
  const pass2 = !test2Check.hasErrorBoundary && test2Check.tableCardCount > 0;
  results.push({ name: 'TEST 2: Working Branch Specific Branch Tables Load', pass: pass2 });
  await cdp.captureScreenshot('tables_page_test2_specific_branch.png');

  // ------------------------------------------------------------------
  // TEST 3: Working Branch: All Branches
  // ------------------------------------------------------------------
  console.log('\n[TEST 3] Working Branch: All Branches (ALL)');
  await setAuth('ALL');
  await cdp.navigate('http://127.0.0.1:5173/admin/tables');
  await cdp.sleep(1500);

  const test3Check = await cdp.evaluate(`(() => {
    const text = document.body.innerText;
    const hasErrorBoundary = text.includes('Something went wrong') || text.includes('ReferenceError');
    const tableCards = document.querySelectorAll('.table-card-admin, .card');
    const branchHeaders = Array.from(document.querySelectorAll('h6')).map(h => h.textContent.trim());
    return {
      hasErrorBoundary,
      tableCardCount: tableCards.length,
      branchHeaders: branchHeaders
    };
  })()`);

  console.log('TEST 3 Result:', test3Check);
  const pass3 = !test3Check.hasErrorBoundary && test3Check.tableCardCount > 0 && test3Check.branchHeaders.length > 0;
  results.push({ name: 'TEST 3: Working Branch All Branches Tables Load with Headings', pass: pass3 });
  await cdp.captureScreenshot('tables_page_test3_all_branches.png');

  // ------------------------------------------------------------------
  // TEST 4: Select Table -> Take Order Navigation Works
  // ------------------------------------------------------------------
  console.log('\n[TEST 4] Select Table -> Take Order Navigation Verification');
  // Use Branch 50 (fooooodi) which has dishes configured
  await setAuth('50');
  await cdp.navigate('http://127.0.0.1:5173/admin/tables');
  await cdp.sleep(1500);

  const clickResult = await cdp.evaluate(`(() => {
    // Find an available table card in branch fooooodi
    const cards = Array.from(document.querySelectorAll('.table-card-admin, .card'));
    const targetCard = cards.find(c => c.textContent.includes('T01') || c.textContent.includes('1')) || cards[0];
    if (targetCard) {
      targetCard.click();
      return true;
    }
    return false;
  })()`);
  await cdp.sleep(2000);

  const test4Check = await cdp.evaluate(`(() => {
    return {
      url: window.location.href,
      isPosPath: window.location.pathname.includes('/admin/pos'),
      hasPosTitle: document.body.innerText.includes('Take Order'),
      hasHeaderIcon: Boolean(document.querySelector('h4 .take-order-icon'))
    };
  })()`);

  console.log('TEST 4 Result:', test4Check);
  const pass4 = test4Check.isPosPath && test4Check.hasPosTitle;
  results.push({ name: 'TEST 4: Select Table Navigates to Take Order / POS', pass: pass4 });
  await cdp.captureScreenshot('tables_page_test4_navigated_pos.png');

  // ------------------------------------------------------------------
  // TEST 5: Console Errors & ReferenceError Verification
  // ------------------------------------------------------------------
  console.log('\n[TEST 5] Console Error & ReferenceError Verification');
  const referenceErrors = cdp.exceptions.filter(e => e.includes('ReferenceError') || e.includes('isAllBranchesMode'));
  console.log('Observed Exceptions count:', cdp.exceptions.length);
  console.log('Observed ReferenceErrors:', referenceErrors);
  const pass5 = referenceErrors.length === 0;
  results.push({ name: 'TEST 5: Console Zero ReferenceErrors', pass: pass5 });

  console.log('\n======================================================================');
  console.log('REGRESSION TEST RESULTS SUMMARY');
  console.log('======================================================================');
  let allPass = true;
  for (const r of results) {
    const mark = r.pass ? '✓ PASS' : '✗ FAIL';
    if (!r.pass) allPass = false;
    console.log(`${mark}: ${r.name}`);
  }
  console.log(`\nOverall Status: ${allPass ? 'ALL TESTS PASSED (100%)' : 'SOME TESTS FAILED'}`);

  cdp.close();
}

run().catch(err => {
  console.error('Test Suite Error:', err);
  process.exit(1);
});
