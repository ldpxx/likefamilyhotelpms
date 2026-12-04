import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// MANDATORY PRODUCTION-BLOCK GUARD
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' && process.env.FIRESTORE_EMULATOR_HOST !== 'localhost:8080') {
  console.error(
    `ABORTED: FIRESTORE_EMULATOR_HOST must be 127.0.0.1:8080 (got "${process.env.FIRESTORE_EMULATOR_HOST || ''}"). Never run QA against Production!`
  );
  process.exit(1);
}

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/V223_PAYMENT_GROUP');
fs.mkdirSync(outDir, { recursive: true });

// 1. Restore prod_snapshot_2026-12-03 into Local Emulator & backfill searchTokens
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

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);
const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const app = appMod.initializeApp(emuConfig, 'V223PaymentQA');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
await authMod.signInWithEmailAndPassword(auth, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');

const today = new Date().toISOString().slice(0, 10);
const currentMonth = today.slice(0, 7);
const sumBeforeSnap = await fsMod.getDoc(fsMod.doc(db, 'monthly_summaries', currentMonth));
const bankInBefore = sumBeforeSnap.exists() ? sumBeforeSnap.data().cashFlow?.bankIn || 0 : 0;
const cashOutBefore = sumBeforeSnap.exists() ? sumBeforeSnap.data().cashFlow?.cashOut || 0 : 0;

const PORT = 4196;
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

  await dPage.locator('aside button:visible').filter({ hasText: 'Đơn, Đoàn & ASM' }).first().click();
  await dPage.waitForTimeout(800);
  await dPage.locator('input[placeholder*="Tìm mã đơn"]').first().fill('LIK00848');
  await dPage.waitForTimeout(900);
  await dPage.locator('tr:has-text("LIK00848")').first().click();
  await dPage.waitForTimeout(700);

  // Switch to Thanh toán tab
  await dPage.locator('button:visible').filter({ hasText: /^Thanh toán$/ }).first().click();
  await dPage.waitForTimeout(500);

  const beforeTabTotal = parseVnd(await dPage.locator('[data-testid="payment-stat-total-bill"]').textContent());
  const beforeTabPaid = parseVnd(await dPage.locator('[data-testid="payment-stat-guest-paid"]').textContent());
  const beforeTabBalance = parseVnd(await dPage.locator('[data-testid="payment-stat-guest-balance"]').textContent());
  const beforeGroupBtnText = (await dPage.locator('[data-testid="pay-scope-group-btn"]').textContent()) || '';

  // Open VietQR inline and check amount
  await dPage.locator('button:visible').filter({ hasText: 'VietQR' }).first().click();
  await dPage.waitForTimeout(300);
  const beforeQrSrc = (await dPage.locator('img[alt="VietQR"]').first().getAttribute('src')) || '';
  await dPage.screenshot({ path: path.join(outDir, 'desktop_lik00848_before.png'), fullPage: false });

  // Open PrintableFormModal and verify exact match
  await dPage.locator('button:visible').filter({ hasText: 'Phiếu thanh toán & QR' }).first().click();
  await dPage.waitForSelector('[data-testid="form-paper-grand-total"]', { timeout: 10000 });
  await dPage.waitForTimeout(400);
  const beforePrintTotal = parseVnd(await dPage.locator('[data-testid="form-paper-grand-total"]').textContent());
  const beforePrintPaid = parseVnd(await dPage.locator('[data-testid="form-paper-total-paid"]').textContent());
  const beforePrintBalance = parseVnd(await dPage.locator('[data-testid="form-paper-balance-due"]').textContent());
  await dPage.locator('button[aria-label="Đóng"]').last().click();
  await dPage.waitForTimeout(300);

  // Collect 5,480,000đ via Cả đoàn
  await dPage.locator('input[type="number"]').first().fill('5480000');
  await dPage.locator('button:visible').filter({ hasText: 'Ghi nhận giao dịch' }).first().click();
  await dPage.waitForTimeout(1600);

  const afterTabTotal = parseVnd(await dPage.locator('[data-testid="payment-stat-total-bill"]').textContent());
  const afterTabPaid = parseVnd(await dPage.locator('[data-testid="payment-stat-guest-paid"]').textContent());
  const afterTabBalance = parseVnd(await dPage.locator('[data-testid="payment-stat-guest-balance"]').textContent());
  await dPage.screenshot({ path: path.join(outDir, 'desktop_lik00848_after_5480k.png'), fullPage: false });

  // Verify PrintableFormModal after collection
  await dPage.locator('button:visible').filter({ hasText: 'Phiếu thanh toán & QR' }).first().click();
  await dPage.waitForSelector('[data-testid="form-paper-grand-total"]', { timeout: 10000 });
  await dPage.waitForTimeout(400);
  const afterPrintTotal = parseVnd(await dPage.locator('[data-testid="form-paper-grand-total"]').textContent());
  const afterPrintPaid = parseVnd(await dPage.locator('[data-testid="form-paper-total-paid"]').textContent());
  const afterPrintBalance = parseVnd(await dPage.locator('[data-testid="form-paper-balance-due"]').textContent());
  await dCtx.close();

  // Verify monthly_summaries
  const sumAfterSnap = await fsMod.getDoc(fsMod.doc(db, 'monthly_summaries', currentMonth));
  const bankInDelta = (sumAfterSnap.exists() ? sumAfterSnap.data().cashFlow?.bankIn || 0 : 0) - bankInBefore;
  const cashOutDelta = (sumAfterSnap.exists() ? sumAfterSnap.data().cashFlow?.cashOut || 0 : 0) - cashOutBefore;

  // Mobile 390x844 check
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
  await mPage.waitForTimeout(400);
  await mPage.locator('button:visible').filter({ hasText: 'Đơn, Đoàn & ASM' }).first().click();
  await mPage.waitForTimeout(800);
  await mPage.locator('input[placeholder*="Tìm mã đơn"]').first().fill('LIK00848');
  await mPage.waitForTimeout(900);
  await mPage.locator('tr:has-text("LIK00848"), div.rounded-xl:has-text("LIK00848")').first().click();
  await mPage.waitForTimeout(700);
  await mPage.locator('button:visible').filter({ hasText: /^Thanh toán$/ }).first().click();
  await mPage.waitForTimeout(500);
  const mobileOverflowPx = await mPage.evaluate(() => Math.round(document.documentElement.scrollWidth - window.innerWidth));
  await mPage.screenshot({ path: path.join(outDir, 'mobile_lik00848_payment.png'), fullPage: false });
  await mCtx.close();

  const results = {
    beforeTabTotal,
    beforeTabPaid,
    beforeTabBalance,
    beforeGroupBtnText: beforeGroupBtnText.trim(),
    beforeQrHasExactAmount: beforeQrSrc.includes('amount=15480128'),
    beforePrintTotal,
    beforePrintPaid,
    beforePrintBalance,
    afterTabTotal,
    afterTabPaid,
    afterTabBalance,
    afterPrintTotal,
    afterPrintPaid,
    afterPrintBalance,
    bankInDelta,
    cashOutDelta,
    mobileOverflowPx,
    consoleErrorsCount: consoleErrors.length,
    pageErrorsCount: pageErrors.length,
  };
  console.log('QA_V223_RESULTS:', JSON.stringify(results, null, 2));

  const failures = [];
  if (beforeTabTotal !== 16480128 || beforeTabPaid !== 1000000 || beforeTabBalance !== 15480128) {
    failures.push('Before-payment Tab numbers mismatch');
  }
  if (!beforeQrSrc.includes('amount=15480128')) failures.push('Before-payment VietQR amount mismatch');
  if (beforePrintTotal !== 16480128 || beforePrintPaid !== 1000000 || beforePrintBalance !== 15480128) {
    failures.push('Before-payment Print numbers mismatch');
  }
  if (afterTabTotal !== 16480128 || afterTabPaid !== 6480000 || afterTabBalance !== 10000128) {
    failures.push('After-payment Tab numbers mismatch');
  }
  if (afterPrintTotal !== 16480128 || afterPrintPaid !== 6480000 || afterPrintBalance !== 10000128) {
    failures.push('After-payment Print numbers mismatch');
  }
  if (bankInDelta !== 5480000 || cashOutDelta !== 0) failures.push('Monthly summary delta mismatch');
  if (mobileOverflowPx > 0) failures.push(`Mobile overflow: ${mobileOverflowPx}px`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console or page errors detected');

  if (failures.length > 0) {
    throw new Error('QA_V223_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_V223_PAYMENT_QA_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
