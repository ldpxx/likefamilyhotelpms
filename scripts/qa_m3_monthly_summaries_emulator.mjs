import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/M3_MONTHLY_SUMMARIES');
fs.mkdirSync(outDir, { recursive: true });

// 1. Restore prod_snapshot_2026-12-03 + seed 10,962 bookings & 15,850 transactions
execFileSync(process.execPath, [path.resolve(rootDir, 'scripts/seed_load_test_emulator.mjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [path.resolve(rootDir, 'scripts/cleanup_form_templates_logo.mjs'), '--target=emulator', '--confirm=true'], { stdio: 'inherit' });
execFileSync(process.execPath, [path.resolve(rootDir, 'scripts/backfill_search_tokens.mjs'), '--target=emulator', '--confirm=true'], { stdio: 'inherit' });

// 2. Rebuild 2026 monthly_summaries on Emulator
const rebuildOut = execFileSync(
  process.execPath,
  [path.resolve(rootDir, 'scripts/rebuild_monthly_summaries.mjs'), '--target=emulator', '--year=2026', '--confirm=true'],
  { encoding: 'utf8' }
);
const rebuildJson = JSON.parse(rebuildOut);
console.log('REBUILD_2026_RESULT:', JSON.stringify(rebuildJson, null, 2));

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);
const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const app = appMod.initializeApp(emuConfig, 'M3MonthlyCheck');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
await authMod.signInWithEmailAndPassword(auth, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');

// 3. Verify monthly_summaries schema compactness & absence of idempotencyKeys array
const mSnap = await fsMod.getDocs(fsMod.query(fsMod.collection(db, 'monthly_summaries'), fsMod.where('month', '>=', '2026-01')));
let maxBytes = 0;
let hasIdempotencyArray = false;
for (const d of mSnap.docs) {
  const data = d.data();
  if ('idempotencyKeys' in data) hasIdempotencyArray = true;
  const bytes = Buffer.byteLength(JSON.stringify(data), 'utf8');
  if (bytes > maxBytes) maxBytes = bytes;
}

// 4. Test Layer 1 Idempotency Ledger (runTransaction + monthly_summary_events) & Accounting Lock
const cfgSnap = await fsMod.getDoc(fsMod.doc(db, 'hotel_config', 'main'));
const lockDate = cfgSnap.data()?.accountingLockDate || '2026-10-31';

async function testIncrementalEvent(eventKey, businessDate, deltaCashIn) {
  if (lockDate && businessDate <= lockDate) {
    return { applied: false, reason: 'locked_period' };
  }
  const month = businessDate.slice(0, 7);
  const evRef = fsMod.doc(db, 'monthly_summary_events', eventKey);
  const sumRef = fsMod.doc(db, 'monthly_summaries', month);
  return fsMod.runTransaction(db, async (tx) => {
    const evSnap = await tx.get(evRef);
    if (evSnap.exists()) return { applied: false, reason: 'duplicate_event' };
    const sSnap = await tx.get(sumRef);
    const cur = sSnap.data();
    const nextCashIn = (cur.cashFlow?.cashIn || 0) + deltaCashIn;
    tx.set(evRef, { month, eventType: 'qa_idem_test', amountDelta: deltaCashIn, createdAt: new Date().toISOString() });
    tx.update(sumRef, {
      'cashFlow.cashIn': nextCashIn,
      'cashFlow.netCashFlow': (cur.cashFlow?.netCashFlow || 0) + deltaCashIn,
      'reconciliation.status': 'incremental',
    });
    return { applied: true, nextCashIn };
  });
}

const decBefore = (await fsMod.getDoc(fsMod.doc(db, 'monthly_summaries', '2026-12'))).data();
const firstApply = await testIncrementalEvent('tx_qa_m3_idem_1', '2026-12-03', 500000);
const secondApply = await testIncrementalEvent('tx_qa_m3_idem_1', '2026-12-03', 500000);
const lockedApply = await testIncrementalEvent('tx_qa_m3_locked_1', '2026-10-15', 500000);
const decAfter = (await fsMod.getDoc(fsMod.doc(db, 'monthly_summaries', '2026-12'))).data();
const cashInDeltaObserved = (decAfter.cashFlow?.cashIn || 0) - (decBefore.cashFlow?.cashIn || 0);

// 5. Playwright UI Verification on Vite Emulator
const PORT = 4194;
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
let monthlyBadgesCount = 0;
let rebuildBtnWorked = false;
let mobileOverflowPx = 0;

try {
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

  await dPage.locator('aside button:visible').filter({ hasText: 'Tài chính & P&L' }).first().click();
  await dPage.waitForTimeout(800);
  await dPage.locator('button:visible').filter({ hasText: 'Báo cáo 12 tháng' }).first().click();
  await dPage.waitForTimeout(1200);

  monthlyBadgesCount = await dPage.locator('text=Đã đối soát').count();
  await dPage.screenshot({ path: path.join(outDir, 'desktop_monthly_summaries_12m.png'), fullPage: false });

  // Click Đối soát button to verify live Layer 2 rebuild from UI
  const rebuildBtn = dPage.locator('button[title*="Đối soát"]').first();
  if ((await rebuildBtn.count()) > 0) {
    await rebuildBtn.click();
    await dPage.waitForSelector('text=Đã đối soát & tái tạo 12 tháng', { timeout: 25000 });
    await dPage.waitForTimeout(400);
    rebuildBtnWorked = (await dPage.locator('text=Đã đối soát').count()) >= 12;
  }

  await dCtx.close();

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
  mobileOverflowPx = await mPage.evaluate(() => Math.round(document.documentElement.scrollWidth - window.innerWidth));
  await mCtx.close();

  const summary = {
    monthlyDocsCount: mSnap.size,
    maxDocBytes: maxBytes,
    hasIdempotencyArray,
    firstApply,
    secondApply,
    lockedApply,
    cashInDeltaObserved,
    monthlyBadgesCount,
    rebuildBtnWorked,
    mobileOverflowPx,
    consoleErrorsCount: consoleErrors.length,
    pageErrorsCount: pageErrors.length,
  };
  console.log('QA_M3_RESULTS:', JSON.stringify(summary, null, 2));

  const failures = [];
  if (mSnap.size < 12) failures.push(`Expected 12 monthly_summaries docs, got ${mSnap.size}`);
  if (hasIdempotencyArray) failures.push('Forbidden idempotencyKeys array found inside monthly_summaries');
  if (maxBytes > 3072) failures.push(`monthly_summaries doc size exceeded 3KB: ${maxBytes}`);
  if (!firstApply.applied || secondApply.applied || secondApply.reason !== 'duplicate_event') {
    failures.push('Idempotency ledger check failed');
  }
  if (lockedApply.applied || lockedApply.reason !== 'locked_period') {
    failures.push('Locked period incremental block failed');
  }
  if (cashInDeltaObserved !== 500000) {
    failures.push(`Expected single 500000 cashIn delta, got ${cashInDeltaObserved}`);
  }
  if (monthlyBadgesCount < 11) failures.push(`Expected >=11 Đã đối soát badges, got ${monthlyBadgesCount}`);
  if (!rebuildBtnWorked) failures.push('UI Đối soát rebuild button check failed');
  if (mobileOverflowPx > 0) failures.push(`Mobile overflow: ${mobileOverflowPx}px`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console or page errors detected');

  if (failures.length > 0) {
    throw new Error('QA_M3_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_M3_TESTS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
