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
  console.log('FOODIE – TABLES MODULE STABILIZATION & UI REFINEMENT QA SUITE');
  console.log('======================================================================');

  const page = await ensureChrome();
  const cdp = new CDPClient(page.webSocketDebuggerUrl);
  await cdp.connect();

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  const setAuth = async (branch = 'ALL', role = 'SUPER_ADMIN') => {
    await cdp.evaluate(`(() => {
      const token = '${SUPER_ADMIN_TOKEN}';
      const user = {
        id: 1,
        name: '${role === 'SUPER_ADMIN' ? 'Super Admin' : 'Staff Member'}',
        role: '${role}',
        staffRole: '${role}',
        isSuperUser: ${role === 'SUPER_ADMIN'},
        is_superuser: ${role === 'SUPER_ADMIN'},
        branchId: ${branch === 'ALL' ? null : branch},
        branch_id: ${branch === 'ALL' ? null : branch},
        employee_code: '${role === 'SUPER_ADMIN' ? 'ADMIN' : 'STAFF'}'
      };
      sessionStorage.setItem('foodie_auth_admin', JSON.stringify({ token: token, user: user, isAuthenticated: true }));
      localStorage.setItem('foodie_auth_admin', JSON.stringify({ token: token, user: user, isAuthenticated: true }));
      sessionStorage.setItem('foodie_auth_staff', JSON.stringify({ token: token, user: user, isAuthenticated: true }));
      localStorage.setItem('foodie_auth_staff', JSON.stringify({ token: token, user: user, isAuthenticated: true }));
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
  await cdp.captureScreenshot('tables_stabilization_test1_no_errorboundary.png');

  // ------------------------------------------------------------------
  // TEST 2: Working Branch: Specific Branch Mode (Branch 50 fooooodi)
  // ------------------------------------------------------------------
  console.log('\n[TEST 2] Working Branch: Specific Branch Mode (Branch 50 fooooodi)');
  await setAuth('50');
  await cdp.navigate('http://127.0.0.1:5173/admin/tables');
  await cdp.sleep(1500);

  const test2Check = await cdp.evaluate(`(() => {
    const text = document.body.innerText;
    const hasErrorBoundary = text.includes('Something went wrong') || text.includes('ReferenceError');
    const tableCards = document.querySelectorAll('.table-card-admin');
    return {
      hasErrorBoundary,
      tableCardCount: tableCards.length
    };
  })()`);

  console.log('TEST 2 Result:', test2Check);
  const pass2 = !test2Check.hasErrorBoundary && test2Check.tableCardCount > 0;
  results.push({ name: 'TEST 2: Specific Branch Tables Render', pass: pass2 });
  await cdp.captureScreenshot('tables_stabilization_test2_specific_branch.png');

  // ------------------------------------------------------------------
  // TEST 3: Working Branch: All Branches Mode (ALL)
  // ------------------------------------------------------------------
  console.log('\n[TEST 3] Working Branch: All Branches Mode (ALL)');
  await setAuth('ALL');
  await cdp.navigate('http://127.0.0.1:5173/admin/tables');
  await cdp.sleep(1500);

  const test3Check = await cdp.evaluate(`(() => {
    const text = document.body.innerText;
    const hasErrorBoundary = text.includes('Something went wrong') || text.includes('ReferenceError');
    const tableCards = document.querySelectorAll('.table-card-admin');
    const branchHeaders = Array.from(document.querySelectorAll('h6')).map(h => h.textContent.trim());
    return {
      hasErrorBoundary,
      tableCardCount: tableCards.length,
      branchHeaders: branchHeaders
    };
  })()`);

  console.log('TEST 3 Result:', test3Check);
  const pass3 = !test3Check.hasErrorBoundary && test3Check.tableCardCount > 0 && test3Check.branchHeaders.length > 0;
  results.push({ name: 'TEST 3: All Branches Mode Tables Render with Branch Groups', pass: pass3 });
  await cdp.captureScreenshot('tables_stabilization_test3_all_branches.png');

  // ------------------------------------------------------------------
  // TEST 4: Branch Section Spacing (32px between groups, 16px between title and grid)
  // ------------------------------------------------------------------
  console.log('\n[TEST 4] Branch Section Spacing Verification');
  const spacingCheck = await cdp.evaluate(`(() => {
    const groups = Array.from(document.querySelectorAll('.tables-grid')).map(grid => grid.parentElement);
    const branchTitles = Array.from(document.querySelectorAll('h6')).filter(h => h.parentElement && h.parentElement.querySelector('.tables-grid'));
    
    let groupMarginBottom = null;
    if (groups.length > 0) {
      groupMarginBottom = window.getComputedStyle(groups[0]).marginBottom;
    }
    let titleMarginBottom = null;
    if (branchTitles.length > 0) {
      titleMarginBottom = window.getComputedStyle(branchTitles[0]).marginBottom;
    }

    return {
      groupMarginBottom,
      titleMarginBottom,
      groupsCount: groups.length,
      titlesCount: branchTitles.length
    };
  })()`);

  console.log('TEST 4 Spacing Result:', spacingCheck);
  const pass4 = spacingCheck.groupMarginBottom === '32px' && spacingCheck.titleMarginBottom === '16px';
  results.push({ name: 'TEST 4: Branch Section Spacing (32px group gap, 16px title gap)', pass: pass4 });

  // ------------------------------------------------------------------
  // TEST 5: Available Table Card UI Verification
  // ------------------------------------------------------------------
  console.log('\n[TEST 5] Available Table Card UI Verification');
  const availableCardCheck = await cdp.evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('.table-card-admin'));
    // Find an available card: background is #F0FDF4 / rgb(240, 253, 244) or has QR button
    const availableCard = cards.find(c => Boolean(c.querySelector('.table-qr-btn')));
    if (!availableCard) return { found: false };

    const seatsBadge = availableCard.querySelector('.badge');
    const qrBtn = availableCard.querySelector('.table-qr-btn');
    const statusDot = availableCard.querySelector('.status-dot');
    const editBtn = availableCard.querySelector('.table-edit-btn');
    const viewBtn = availableCard.querySelector('.table-view-btn');
    const deleteBtn = availableCard.querySelector('.table-delete-btn');
    const cardText = availableCard.innerText;

    return {
      found: true,
      hasSeats: Boolean(seatsBadge && seatsBadge.textContent.includes('Seats')),
      seatsText: seatsBadge ? seatsBadge.textContent.trim() : null,
      hasQR: Boolean(qrBtn),
      hasStatusDot: Boolean(statusDot && statusDot.textContent.includes('●')),
      hasEditBtn: Boolean(editBtn),
      hasViewBtn: Boolean(viewBtn),
      hasDeleteBtn: Boolean(deleteBtn),
      containsOccupiedWord: cardText.includes('Occupied'),
      cardHeight: window.getComputedStyle(availableCard).height,
      minHeight: window.getComputedStyle(availableCard).minHeight
    };
  })()`);

  console.log('TEST 5 Available Card Result:', availableCardCheck);
  const pass5 = availableCardCheck.found &&
    availableCardCheck.hasSeats &&
    availableCardCheck.hasQR &&
    availableCardCheck.hasStatusDot &&
    availableCardCheck.hasEditBtn &&
    availableCardCheck.hasViewBtn &&
    availableCardCheck.hasDeleteBtn &&
    !availableCardCheck.containsOccupiedWord;
  results.push({ name: 'TEST 5: Available Table Card UI Structure & Status Dot', pass: pass5 });

  // ------------------------------------------------------------------
  // TEST 6: Occupied Table Card UI Verification (No "Occupied" text, Order # Badge)
  // ------------------------------------------------------------------
  console.log('\n[TEST 6] Occupied Table Card UI Verification');
  const occupiedCardCheck = await cdp.evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('.table-card-admin'));
    // Find occupied card: has Order Again button or bg is red or no QR button and has order badge
    const occupiedCard = cards.find(c => {
      const isRedBg = window.getComputedStyle(c).backgroundColor === 'rgb(254, 242, 242)';
      const hasOrderAgain = Boolean(c.querySelector('.table-order-again-btn'));
      const hasOrderBadge = Boolean(c.querySelector('.bg-danger-subtle'));
      return isRedBg || hasOrderAgain || hasOrderBadge;
    });

    if (!occupiedCard) return { found: false };

    const seatsBadge = occupiedCard.querySelector('.badge');
    const qrBtn = occupiedCard.querySelector('.table-qr-btn');
    const orderBadge = occupiedCard.querySelector('.bg-danger-subtle');
    const orderAgainBtn = occupiedCard.querySelector('.table-order-again-btn');
    const viewBtn = occupiedCard.querySelector('.table-view-btn');
    const cardText = occupiedCard.innerText;
    
    // Check separation between table number and order number badge
    let orderBadgeMarginTop = null;
    if (orderBadge) {
      orderBadgeMarginTop = window.getComputedStyle(orderBadge).marginTop;
    }

    // Check that cardText does NOT contain the word "Occupied"
    const containsOccupiedText = cardText.toLowerCase().includes('occupied');

    return {
      found: true,
      hasSeats: Boolean(seatsBadge && seatsBadge.textContent.includes('Seats')),
      hasNoQR: qrBtn === null,
      hasOrderBadge: Boolean(orderBadge && orderBadge.textContent.includes('Order #')),
      orderBadgeText: orderBadge ? orderBadge.textContent.trim() : null,
      orderBadgeMarginTop,
      containsOccupiedText,
      hasViewBtn: Boolean(viewBtn),
      hasOrderAgainBtn: Boolean(orderAgainBtn),
      cardHeight: window.getComputedStyle(occupiedCard).height
    };
  })()`);

  console.log('TEST 6 Occupied Card Result:', occupiedCardCheck);
  const pass6 = occupiedCardCheck.found &&
    occupiedCardCheck.hasSeats &&
    occupiedCardCheck.hasNoQR &&
    occupiedCardCheck.hasOrderBadge &&
    !occupiedCardCheck.containsOccupiedText &&
    occupiedCardCheck.orderBadgeMarginTop === '8px';
  results.push({ name: 'TEST 6: Occupied Card (No "Occupied" text, Order # Badge, 8px margin)', pass: pass6 });

  // ------------------------------------------------------------------
  // TEST 7: Select Table -> Navigates to POS / Take Order
  // ------------------------------------------------------------------
  console.log('\n[TEST 7] Select Table -> Navigates to POS / Take Order');
  await setAuth('50');
  await cdp.navigate('http://127.0.0.1:5173/admin/tables');
  await cdp.sleep(1500);

  const clickNav = await cdp.evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('.table-card-admin'));
    const availableCard = cards.find(c => Boolean(c.querySelector('.table-qr-btn'))) || cards[0];
    if (availableCard) {
      availableCard.click();
      return true;
    }
    return false;
  })()`);
  await cdp.sleep(2000);

  const test7Check = await cdp.evaluate(`(() => {
    return {
      url: window.location.href,
      isPosPath: window.location.pathname.includes('/admin/pos'),
      hasPosTitle: document.body.innerText.includes('Take Order')
    };
  })()`);

  console.log('TEST 7 Result:', test7Check);
  const pass7 = test7Check.isPosPath && test7Check.hasPosTitle;
  results.push({ name: 'TEST 7: Select Table Navigates to Take Order Screen', pass: pass7 });
  await cdp.captureScreenshot('tables_stabilization_test7_pos_navigation.png');

  // ------------------------------------------------------------------
  // TEST 8: Zero Console ReferenceErrors and TypeErrors
  // ------------------------------------------------------------------
  console.log('\n[TEST 8] Console Zero ReferenceErrors and TypeErrors');
  const criticalErrors = cdp.exceptions.filter(e => 
    e.includes('ReferenceError') || 
    e.includes('TypeError') || 
    e.includes('isAllBranchesMode')
  );
  console.log('Observed Critical Exceptions:', criticalErrors);
  const pass8 = criticalErrors.length === 0;
  results.push({ name: 'TEST 8: Zero Console ReferenceErrors & TypeErrors', pass: pass8 });

  // ------------------------------------------------------------------
  // SUMMARY
  // ------------------------------------------------------------------
  console.log('\n======================================================================');
  console.log('FINAL TEST RESULTS SUMMARY');
  console.log('======================================================================');
  let allPass = true;
  for (const r of results) {
    const mark = r.pass ? '✓ PASS' : '✗ FAIL';
    if (!r.pass) allPass = false;
    console.log(`${mark}: ${r.name}`);
  }
  console.log(`\nOverall Status: ${allPass ? 'ALL TESTS PASSED (100%)' : 'SOME TESTS FAILED'}`);

  cdp.close();
  if (!allPass) process.exit(1);
}

run().catch(err => {
  console.error('Test Suite Error:', err);
  process.exit(1);
});
