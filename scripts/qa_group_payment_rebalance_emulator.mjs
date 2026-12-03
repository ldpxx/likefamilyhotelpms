import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/GROUP_PAYMENT');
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
const app = appMod.initializeApp(emuConfig, 'GroupPaymentQA');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
await authMod.signInWithEmailAndPassword(auth, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');

// Seed an exact 2-room test group on Emulator reproducing the LIK00813 accounting scenario:
// P.301 = 774,192đ, P.304 = 5,225,808đ (Total = 6,000,000đ)
// Existing payment attached to P.301 = 3,774,192đ (Surplus 3,000,000đ on P.301; Net group balance = 2,225,808đ)
const bSnap = await fsMod.getDocs(fsMod.collection(db, 'bookings'));
const lik813Docs = bSnap.docs
  .filter((d) => String(d.data().bookingCode || '').startsWith('LIK00813'))
  .sort((a, b) => a.data().roomNumber.localeCompare(b.data().roomNumber, undefined, { numeric: true }));

if (lik813Docs.length < 2) {
  throw new Error(`Expected >= 2 bookings in LIK00813, found ${lik813Docs.length}`);
}

const tpl301 = lik813Docs.find((d) => d.data().roomNumber === '301')?.data() || lik813Docs[0].data();
const tpl304 = lik813Docs.find((d) => d.data().roomNumber === '304')?.data() || lik813Docs[1].data();
const today = new Date().toISOString().slice(0, 10);
const currentMonth = today.slice(0, 7);
const groupId = `grp_qa_813_${Date.now()}`;
const groupCode = 'LIKQA813';
const b301Id = `bk_qa_301_${Date.now()}`;
const b304Id = `bk_qa_304_${Date.now()}`;
const idsToClear = new Set([b301Id, b304Id]);
const existingTxIds = new Set();

await fsMod.setDoc(fsMod.doc(db, 'booking_groups', groupId), {
  id: groupId,
  groupCode,
  groupName: 'Đoàn QA 813',
  leaderName: 'MUKHAMETSHIN BULAT',
  leaderPhone: '0900000813',
  bookingIds: [b301Id, b304Id],
  totalRooms: 2,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

await fsMod.setDoc(fsMod.doc(db, 'bookings', b301Id), {
  ...tpl301,
  id: b301Id,
  groupId,
  bookingCode: `${groupCode}-301`,
  roomNumber: '301',
  checkIn: today,
  checkOut: today,
  grossRoomTotal: 774192,
  roomTotal: 774192,
  serviceTotal: 0,
  hourlySurcharge: 0,
  totalAmount: 774192,
  depositPaid: 0,
  guestPaid: 3774192,
  paidAmount: 3774192,
  balanceDue: 0,
  status: 'in_house',
  paymentMethod: 'bank_transfer',
  searchTokens: ['likqa813', 'likqa813-301', '301', 'p301', 'p.301', 'mukhametshin', 'bulat'],
});

await fsMod.setDoc(fsMod.doc(db, 'bookings', b304Id), {
  ...tpl304,
  id: b304Id,
  groupId,
  bookingCode: `${groupCode}-304`,
  roomNumber: '304',
  checkIn: today,
  checkOut: today,
  grossRoomTotal: 5225808,
  roomTotal: 5225808,
  serviceTotal: 0,
  hourlySurcharge: 0,
  totalAmount: 5225808,
  depositPaid: 0,
  guestPaid: 0,
  paidAmount: 0,
  balanceDue: 5225808,
  status: 'in_house',
  paymentMethod: 'bank_transfer',
  searchTokens: ['likqa813', 'likqa813-304', '304', 'p304', 'p.304', 'mukhametshin', 'bulat'],
});

const seedTxId = `tx_lik813_seed_${Date.now()}`;
await fsMod.setDoc(fsMod.doc(db, 'transactions', seedTxId), {
  id: seedTxId,
  bookingId: b301Id,
  bookingCode: `${groupCode}-301`,
  roomNumber: '301',
  groupId,
  type: 'payment',
  direction: 'in',
  category: 'Thanh toán tiền phòng',
  amount: 3774192,
  method: 'bank_transfer',
  date: today,
  status: 'active',
  createdAt: new Date().toISOString(),
  createdByUid: 'qa_seed',
  createdByName: 'QA Seed',
  note: 'Seed thanh toán đoàn LIKQA813',
});

const summaryBeforeSnap = await fsMod.getDoc(fsMod.doc(db, 'monthly_summaries', currentMonth));
const summaryBefore = summaryBeforeSnap.exists() ? summaryBeforeSnap.data() : null;
const cashOutBefore = summaryBefore?.cashFlow?.cashOut || 0;
const bankOutBefore = summaryBefore?.cashFlow?.bankOut || 0;
const bankInBefore = summaryBefore?.cashFlow?.bankIn || 0;

const PORT = 4198;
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
  await dPage.locator('input[placeholder*="Tìm mã đơn"]').first().fill('LIKQA813');
  await dPage.waitForTimeout(900);
  await dPage.locator('tr:has-text("LIKQA813")').first().click();
  await dPage.waitForTimeout(700);

  // Switch to Thanh toán tab
  await dPage.locator('button:visible').filter({ hasText: /^Thanh toán$/ }).first().click();
  await dPage.waitForTimeout(500);

  const initialGroupBtnText = (await dPage.locator('[data-testid="pay-scope-group-btn"]').textContent()) || '';
  const initial301BtnText = (await dPage.locator('[data-testid="pay-scope-room-301"]').textContent()) || '';
  const initial304BtnText = (await dPage.locator('[data-testid="pay-scope-room-304"]').textContent()) || '';
  const initialFormTitle = (await dPage.locator('[data-testid="payment-form-title"]').textContent()) || '';
  const imbalanceBannerVisible = await dPage.locator('[data-testid="group-imbalance-banner"]').isVisible();
  const initialStatBalance = parseVnd(await dPage.locator('[data-testid="payment-stat-guest-balance"]').textContent());

  // Click Rebalance
  await dPage.locator('[data-testid="rebalance-group-payments-btn"]').click();
  await dPage.waitForTimeout(1200);

  const afterRebalance301Text = (await dPage.locator('[data-testid="pay-scope-room-301"]').textContent()) || '';
  const afterRebalance304Text = (await dPage.locator('[data-testid="pay-scope-room-304"]').textContent()) || '';
  const afterRebalanceGroupText = (await dPage.locator('[data-testid="pay-scope-group-btn"]').textContent()) || '';
  const afterRebalancePaid = parseVnd(await dPage.locator('[data-testid="payment-stat-guest-paid"]').textContent());
  const imbalanceGoneAfterRebalance = !(await dPage.locator('[data-testid="group-imbalance-banner"]').isVisible());
  await dPage.screenshot({ path: path.join(outDir, 'desktop_after_rebalance.png'), fullPage: false });

  // Click 100% and Ghi nhận giao dịch for Cả đoàn
  await dPage.locator('button:visible').filter({ hasText: /^100%$/ }).first().click();
  await dPage.waitForTimeout(200);
  await dPage.locator('button:visible').filter({ hasText: 'Ghi nhận giao dịch' }).first().click();
  await dPage.waitForTimeout(1500);

  const finalTotalBill = parseVnd(await dPage.locator('[data-testid="payment-stat-total-bill"]').textContent());
  const finalTotalPaid = parseVnd(await dPage.locator('[data-testid="payment-stat-guest-paid"]').textContent());
  const finalBalance = parseVnd(await dPage.locator('[data-testid="payment-stat-guest-balance"]').textContent());
  await dPage.screenshot({ path: path.join(outDir, 'desktop_after_group_pay.png'), fullPage: false });

  await dCtx.close();

  // Verify Firestore Emulator transactions & monthly_summaries
  const txSnapAfter = await fsMod.getDocs(fsMod.collection(db, 'transactions'));
  const groupTxs = txSnapAfter.docs
    .filter((d) => !existingTxIds.has(d.id) && idsToClear.has(d.data().bookingId))
    .map((d) => d.data());

  const refundTxsCount = groupTxs.filter((t) => t.type === 'refund').length;
  const internalOutSum = groupTxs
    .filter((t) => t.type === 'internal_transfer_out')
    .reduce((s, t) => s + t.amount, 0);
  const internalInSum = groupTxs
    .filter((t) => t.type === 'internal_transfer_in')
    .reduce((s, t) => s + t.amount, 0);
  const newPaymentTxs = groupTxs.filter((t) => t.type === 'payment' && t.id !== seedTxId);
  const newPaymentSum = newPaymentTxs.reduce((s, t) => s + t.amount, 0);

  const summaryAfterSnap = await fsMod.getDoc(fsMod.doc(db, 'monthly_summaries', currentMonth));
  const summaryAfter = summaryAfterSnap.exists() ? summaryAfterSnap.data() : null;
  const cashOutDelta = (summaryAfter?.cashFlow?.cashOut || 0) - cashOutBefore;
  const bankOutDelta = (summaryAfter?.cashFlow?.bankOut || 0) - bankOutBefore;
  const bankInDelta = (summaryAfter?.cashFlow?.bankIn || 0) - bankInBefore;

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
  await mPage.locator('input[placeholder*="Tìm mã đơn"]').first().fill('LIKQA813');
  await mPage.waitForTimeout(900);
  await mPage.locator('tr:has-text("LIKQA813"), div.rounded-xl:has-text("LIKQA813")').first().click();
  await mPage.waitForTimeout(700);
  await mPage.locator('button:visible').filter({ hasText: /^Thanh toán$/ }).first().click();
  await mPage.waitForTimeout(500);

  const mobileOverflowPx = await mPage.evaluate(() => Math.round(document.documentElement.scrollWidth - window.innerWidth));
  await mPage.screenshot({ path: path.join(outDir, 'mobile_group_payment.png'), fullPage: false });
  await mCtx.close();

  const results = {
    initialGroupBtnText: initialGroupBtnText.trim(),
    initial301BtnText: initial301BtnText.trim(),
    initial304BtnText: initial304BtnText.trim(),
    initialFormTitle: initialFormTitle.trim(),
    imbalanceBannerVisible,
    initialStatBalance,
    afterRebalance301Text: afterRebalance301Text.trim(),
    afterRebalance304Text: afterRebalance304Text.trim(),
    afterRebalanceGroupText: afterRebalanceGroupText.trim(),
    afterRebalancePaid,
    imbalanceGoneAfterRebalance,
    finalTotalBill,
    finalTotalPaid,
    finalBalance,
    refundTxsCount,
    internalOutSum,
    internalInSum,
    newPaymentSum,
    cashOutDelta,
    bankOutDelta,
    bankInDelta,
    mobileOverflowPx,
    consoleErrorsCount: consoleErrors.length,
    pageErrorsCount: pageErrors.length,
  };
  console.log('QA_GROUP_PAYMENT_RESULTS:', JSON.stringify(results, null, 2));

  const failures = [];
  if (!initialGroupBtnText.includes('Cả đoàn') || initialStatBalance !== 2225808) failures.push('Initial group balance mismatch');
  if (!initial301BtnText.includes('Dư 3.000.000')) failures.push('P.301 surplus label missing');
  if (!initial304BtnText.includes('5.225.808')) failures.push('P.304 balance label mismatch');
  if (!initialFormTitle.includes('Cả đoàn — 2 phòng')) failures.push('Group form title mismatch');
  if (!imbalanceBannerVisible) failures.push('Imbalance banner missing');
  if (!afterRebalance301Text.includes('0đ') || !afterRebalance304Text.includes('2.225.808')) {
    failures.push('Rebalance room balances mismatch');
  }
  if (afterRebalancePaid !== 3774192 || !imbalanceGoneAfterRebalance) failures.push('Rebalance state check failed');
  if (finalTotalBill !== 6000000 || finalTotalPaid !== 6000000 || finalBalance !== 0) failures.push('Final group totals mismatch');
  if (refundTxsCount !== 0) failures.push(`Expected 0 refund transactions, got ${refundTxsCount}`);
  if (internalOutSum !== 3000000 || internalInSum !== 3000000) failures.push('Internal transfer sum mismatch');
  if (newPaymentSum !== 2225808) failures.push(`Expected new payment sum 2225808, got ${newPaymentSum}`);
  if (cashOutDelta !== 0 || bankOutDelta !== 0) failures.push(`Monthly summary out cash delta must be 0, got cashOut=${cashOutDelta}, bankOut=${bankOutDelta}`);
  if (bankInDelta !== 2225808) failures.push(`Monthly summary bankInDelta expected 2225808, got ${bankInDelta}`);
  if (mobileOverflowPx > 0) failures.push(`Mobile overflow: ${mobileOverflowPx}px`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console or page errors detected');

  if (failures.length > 0) {
    throw new Error('QA_GROUP_PAYMENT_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_GROUP_PAYMENT_TESTS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
