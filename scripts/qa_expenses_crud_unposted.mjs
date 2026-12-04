import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/EXPENSES_CRUD_UNPOSTED');
fs.mkdirSync(outDir, { recursive: true });

if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080') {
  throw new Error(
    `BLOCKED: FIRESTORE_EMULATOR_HOST must be '127.0.0.1:8080' (got '${process.env.FIRESTORE_EMULATOR_HOST || ''}'). Never run QA against Production!`
  );
}

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);
const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const appSa = appMod.initializeApp(emuConfig, 'ExpCrudSa');
const appOwn = appMod.initializeApp(emuConfig, 'ExpCrudOwn');
const authSa = authMod.getAuth(appSa);
const authOwn = authMod.getAuth(appOwn);
authMod.connectAuthEmulator(authSa, 'http://127.0.0.1:9099', { disableWarnings: true });
authMod.connectAuthEmulator(authOwn, 'http://127.0.0.1:9099', { disableWarnings: true });
const dbSa = fsMod.getFirestore(appSa);
fsMod.connectFirestoreEmulator(dbSa, '127.0.0.1', 8080);

const fullPerms = {
  canViewFinance: true, canViewProfit: true, canCreateBooking: true, canCheckInOut: true, canCancelBooking: true,
  canManageHousekeeping: true, canManageOta: true, canManageConfig: true, canManageStaff: true,
  canExportReports: true, canCollectPayment: true, canAddExpense: true, canEditPrice: true, canUndoAction: true,
};

const saCred = await authMod.createUserWithEmailAndPassword(authSa, 'ducphuong84@gmail.com', 'DemoSa#2026');
await fsMod.setDoc(fsMod.doc(dbSa, 'system_meta', 'bootstrap'), {
  adminInitialized: true, superAdminUid: saCred.user.uid, ownerUid: saCred.user.uid,
  superAdminEmail: 'ducphuong84@gmail.com', initializedAt: new Date().toISOString(),
});
await fsMod.setDoc(fsMod.doc(dbSa, 'staff_users', saCred.user.uid), {
  uid: saCred.user.uid, username: 'ducphuong84', email: 'ducphuong84@gmail.com',
  fullName: 'SuperAdmin Gốc', phone: '', role: 'superadmin', authSource: 'firebase_superadmin',
  isActive: true, permissions: fullPerms, createdAt: new Date().toISOString(),
});
const ownCred = await authMod.createUserWithEmailAndPassword(authOwn, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');
await fsMod.setDoc(fsMod.doc(dbSa, 'staff_users', ownCred.user.uid), {
  uid: ownCred.user.uid, username: 'owner_emu', email: 'owner_emu@likefamilyhotel.com',
  fullName: 'Chủ Khách Sạn (Emulator)', phone: '0900000001', role: 'owner', authSource: 'firebase_staff',
  isActive: true, mustChangePassword: false, permissions: fullPerms, createdAt: new Date().toISOString(),
});

const backup = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'backups/firestore_backup_pre_golive_2026-11-28.json'), 'utf8'));
for (const col of ['hotel_config', 'form_templates', 'room_types', 'rooms']) {
  for (const [docId, data] of Object.entries(backup.collections[col] || {})) {
    await fsMod.setDoc(fsMod.doc(dbSa, col, docId), data);
  }
}
// Seed 1 POSTED expense in 2026-10 BEFORE locking 2026-10-31
await fsMod.setDoc(fsMod.doc(dbSa, 'hotel_config', 'main'), { accountingLockDate: null }, { merge: true });
await fsMod.setDoc(fsMod.doc(dbSa, 'transactions', 'tx_oct_posted'), {
  id: 'tx_oct_posted',
  type: 'expense',
  direction: 'out',
  category: 'Điện / Nước / Internet',
  amount: 1000000,
  method: 'cash',
  date: '2026-10-10',
  status: 'active',
  postingStatus: 'POSTED',
  createdAt: '2026-10-10T10:00:00.000Z',
  createdByUid: ownCred.user.uid,
  createdByName: 'Chủ Khách Sạn',
  note: 'Tiền điện T10 đã ghi sổ',
});
await fsMod.setDoc(fsMod.doc(dbSa, 'hotel_config', 'main'), { accountingLockDate: '2026-10-31' }, { merge: true });

