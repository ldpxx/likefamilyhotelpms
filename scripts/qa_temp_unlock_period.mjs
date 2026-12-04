import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();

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
const appSa = appMod.initializeApp(emuConfig, 'UnlockQaSa');
const appOwn = appMod.initializeApp(emuConfig, 'UnlockQaOwn');
const appRec = appMod.initializeApp(emuConfig, 'UnlockQaRec');
const authSa = authMod.getAuth(appSa);
const authOwn = authMod.getAuth(appOwn);
const authRec = authMod.getAuth(appRec);
authMod.connectAuthEmulator(authSa, 'http://127.0.0.1:9099', { disableWarnings: true });
authMod.connectAuthEmulator(authOwn, 'http://127.0.0.1:9099', { disableWarnings: true });
authMod.connectAuthEmulator(authRec, 'http://127.0.0.1:9099', { disableWarnings: true });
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
const recCred = await authMod.createUserWithEmailAndPassword(authRec, 'rec_emu@likefamilyhotel.com', 'RecEmu#2026');
await fsMod.setDoc(fsMod.doc(dbSa, 'staff_users', recCred.user.uid), {
  uid: recCred.user.uid, username: 'rec_emu', email: 'rec_emu@likefamilyhotel.com',
  fullName: 'Lễ Tân (Emulator)', phone: '0900000002', role: 'receptionist', authSource: 'firebase_staff',
  isActive: true, mustChangePassword: false, permissions: fullPerms, createdAt: new Date().toISOString(),
});

const backup = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'backups/firestore_backup_pre_golive_2026-11-28.json'), 'utf8'));
for (const col of ['hotel_config', 'form_templates', 'room_types', 'rooms']) {
  for (const [docId, data] of Object.entries(backup.collections[col] || {})) {
    await fsMod.setDoc(fsMod.doc(dbSa, col, docId), data);
  }
}
await fsMod.setDoc(fsMod.doc(dbSa, 'hotel_config', 'main'), { accountingLockDate: '2026-10-31' }, { merge: true });
await fsMod.setDoc(fsMod.doc(dbSa, 'monthly_summaries', '2026-10'), {
  month: '2026-10',
  currency: 'VND',
  version: 1,
  revenue: { room: 0, servicesByGroup: { food: 0, drink: 0, service: 0, surcharge: 0 }, surcharges: 0, cancellationFees: 0, total: 0 },
  expenses: { operating: 0, maintenance: 0, other: 0, total: 0 },
  occupancy: { soldNights: 0, hourlyCount: 0, availableNights: 465, occupancyRate: 0, adr: 0, revpar: 0 },
  cashFlow: { cashIn: 0, bankIn: 0, cardIn: 0, cashOut: 0, bankOut: 0, netCashFlow: 0 },
  ota: { receivable: 0, settled: 0, adjustments: 0 },
  reconciliation: { status: 'reconciled', sourceBookingCount: 0, sourceTxCount: 0, lastRebuiltAt: new Date().toISOString(), lastRebuiltBy: 'seed', checksum: 'seed' },
  updatedAt: new Date().toISOString(),
});

