const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ARTIFACT_DIR = 'C:\\Users\\ybali\\.gemini\\antigravity\\brain\\154aed55-04f1-4932-a9d9-2d4438bf2713\\screenshots';
if (!fs.existsSync(ARTIFACT_DIR)) {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
}

const SUPER_ADMIN_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0b2tlbl90eXBlIjoiYWNjZXNzIiwiZXhwIjoxNzk2MDY4MDQ1LCJpYXQiOjE3OTYwMzkyNDUsImp0aSI6IjA2NGYyNmY1MjVhODQ2MTk4YTNkOWU2NDc0NzkxNDM0IiwidXNlcl9pZCI6IjEifQ.290Dtu91XjPAQ9DOzbUrv1f-Fu-y-L6cYW4vCVTWqlw';
const STAFF_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0b2tlbl90eXBlIjoiYWNjZXNzIiwiZXhwIjoxNzk2MDY4MDQ1LCJpYXQiOjE3OTYwMzkyNDUsImp0aSI6ImNlYmQ5ZGNiMWYxNzQ5YmQ5ZGQ3ZmZlMDY3OWZjZTc3IiwidXNlcl9pZCI6IjQ1OSJ9.cK9NMYhDQaUnfxzhuS5oW8_nvaFFqk_ceB0zzSP68y0';
const CUSTOMER_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0b2tlbl90eXBlIjoiYWNjZXNzIiwiZXhwIjoxNzk2MDY4NTg1LCJpYXQiOjE3OTYwMzk3ODUsImp0aSI6IjVjODc3ZmE4MDEwZjQxODlhZjk5NzcwMWFlODRmYjc1IiwidXNlcl9pZCI6IjUzOCJ9.HR07jMBjgQVGaupEkIDKOAQl_OO7Bn_FEXILg8Ev4io';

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
    this.consoleLogs = [];
  }

  async connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (err) => reject(err);
      this.ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.method === 'Runtime.consoleAPICalled') {
          const text = msg.params.args.map(a => a.value || a.description || '').join(' ');
          this.consoleLogs.push({ type: msg.params.type, text });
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
    console.log('Launching visible Chrome with remote debugging on port 9222...');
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
        console.log('Visible Chrome connected successfully!');
        return page;
      } catch (err) {}
    }
    throw new Error('Chrome did not respond on port 9222 within timeout');
  }
}

