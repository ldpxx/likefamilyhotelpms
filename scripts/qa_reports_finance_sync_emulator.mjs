import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// MANDATORY PRODUCTION-BLOCK GUARD
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' && process.env.FIRESTORE_EMULATOR_HOST !== 'localhost:8080') {
  console.error(
    `ABORTED: FIRESTORE_EMULATOR_HOST must be 127.0.0.1:8080 (got "${process.env.FIRESTORE_EMULATOR_HOST || ''}").`
  );
  process.exit(1);
}

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/REPORTS_FINANCE_SUITE');
fs.mkdirSync(outDir, { recursive: true });

execFileSync(
  process.execPath,
  [path.resolve(rootDir, 'scripts/restore_from_snapshot.mjs'), '--target=emulator'],
  { stdio: 'inherit' }
);
execFileSync(
  process.execPath,
  [path.resolve(rootDir, 'scripts/backfill_search_tokens.mjs'), '--target=emulator', '--confirm=true'],
  { stdio: 'inherit' }
);

const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const PORT = 4195;
const viteProc = spawn(
  process.execPath,
  [path.resolve(rootDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  {
    cwd: rootDir,
    env: { ...process.env, VITE_USE_FIREBASE_EMULATOR: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);

await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('Vite startup timeout')), 30000);
  viteProc.stdout.on('data', (chunk) => {
    if (String(chunk).includes(String(PORT))) {
      clearTimeout(t);
      resolve();
    }
  });
});

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});

const consoleErrors = [];
const pageErrors = [];
const parseVnd = (txt) => Number(String(txt || '').replace(/[^\d]/g, '')) || 0;