const PORT = 4187;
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
  // --- TEST 1: RECEPTIONIST BLOCKED ---
  const rCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const rPage = await rCtx.newPage();
  rPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`rec: ${m.text()}`); });
  rPage.on('pageerror', (e) => pageErrors.push(`rec: ${e.message}`));

  await rPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await rPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  await rPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('rec_emu');
  await rPage.locator('input[type="password"]').first().fill('RecEmu#2026');
  await rPage.locator('button[type="submit"]').first().click();
  await rPage.waitForSelector('header h1', { timeout: 20000 });
  await rPage.waitForTimeout(500);

  await rPage.getByRole('button', { name: 'Tài chính' }).first().click();
  await rPage.waitForTimeout(300);
  await rPage.getByRole('button', { name: 'Chi phí', exact: true }).first().click();
  await rPage.waitForSelector('input[placeholder="Số tiền chi..."]', { timeout: 8000 });
  await rPage.locator('input[placeholder="Số tiền chi..."]').fill('200000');
  await rPage.locator('form input[type="date"]').first().fill('2026-10-15');
  await rPage.locator('form button[type="submit"]').first().click();
  await rPage.waitForTimeout(400);
  const rBodyText = await rPage.locator('body').innerText();
  assert(rBodyText.includes('Kỳ kế toán tháng 10/2026 đã khóa sổ'), 'Receptionist should see locked period error');
  await rCtx.close();

  // --- TEST 2: OWNER UNLOCK -> ADD EXPENSE -> RELOCK (DESKTOP 1440x900) ---
  const oCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const oPage = await oCtx.newPage();
  oPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`owner: ${m.text()}`); });
  oPage.on('pageerror', (e) => pageErrors.push(`owner: ${e.message}`));

  await oPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await oPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  await oPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('owner_emu');
  await oPage.locator('input[type="password"]').first().fill('OwnerEmu#2026');
  await oPage.locator('button[type="submit"]').first().click();
  await oPage.waitForSelector('header h1', { timeout: 20000 });
  await oPage.waitForTimeout(500);

  // A) Try adding 15/10/2026 while locked -> owner guidance message
  await oPage.getByRole('button', { name: 'Tài chính' }).first().click();
  await oPage.waitForTimeout(300);
  await oPage.getByRole('button', { name: 'Chi phí', exact: true }).first().click();
  await oPage.waitForSelector('input[placeholder="Số tiền chi..."]', { timeout: 8000 });
  await oPage.locator('input[placeholder="Số tiền chi..."]').fill('500000');
  await oPage.locator('form input[type="date"]').first().fill('2026-10-15');
  await oPage.locator('form button[type="submit"]').first().click();
  await oPage.waitForTimeout(400);
  const lockWarnText = await oPage.locator('body').innerText();
  assert(
    lockWarnText.includes('Tháng 10/2026 đang khóa sổ') && lockWarnText.includes('mở khóa tạm thời'),
    'Owner should see temp unlock guidance message'
  );

  // B) Go to Báo cáo -> Báo cáo tháng -> Unlock 2026-10
  await oPage.getByRole('button', { name: 'Báo cáo', exact: true }).first().click();
  await oPage.waitForTimeout(300);
  await oPage.locator('[data-testid="report-tab-monthly"]').click();
  await oPage.waitForSelector('[data-testid="unlock-month-2026-10"]', { timeout: 10000 });
  await oPage.locator('[data-testid="unlock-month-2026-10"]').click();
  const unlockModal = oPage.locator('[data-testid="temp-unlock-month-modal"]');
  await unlockModal.waitFor({ state: 'visible', timeout: 5000 });
  await unlockModal.locator('input[type="text"]').fill('Bổ sung hóa đơn điện tháng 10');
  await unlockModal.getByRole('button', { name: 'Xác nhận mở khóa' }).click();
  await unlockModal.waitFor({ state: 'hidden', timeout: 5000 });
  await oPage.waitForSelector('[data-testid="monthly-temp-unlock-banner"]', { timeout: 8000 });
  await oPage.waitForSelector('[data-testid="relock-month-2026-10"]', { timeout: 8000 });

  // C) Go to Tài chính -> Chi phí -> see banner & add 500.000đ for 15/10/2026
  await oPage.getByRole('button', { name: 'Tài chính' }).first().click();
  await oPage.waitForTimeout(300);
  await oPage.getByRole('button', { name: 'Chi phí', exact: true }).first().click();
  await oPage.waitForSelector('[data-testid="expenses-temp-unlock-banner"]', { timeout: 8000 });
  await oPage.locator('input[placeholder="Số tiền chi..."]').fill('500000');
  await oPage.locator('form input[type="date"]').first().fill('2026-10-15');
  await oPage.locator('form button[type="submit"]').first().click();
  await oPage.waitForTimeout(700);

  // D) Return to Báo cáo tháng -> Click Khóa sổ lại -> Reconcile & Lock
  await oPage.getByRole('button', { name: 'Báo cáo', exact: true }).first().click();
  await oPage.waitForTimeout(300);
  await oPage.locator('[data-testid="report-tab-monthly"]').click();
  await oPage.waitForSelector('[data-testid="relock-month-2026-10"]', { timeout: 8000 });
  await oPage.locator('[data-testid="relock-month-2026-10"]').click();
  await oPage.waitForSelector('[data-testid="unlock-month-2026-10"]', { timeout: 10000 });

  const sumSnap = await fsMod.getDoc(fsMod.doc(dbSa, 'monthly_summaries', '2026-10'));
  const sumData = sumSnap.data();
  assert(sumData.isLocked === true && sumData.tempUnlocked === false, `Expected 2026-10 relocked, got ${JSON.stringify(sumData)}`);
  assert(sumData.expenses?.total === 500000, `Expected 2026-10 expenses.total === 500000, got ${sumData.expenses?.total}`);

  const dOverflow = await oPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!dOverflow, 'Desktop horizontal overflow detected');
  await oCtx.close();

  // --- TEST 3: MOBILE 390x844 ---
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
  await mPage.locator('div.fixed button:visible').filter({ hasText: 'Báo cáo' }).first().click();
  await mPage.waitForTimeout(300);
  await mPage.getByRole('button', { name: 'Báo cáo tháng' }).first().click();
  await mPage.waitForSelector('[data-testid="unlock-month-2026-10"]', { timeout: 10000 });

  const mOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!mOverflow, 'Mobile horizontal overflow detected');
  await mCtx.close();

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

  console.log('TEMP_UNLOCK_PERIOD_QA_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