const makeSummary = (month, expTotal = 0) => ({
  month,
  currency: 'VND',
  version: 1,
  revenue: { room: 0, servicesByGroup: { food: 0, drink: 0, service: 0, surcharge: 0 }, surcharges: 0, cancellationFees: 0, total: 0 },
  expenses: { operating: expTotal, maintenance: 0, other: 0, total: expTotal },
  occupancy: { soldNights: 0, hourlyCount: 0, availableNights: 450, occupancyRate: 0, adr: 0, revpar: 0 },
  cashFlow: { cashIn: 0, bankIn: 0, cardIn: 0, cashOut: expTotal, bankOut: 0, netCashFlow: -expTotal },
  ota: { receivable: 0, settled: 0, adjustments: 0 },
  reconciliation: { status: 'reconciled', sourceBookingCount: 0, sourceTxCount: 0, lastRebuiltAt: new Date().toISOString(), lastRebuiltBy: 'seed', checksum: 'seed' },
  updatedAt: new Date().toISOString(),
});
const today = new Date().toISOString().slice(0, 10);
const currentYm = today.slice(0, 7);
await fsMod.setDoc(fsMod.doc(dbSa, 'monthly_summaries', '2026-10'), makeSummary('2026-10', 1000000));
await fsMod.setDoc(fsMod.doc(dbSa, 'monthly_summaries', currentYm), makeSummary(currentYm, 0));