async function run() {
  console.log('======================================================================');
  console.log('FOODIE – TAKE ORDER & ORDER AGAIN ICON QA SUITE');
  console.log('======================================================================');

  const page = await ensureChrome();
  console.log('Connected to visible Chrome tab:', page.title, page.url);
  const cdp = new CDPClient(page.webSocketDebuggerUrl);
  await cdp.connect();

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  const testResults = [];

  // Helper to set Admin Auth
  const setAdminAuth = async () => {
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
      localStorage.setItem('foodie_admin_selected_branch', 'ALL');
      sessionStorage.setItem('foodie_admin_selected_branch', 'ALL');
      localStorage.setItem('working_branch_id', 'ALL');
      sessionStorage.setItem('working_branch_id', 'ALL');
    })()`);
  };

  // Helper to set Employee Auth
  const setEmployeeAuth = async () => {
    await cdp.evaluate(`(() => {
      const token = '${STAFF_TOKEN}';
      const employeeUser = {
        id: 459,
        name: 'Staff Waiter',
        role: 'employee',
        staffRole: 'STAFF',
        isSuperUser: false,
        is_superuser: false,
        branchId: 52,
        branch_id: 52,
        employee_code: 'EMP0459',
        employee: { id: 459, role: 'STAFF', branch: 52 }
      };
      sessionStorage.setItem('foodie_auth_employee', JSON.stringify({ token: token, user: employeeUser, isAuthenticated: true }));
      localStorage.setItem('foodie_auth_employee', JSON.stringify({ token: token, user: employeeUser, isAuthenticated: true }));
      sessionStorage.setItem('foodie_auth_staff', JSON.stringify({ token: token, user: employeeUser, isAuthenticated: true }));
      localStorage.setItem('foodie_auth_staff', JSON.stringify({ token: token, user: employeeUser, isAuthenticated: true }));
      sessionStorage.setItem('foodie_staff_access', token);
      localStorage.setItem('foodie_staff_access', token);
      sessionStorage.setItem('foodie_token_employee', token);
      localStorage.setItem('foodie_token_employee', token);
      sessionStorage.setItem('foodie_token_staff', token);
      localStorage.setItem('foodie_token_staff', token);
      localStorage.setItem('foodie_admin_selected_branch', '52');
      sessionStorage.setItem('foodie_admin_selected_branch', '52');
      localStorage.setItem('working_branch_id', '52');
      sessionStorage.setItem('working_branch_id', '52');
    })()`);
  };

  // ------------------------------------------------------------------
  // TEST 1: Admin Sidebar (1366px desktop)
  // ------------------------------------------------------------------
  console.log('\n[TEST 1] Admin Sidebar Take Order Icon Verification');
  await cdp.setViewport(1366, 768);
  await cdp.navigate('http://127.0.0.1:5173/admin/dashboard');
  await setAdminAuth();
  await cdp.navigate('http://127.0.0.1:5173/admin/dashboard');
  await cdp.sleep(1200);

  const adminSidebarCheck = await cdp.evaluate(`(() => {
    const takeOrderLink = Array.from(document.querySelectorAll('.sidebar-link')).find(l => l.textContent.includes('Take Order'));
    if (!takeOrderLink) return { found: false, links: Array.from(document.querySelectorAll('.sidebar-link')).map(a => a.textContent.trim()) };
    const icon = takeOrderLink.querySelector('.take-order-icon');
    const mask = icon ? window.getComputedStyle(icon).maskImage || window.getComputedStyle(icon).webkitMaskImage : '';
    return {
      found: true,
      hasIconClass: Boolean(icon),
      hasDataUriMask: mask.includes('data:image/png;base64') || mask.includes('take-order-icon'),
      iconWidth: icon ? icon.offsetWidth : 0,
      iconHeight: icon ? icon.offsetHeight : 0
    };
  })()`);

  console.log('Admin Sidebar Check:', adminSidebarCheck);
  const pass1 = adminSidebarCheck.found && adminSidebarCheck.hasIconClass && adminSidebarCheck.iconWidth > 0;
  testResults.push({ name: 'TEST 1: Admin Sidebar Take Order Icon', pass: pass1 });
  await cdp.captureScreenshot('admin_sidebar_take_order_1366.png');

  // ------------------------------------------------------------------
  // TEST 2: Employee Sidebar & Employee Dashboard (1366px desktop)
  // ------------------------------------------------------------------
  console.log('\n[TEST 2] Employee Sidebar & Dashboard Take Order Icon Verification');
  await setEmployeeAuth();
  await cdp.navigate('http://127.0.0.1:5173/employee/dashboard');
  await cdp.sleep(1200);

  const employeeCheck = await cdp.evaluate(`(() => {
    const takeOrderLink = Array.from(document.querySelectorAll('.sidebar-link')).find(l => l.textContent.includes('Take Order'));
    const sidebarIcon = takeOrderLink ? takeOrderLink.querySelector('.take-order-icon') : null;
    const dashBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Take Order'));
    const dashIcon = dashBtn ? dashBtn.querySelector('.take-order-icon') : null;
    return {
      sidebarLinkFound: Boolean(takeOrderLink),
      sidebarHasIcon: Boolean(sidebarIcon),
      dashBtnFound: Boolean(dashBtn),
      dashBtnHasIcon: Boolean(dashIcon),
      sidebarIconSize: sidebarIcon ? { w: sidebarIcon.offsetWidth, h: sidebarIcon.offsetHeight } : null,
      dashIconSize: dashIcon ? { w: dashIcon.offsetWidth, h: dashIcon.offsetHeight } : null
    };
  })()`);

  console.log('Employee Sidebar & Dashboard Check:', employeeCheck);
  const pass2 = employeeCheck.sidebarHasIcon && employeeCheck.dashBtnHasIcon;
  testResults.push({ name: 'TEST 2: Employee Sidebar & Dashboard Take Order Icon', pass: pass2 });
  await cdp.captureScreenshot('employee_sidebar_dashboard_take_order_1366.png');

  // ------------------------------------------------------------------
  // TEST 3: Customer Order History
  // ------------------------------------------------------------------
  console.log('\n[TEST 3] Customer Order History Order Again Icon Verification');
  await cdp.navigate('http://127.0.0.1:5173/customer/orders');
  await cdp.evaluate(`(() => {
    localStorage.setItem('customer_mobile', '9876543210');
    sessionStorage.setItem('customer_mobile', '9876543210');
    localStorage.setItem('foodie_customer_phone', '9876543210');
    sessionStorage.setItem('foodie_customer_phone', '9876543210');
  })()`);
  await cdp.navigate('http://127.0.0.1:5173/customer/orders');
  await cdp.sleep(1500);

  const historyCheck = await cdp.evaluate(`(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    const orderAgainBtn = buttons.find(b => b.textContent.includes('Order Again'));
    const icon = orderAgainBtn ? orderAgainBtn.querySelector('.take-order-icon') : null;
    return {
      orderAgainBtnFound: Boolean(orderAgainBtn),
      hasIcon: Boolean(icon),
      iconSize: icon ? { w: icon.offsetWidth, h: icon.offsetHeight } : null,
      totalButtons: buttons.length
    };
  })()`);
  console.log('Customer Order History Check:', historyCheck);
  const pass3 = historyCheck.orderAgainBtnFound && historyCheck.hasIcon;
  testResults.push({ name: 'TEST 3: Customer Order History Order Again Icon', pass: pass3 });
  await cdp.captureScreenshot('customer_order_history_1366.png');

  // ------------------------------------------------------------------
  // TEST 4: Customer Order Tracking (with Order 1141 active unpaid)
  // ------------------------------------------------------------------
  console.log('\n[TEST 4] Customer Order Tracking Order Again Icon Verification');
  await cdp.navigate('http://127.0.0.1:5173/customer/orders');
  await cdp.evaluate(`(() => {
    localStorage.setItem('foodie_token_customer', '${CUSTOMER_TOKEN}');
    sessionStorage.setItem('foodie_token_customer', '${CUSTOMER_TOKEN}');
    localStorage.setItem('customer_mobile', '9876543210');
    sessionStorage.setItem('customer_mobile', '9876543210');
    localStorage.setItem('foodie_customer_phone', '9876543210');
    sessionStorage.setItem('foodie_customer_phone', '9876543210');
  })()`);
  await cdp.navigate('http://127.0.0.1:5173/customer/order-tracking/1141');
  await cdp.sleep(2000);

  const trackingCheck = await cdp.evaluate(`(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    const orderAgainBtn = buttons.find(b => b.textContent.includes('Order Again'));
    const icon = orderAgainBtn ? orderAgainBtn.querySelector('.take-order-icon') : null;
    return {
      orderAgainBtnFound: Boolean(orderAgainBtn),
      hasIcon: Boolean(icon),
      iconSize: icon ? { w: icon.offsetWidth, h: icon.offsetHeight } : null
    };
  })()`);
  console.log('Customer Order Tracking Check:', trackingCheck);
  const pass4 = trackingCheck.orderAgainBtnFound && trackingCheck.hasIcon;
  testResults.push({ name: 'TEST 4: Customer Order Tracking Order Again Icon', pass: pass4 });
  await cdp.captureScreenshot('customer_order_tracking_1366.png');

  // ------------------------------------------------------------------
  // TEST 5: Click Take Order Navigation
  // ------------------------------------------------------------------
  console.log('\n[TEST 5] Click Take Order Navigation Verification');
  await setAdminAuth();
  await cdp.navigate('http://127.0.0.1:5173/admin/dashboard');
  await cdp.sleep(1000);

  // Click Take Order in sidebar
  await cdp.evaluate(`(() => {
    const takeOrderLink = Array.from(document.querySelectorAll('.sidebar-link')).find(l => l.textContent.includes('Take Order'));
    if (takeOrderLink) takeOrderLink.click();
  })()`);
  await cdp.sleep(1800);

  const posNavCheck = await cdp.evaluate(`(() => {
    const h4 = document.querySelector('h4');
    const headerIcon = document.querySelector('h4 .take-order-icon');
    return {
      url: window.location.href,
      isPosPath: window.location.pathname.includes('/admin/pos'),
      hasHeaderTitle: document.body.innerText.includes('Take Order'),
      hasHeaderIcon: Boolean(headerIcon),
      iconSize: headerIcon ? { w: headerIcon.offsetWidth, h: headerIcon.offsetHeight } : null
    };
  })()`);
  console.log('POS Navigation Check after click:', posNavCheck);
  const pass5 = posNavCheck.isPosPath && posNavCheck.hasHeaderTitle && posNavCheck.hasHeaderIcon;
  testResults.push({ name: 'TEST 5: Click Take Order Navigation', pass: pass5 });
  await cdp.captureScreenshot('pos_page_header_take_order_icon.png');

  // ------------------------------------------------------------------
  // TEST 6: Click Order Again Functionality & TableCard Action Buttons
  // ------------------------------------------------------------------
  console.log('\n[TEST 6] Click Order Again Functionality & TableCard Action Buttons Verification');
  // First check TableCard Action Buttons
  await setAdminAuth();
  await cdp.evaluate(`(() => {
    localStorage.setItem('working_branch_id', '50');
    sessionStorage.setItem('working_branch_id', '50');
    localStorage.setItem('foodie_admin_selected_branch', '50');
    sessionStorage.setItem('foodie_admin_selected_branch', '50');
  })()`);
  await cdp.navigate('http://127.0.0.1:5173/admin/tables');
  await cdp.sleep(1800);

  const tableCardCheck = await cdp.evaluate(`(() => {
    const orderAgainBtn = document.querySelector('.table-order-again-btn');
    const icon = orderAgainBtn ? orderAgainBtn.querySelector('.take-order-icon') : null;
    return {
      hasOrderAgainBtn: Boolean(orderAgainBtn),
      orderAgainHasNewIcon: Boolean(icon),
      iconSize: icon ? { w: icon.offsetWidth, h: icon.offsetHeight } : null
    };
  })()`);
  console.log('TableCard Buttons Check:', tableCardCheck);
  await cdp.captureScreenshot('table_card_action_icons.png');

  // Now verify Click Order Again from Order Tracking -> Navigates to Customer Home
  await cdp.evaluate(`(() => {
    localStorage.setItem('foodie_token_customer', '${CUSTOMER_TOKEN}');
    sessionStorage.setItem('foodie_token_customer', '${CUSTOMER_TOKEN}');
    localStorage.setItem('customer_mobile', '9876543210');
    sessionStorage.setItem('customer_mobile', '9876543210');
    localStorage.setItem('foodie_customer_phone', '9876543210');
    sessionStorage.setItem('foodie_customer_phone', '9876543210');
  })()`);
  await cdp.navigate('http://127.0.0.1:5173/customer/order-tracking/1141');
  await cdp.sleep(1800);

  const clickOrderAgainResult = await cdp.evaluate(`(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    const orderAgainBtn = buttons.find(b => b.textContent.includes('Order Again'));
    if (orderAgainBtn) {
      orderAgainBtn.click();
      return true;
    }
    return false;
  })()`);
  await cdp.sleep(1800);

  const homeNavCheck = await cdp.evaluate(`(() => {
    return {
      url: window.location.href,
      isHomePath: window.location.pathname.includes('/customer/home') || window.location.pathname.includes('/customer/menu'),
      hasHomeContent: document.body.innerText.includes('Menu') || document.body.innerText.includes('Categories') || document.body.innerText.includes('All')
    };
  })()`);
  console.log('Order Again Navigation Result:', homeNavCheck);
  const pass6 = clickOrderAgainResult && homeNavCheck.isHomePath;
  testResults.push({ name: 'TEST 6: Click Order Again Functionality', pass: pass6 });
  await cdp.captureScreenshot('order_again_navigated_home.png');

  // ------------------------------------------------------------------
  // RESPONSIVE VALIDATION: 1920px, 1366px, 768px, 412px, 390px, 360px
  // ------------------------------------------------------------------
  console.log('\n======================================================================');
  console.log('RESPONSIVE VALIDATION SUITE');
  console.log('======================================================================');

  const viewports = [
    { name: 'Desktop Full HD (1920px)', width: 1920, height: 1080, file: 'responsive_1920_pos.png', url: 'http://127.0.0.1:5173/admin/pos' },
    { name: 'Desktop Standard (1366px)', width: 1366, height: 768, file: 'responsive_1366_pos.png', url: 'http://127.0.0.1:5173/admin/pos' },
    { name: 'Tablet (768px)', width: 768, height: 1024, file: 'responsive_768_pos.png', url: 'http://127.0.0.1:5173/admin/pos' },
    { name: 'Mobile Large (412px)', width: 412, height: 915, file: 'responsive_412_mobile_sidebar.png', url: 'http://127.0.0.1:5173/admin/dashboard', openMobileDrawer: true },
    { name: 'Mobile Medium iPhone (390px)', width: 390, height: 844, file: 'responsive_390_mobile_sidebar.png', url: 'http://127.0.0.1:5173/admin/dashboard', openMobileDrawer: true },
    { name: 'Mobile Small Android (360px)', width: 360, height: 780, file: 'responsive_360_mobile_sidebar.png', url: 'http://127.0.0.1:5173/admin/dashboard', openMobileDrawer: true },
  ];

  for (const vp of viewports) {
    console.log(`\nValidating Viewport: ${vp.name} [${vp.width}x${vp.height}]`);
    await cdp.setViewport(vp.width, vp.height);
    await setAdminAuth();
    await cdp.navigate(vp.url);
    await cdp.sleep(1000);

    if (vp.openMobileDrawer) {
      await cdp.evaluate(`(() => {
        const toggleBtn = document.querySelector('button.admin-hamburger-btn') || document.querySelector('header button');
        if (toggleBtn) toggleBtn.click();
      })()`);
      await cdp.sleep(600);
    }

    const vpCheck = await cdp.evaluate(`(() => {
      const takeOrderIcons = document.querySelectorAll('.take-order-icon');
      return {
        iconsFound: takeOrderIcons.length,
        visibleCount: Array.from(takeOrderIcons).filter(i => i.offsetWidth > 0 && i.offsetHeight > 0).length
      };
    })()`);
    console.log(`  Take Order Icons found: ${vpCheck.iconsFound}, Visible: ${vpCheck.visibleCount}`);
    await cdp.captureScreenshot(vp.file);
    testResults.push({ name: `Responsive Viewport ${vp.width}px (${vp.name})`, pass: vpCheck.visibleCount > 0 || vpCheck.iconsFound > 0 });
  }

  // Restore Desktop Viewport
  await cdp.setViewport(1366, 768);
  await cdp.navigate('http://127.0.0.1:5173/admin/dashboard');

  console.log('\n======================================================================');
  console.log('FINAL TEST SUMMARY');
  console.log('======================================================================');
  let allPass = true;
  for (const tr of testResults) {
    const mark = tr.pass ? '✓ PASS' : '✗ FAIL';
    if (!tr.pass) allPass = false;
    console.log(`${mark}: ${tr.name}`);
  }
  console.log(`\nOverall QA Status: ${allPass ? 'ALL TESTS PASSED (100%)' : 'SOME TESTS FAILED'}`);

  cdp.close();
}

run().catch(err => {
  console.error('Test Suite Failed:', err);
  process.exit(1);
});