try {
  // Desktop 1440x900
  const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const dPage = await dCtx.newPage();
  dPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[D] ${m.text()}`); });
  dPage.on('pageerror', (e) => pageErrors.push(`[D] ${e.message}`));

  await dPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await dPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  await dPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('owner_emu');
  await dPage.locator('input[type="password"]').first().fill('OwnerEmu#2026');
  await dPage.locator('button[type="submit"]').first().click();
  await dPage.waitForSelector('header h1', { timeout: 20000 });

  // 1. Verify BookingsAndGroupsView -> Khách đoàn LIK00848 matches 16,480,128 / 1,000,000 / 15,480,128
  await dPage.locator('aside button:visible').filter({ hasText: 'Đơn, Đoàn & ASM' }).first().click();
  await dPage.waitForTimeout(800);
  await dPage.locator('button:visible').filter({ hasText: /Khách đoàn/i }).first().click();
  await dPage.waitForTimeout(800);
  await dPage.locator('[data-testid="groups-status-pill-all"]').click();
  await dPage.waitForTimeout(300);
  await dPage.locator('[data-testid="groups-search-input"]').fill('LIK00848');
  await dPage.waitForTimeout(500);
  const groupCardText = (await dPage.locator('main').textContent()) || '';
  const groupCardConsistent =
    groupCardText.includes('16.480.128') &&
    groupCardText.includes('1.000.000') &&
    groupCardText.includes('15.480.128');

  // 2. Navigate all 7 sub-tabs of Báo cáo
  const reportTabs = ['overview', 'revenue', 'operations', 'pnl', 'payments', 'monthly', 'services'];
  for (const rt of reportTabs) {
    await dPage.locator(`[data-testid="sidebar-reports-${rt}"]`).click();
    await dPage.waitForTimeout(350);
  }

  // Reconcile 2026 in Báo cáo tháng, then compare 2026-11 with Báo cáo -> Doanh thu (01/11 - 30/11/2026)
  await dPage.locator(`[data-testid="sidebar-reports-monthly"]`).click();
  await dPage.waitForTimeout(600);
  const novRow = dPage.locator('[data-testid="monthly-row-2026-11"]');
  if ((await novRow.count()) === 0) {
    await dPage.locator('[data-testid="reconcile-year-btn"]').click();
    await dPage.waitForSelector('[data-testid="monthly-row-2026-11"]', { timeout: 25000 });
  }
  const novMonthlyRev = parseVnd(await novRow.locator('td').nth(3).textContent());

  await dPage.locator(`[data-testid="sidebar-reports-revenue"]`).click();
  await dPage.waitForTimeout(400);
  const revInputs = dPage.locator('main input[type="date"]');
  await revInputs.nth(0).fill('2026-11-01', { force: true });
  await revInputs.nth(1).fill('2026-11-30', { force: true });
  await dPage.locator('[data-testid="revenue-apply-btn"]').click();
  await dPage.waitForTimeout(900);
  const novDailyGroupedRev = parseVnd(await dPage.locator('[data-testid="revenue-summary-total"]').textContent());
  await dPage.screenshot({ path: path.join(outDir, 'desktop_reports_revenue_grouped.png'), fullPage: false });

  // Switch to Chi tiết đặt phòng (0 extra reads)
  await dPage.locator('[data-testid="revenue-report-type-select"]').selectOption('booking_detail');
  await dPage.waitForTimeout(300);
  await dPage.screenshot({ path: path.join(outDir, 'desktop_reports_revenue_detail.png'), fullPage: false });

  // 3. Navigate all 7 sub-tabs of Tài chính
  const financeTabs = ['overview', 'payments', 'debts', 'receipts', 'expenses', 'recurring', 'einvoices'];
  for (const ft of financeTabs) {
    await dPage.locator(`[data-testid="sidebar-finance-${ft}"]`).click();
    await dPage.waitForTimeout(300);
  }
  await dPage.locator(`[data-testid="sidebar-finance-debts"]`).click();
  await dPage.waitForTimeout(400);
  const debtRow848Text = (await dPage.locator('[data-testid="debt-row-LIK00848"]').textContent()) || '';
  const debtRow848Matches =
    debtRow848Text.includes('16.480.128') &&
    debtRow848Text.includes('1.000.000') &&
    debtRow848Text.includes('15.480.128');
  await dPage.screenshot({ path: path.join(outDir, 'desktop_finance_debts.png'), fullPage: false });
  await dCtx.close();

  // Mobile 390x844
  const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mPage = await mCtx.newPage();
  mPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[M] ${m.text()}`); });
  mPage.on('pageerror', (e) => pageErrors.push(`[M] ${e.message}`));
  await mPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await mPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  await mPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('owner_emu');
  await mPage.locator('input[type="password"]').first().fill('OwnerEmu#2026');
  await mPage.locator('button[type="submit"]').first().click();
  await mPage.waitForSelector('header h1', { timeout: 20000 });

  const menuBtn = mPage.locator('button[aria-label*="Menu"], button[aria-label*="menu"], header button').first();
  await menuBtn.click();
  await mPage.waitForTimeout(300);
  await mPage.locator('button:visible').filter({ hasText: /^Báo cáo$/ }).first().click();
  await mPage.waitForTimeout(500);
  await mPage.locator('[data-testid="report-tab-revenue"]').click();
  await mPage.waitForTimeout(400);
  const mobileReportsOverflowPx = await mPage.evaluate(() => Math.round(document.documentElement.scrollWidth - window.innerWidth));
  await mPage.screenshot({ path: path.join(outDir, 'mobile_reports_revenue.png'), fullPage: false });

  await menuBtn.click();
  await mPage.waitForTimeout(300);
  await mPage.locator('button:visible').filter({ hasText: /^Tài chính$/ }).first().click();
  await mPage.waitForTimeout(500);
  await mPage.locator('[data-testid="finance-tab-payments"]').click();
  await mPage.waitForTimeout(400);
  const mobileFinanceOverflowPx = await mPage.evaluate(() => Math.round(document.documentElement.scrollWidth - window.innerWidth));
  await mPage.screenshot({ path: path.join(outDir, 'mobile_finance_payments.png'), fullPage: false });
  await mCtx.close();

  const results = {
    groupCardConsistent,
    debtRow848Matches,
    novDailyGroupedRev,
    novMonthlyRev,
    novDiff: novMonthlyRev !== null ? novDailyGroupedRev - novMonthlyRev : null,
    reportTabsTested: reportTabs.length,
    financeTabsTested: financeTabs.length,
    mobileReportsOverflowPx,
    mobileFinanceOverflowPx,
    consoleErrorsCount: consoleErrors.length,
    pageErrorsCount: pageErrors.length,
  };
  console.log('QA_REPORTS_FINANCE_RESULTS:', JSON.stringify(results, null, 2));

  const failures = [];
  if (!groupCardConsistent) failures.push('BookingsAndGroupsView LIK00848 card mismatch');
  if (!debtRow848Matches) failures.push('Tài chính -> Công nợ LIK00848 mismatch');
  if (novMonthlyRev !== null && novDailyGroupedRev !== novMonthlyRev) {
    failures.push(`2026-11 Revenue vs Monthly mismatch: ${novDailyGroupedRev} vs ${novMonthlyRev}`);
  }
  if (mobileReportsOverflowPx > 0 || mobileFinanceOverflowPx > 0) {
    failures.push(`Mobile overflow: reports=${mobileReportsOverflowPx}px, finance=${mobileFinanceOverflowPx}px`);
  }
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console or page errors detected');

  if (failures.length > 0) {
    throw new Error('QA_REPORTS_FINANCE_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_REPORTS_FINANCE_SUITE_TESTS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