const PORT = 4188;
const viteProc = spawn(
  process.execPath,
  [path.resolve(rootDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  {
    cwd: rootDir,
    env: { ...process.env, VITE_USE_FIREBASE_EMULATOR: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);
let ready = false;
for (let i = 0; i < 40; i++) {
  try {
    if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) {
      ready = true;
      break;
    }
  } catch {}
  await new Promise((r) => setTimeout(r, 500));
}
if (!ready) {
  viteProc.kill();
  throw new Error('Vite dev server failed to start');
}

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
});

const consoleErrors = [];
const pageErrors = [];
const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERTION_FAILED: ${msg}`);
};

try {
  // --- DESKTOP 1440x900 ---
  const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const dPage = await dCtx.newPage();
  dPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`desktop: ${m.text()}`); });
  dPage.on('pageerror', (e) => pageErrors.push(`desktop: ${e.message}`));

  await dPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await dPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  await dPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('owner_emu');
  await dPage.locator('input[type="password"]').first().fill('OwnerEmu#2026');
  await dPage.locator('button[type="submit"]').first().click();
  await dPage.waitForSelector('header h1', { timeout: 20000 });
  await dPage.waitForTimeout(600);

  await dPage.getByRole('button', { name: 'Tài chính' }).first().click();
  await dPage.waitForTimeout(300);
  await dPage.getByRole('button', { name: 'Chi phí', exact: true }).first().click();
  await dPage.waitForSelector('input[placeholder="Số tiền chi..."]', { timeout: 10000 });

  // TEST 1: Open period CRUD (add 400k -> edit to 650k -> verify monthly_summaries -> delete -> verify 0)
  await dPage.locator('input[placeholder="Số tiền chi..."]').fill('400000');
  await dPage.locator('input[placeholder="Ghi chú phiếu chi..."]').fill('Mua văn phòng phẩm T12');
  await dPage.locator('form button[type="submit"]').first().click();
  await dPage.waitForTimeout(700);

  let curSum = (await fsMod.getDoc(fsMod.doc(dbSa, 'monthly_summaries', currentYm))).data();
  assert(curSum.expenses?.total === 400000, `Expected ${currentYm} expenses=400000, got ${curSum.expenses?.total}`);

  const openRow = dPage.locator('tr', { hasText: 'Mua văn phòng phẩm T12' }).first();
  await openRow.waitFor({ state: 'visible', timeout: 5000 });
  assert((await openRow.innerText()).includes('Đã ghi sổ'), 'Open period expense should be Đã ghi sổ');

  // Edit 400k -> 650k
  await openRow.getByRole('button', { name: 'Sửa' }).click();
  const editModal = dPage.locator('[data-testid="edit-expense-modal"]');
  await editModal.waitFor({ state: 'visible', timeout: 5000 });
  await editModal.locator('input[type="text"]').first().fill('650000');
  await editModal.getByRole('button', { name: 'Lưu thay đổi' }).click();
  await editModal.waitFor({ state: 'hidden', timeout: 5000 });
  await dPage.waitForTimeout(700);

  curSum = (await fsMod.getDoc(fsMod.doc(dbSa, 'monthly_summaries', currentYm))).data();
  assert(curSum.expenses?.total === 650000, `Expected ${currentYm} expenses=650000 after edit, got ${curSum.expenses?.total}`);
  await dPage.screenshot({ path: path.join(outDir, 'test1_open_period_crud.png'), fullPage: true });

  // Delete 650k
  await dPage.locator('tr', { hasText: 'Mua văn phòng phẩm T12' }).first().getByRole('button', { name: 'Xóa' }).click();
  const delConfirm = dPage.locator('[data-testid="delete-expense-confirm"]');
  await delConfirm.waitFor({ state: 'visible', timeout: 5000 });
  await delConfirm.getByRole('button', { name: 'Xóa phiếu chi' }).click();
  await delConfirm.waitFor({ state: 'hidden', timeout: 5000 });
  await dPage.waitForTimeout(700);

  curSum = (await fsMod.getDoc(fsMod.doc(dbSa, 'monthly_summaries', currentYm))).data();
  assert(curSum.expenses?.total === 0, `Expected ${currentYm} expenses=0 after delete, got ${curSum.expenses?.total}`);

  // TEST 2: Locked period 2026-10 -> creates UNPOSTED, 2026-10 summary unchanged (1,000,000), posted Oct row locked
  await dPage.locator('input[placeholder="Số tiền chi..."]').fill('500000');
  await dPage.locator('form input[type="date"]').first().fill('2026-10-15');
  await dPage.locator('input[placeholder="Ghi chú phiếu chi..."]').fill('Hóa đơn nước T10 treo');
  await dPage.locator('form button[type="submit"]').first().click();
  await dPage.waitForSelector('[data-testid="unposted-expenses-banner"]', { timeout: 8000 });

  let octSum = (await fsMod.getDoc(fsMod.doc(dbSa, 'monthly_summaries', '2026-10'))).data();
  assert(octSum.expenses?.total === 1000000, `Expected 2026-10 unchanged (1000000), got ${octSum.expenses?.total}`);

  const unpostedRow = dPage.locator('tr', { hasText: 'Hóa đơn nước T10 treo' }).first();
  assert((await unpostedRow.innerText()).includes('Chưa ghi sổ'), 'Locked period expense must show Chưa ghi sổ');

  // Change top date filter fromDate to 2026-10-01 to inspect locked POSTED tx_oct_posted
  await dPage.locator('[data-testid="expenses-from-date"] input[type="date"]').fill('2026-10-01');
  await dPage.waitForTimeout(300);

  // Verify View modal works & Edit on locked POSTED row shows lock message
  await dPage.locator('[data-testid="edit-expense-tx_oct_posted"]').click({ force: true });
  await dPage.waitForTimeout(300);
  const bodyAfterLockedEdit = await dPage.locator('body').innerText();
  assert(bodyAfterLockedEdit.includes('Kỳ kế toán tháng 10/2026 đã khóa sổ'), 'Locked POSTED row must show lock warning on Edit');
  await dPage.screenshot({ path: path.join(outDir, 'test2_locked_period_unposted.png'), fullPage: true });

  // TEST 3: Unlock 2026-10 -> Post UNPOSTED expense -> Verify 2026-10 = 1,500,000 -> Relock -> Verify locked
  await dPage.getByRole('button', { name: 'Báo cáo', exact: true }).first().click();
  await dPage.waitForTimeout(300);
  await dPage.locator('[data-testid="report-tab-monthly"]').click();
  await dPage.waitForSelector('[data-testid="unlock-month-2026-10"]', { timeout: 10000 });
  await dPage.locator('[data-testid="unlock-month-2026-10"]').click();
  const unlockModal = dPage.locator('[data-testid="temp-unlock-month-modal"]');
  await unlockModal.waitFor({ state: 'visible', timeout: 5000 });
  await unlockModal.locator('input[type="text"]').fill('Ghi sổ hóa đơn nước T10');
  await unlockModal.getByRole('button', { name: 'Xác nhận mở khóa' }).click();
  await unlockModal.waitFor({ state: 'hidden', timeout: 5000 });
  await dPage.waitForSelector('[data-testid="relock-month-2026-10"]', { timeout: 8000 });

  // Go back to Tài chính -> Chi phí and click Ghi sổ
  await dPage.getByRole('button', { name: 'Tài chính', exact: true }).first().click();
  await dPage.waitForTimeout(300);
  await dPage.getByRole('button', { name: 'Chi phí', exact: true }).first().click();
  await dPage.waitForSelector('[data-testid="post-all-unlocked-expenses-btn"]', { timeout: 8000 });
  await dPage.locator('[data-testid="post-all-unlocked-expenses-btn"]').click();
  await dPage.waitForTimeout(800);

  octSum = (await fsMod.getDoc(fsMod.doc(dbSa, 'monthly_summaries', '2026-10'))).data();
  assert(octSum.expenses?.total === 1500000, `Expected 2026-10 expenses=1500000 after posting, got ${octSum.expenses?.total}`);

  // Relock 2026-10
  await dPage.getByRole('button', { name: 'Báo cáo', exact: true }).first().click();
  await dPage.waitForTimeout(300);
  await dPage.locator('[data-testid="report-tab-monthly"]').click();
  await dPage.waitForSelector('[data-testid="relock-month-2026-10"]', { timeout: 8000 });
  await dPage.locator('[data-testid="relock-month-2026-10"]').click();
  await dPage.waitForSelector('[data-testid="unlock-month-2026-10"]', { timeout: 10000 });

  octSum = (await fsMod.getDoc(fsMod.doc(dbSa, 'monthly_summaries', '2026-10'))).data();
  assert(octSum.isLocked === true && octSum.expenses?.total === 1500000, '2026-10 must be relocked with 1,500,000 expenses');
  await dPage.screenshot({ path: path.join(outDir, 'test3_unlocked_posted_and_relocked.png'), fullPage: true });

  const dOverflow = await dPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!dOverflow, 'Desktop horizontal overflow detected');
  await dCtx.close();

  // --- MOBILE 390x844 ---
  const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mPage = await mCtx.newPage();
  mPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`mobile: ${m.text()}`); });
  mPage.on('pageerror', (e) => pageErrors.push(`mobile: ${e.message}`));

  await mPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await mPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  await mPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('owner_emu');
  await mPage.locator('input[type="password"]').first().fill('OwnerEmu#2026');
  await mPage.locator('button[type="submit"]').first().click();
  await mPage.waitForSelector('header h1', { timeout: 20000 });
  await mPage.waitForTimeout(500);

  await mPage.locator('header button:visible').first().click();
  await mPage.waitForTimeout(300);
  await mPage.locator('div.fixed button:visible').filter({ hasText: 'Tài chính' }).first().click();
  await mPage.waitForTimeout(300);
  await mPage.getByRole('button', { name: 'Chi phí', exact: true }).first().click();
  await mPage.waitForSelector('input[placeholder="Số tiền chi..."]', { timeout: 10000 });
  await mPage.screenshot({ path: path.join(outDir, 'mobile_390x844_expenses.png'), fullPage: true });

  const mOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!mOverflow, 'Mobile horizontal overflow detected');
  await mCtx.close();

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

  console.log('EXPENSES_CRUD_UNPOSTED_QA_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
