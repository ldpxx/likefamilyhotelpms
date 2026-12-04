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
const appSa = appMod.initializeApp(emuConfig, 'RecExpQaSa');
const appOwn = appMod.initializeApp(emuConfig, 'RecExpQaOwn');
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

const PORT = 4186;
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
  await dPage.waitForTimeout(400);
  await dPage.getByRole('button', { name: 'Chi phí định kỳ' }).first().click();
  await dPage.waitForSelector('[data-testid="add-recurring-expense-btn"]', { timeout: 10000 });
  await dPage.waitForTimeout(500);

  const initTotal = await dPage.locator('[data-testid="recurring-total-monthly"]').innerText();
  assert(initTotal.includes('44.350.000'), `Expected initial total 44.350.000, got ${initTotal}`);

  // 1) ADD: Phí thu gom rác & vệ sinh (300.000đ, Tiền mặt, Ngày 12)
  await dPage.locator('[data-testid="add-recurring-expense-btn"]').click();
  const modal = dPage.locator('[data-testid="recurring-expense-modal"]');
  await modal.waitFor({ state: 'visible', timeout: 5000 });
  await modal.locator('input[placeholder*="Phí thu gom rác"]').fill('Phí thu gom rác & vệ sinh');
  await modal.locator('select').nth(0).selectOption('Vệ sinh / Rác');
  await modal.locator('select').nth(1).selectOption('cash');
  await modal.locator('input[placeholder="300.000"]').fill('300000');
  await modal.locator('input[type="number"]').fill('12');
  await modal.getByRole('button', { name: 'Thêm vào danh mục' }).click();
  await modal.waitFor({ state: 'hidden', timeout: 5000 });
  await dPage.waitForTimeout(400);

  const afterAddTotal = await dPage.locator('[data-testid="recurring-total-monthly"]').innerText();
  assert(afterAddTotal.includes('44.650.000'), `Expected 44.650.000 after add, got ${afterAddTotal}`);

  // 2) EDIT: rec_pms 500.000 -> 650.000 (+150.000 => 44.800.000)
  await dPage.locator('[data-testid="edit-recurring-rec_pms"]').click();
  await modal.waitFor({ state: 'visible', timeout: 5000 });
  await modal.locator('input[placeholder="300.000"]').fill('650000');
  await modal.getByRole('button', { name: 'Lưu thay đổi' }).click();
  await modal.waitFor({ state: 'hidden', timeout: 5000 });
  await dPage.waitForTimeout(400);

  const afterEditTotal = await dPage.locator('[data-testid="recurring-total-monthly"]').innerText();
  assert(afterEditTotal.includes('44.800.000'), `Expected 44.800.000 after edit, got ${afterEditTotal}`);

  // 3) ADD + DELETE test item (rec_net or new temp item)
  await dPage.locator('[data-testid="add-recurring-expense-btn"]').click();
  await modal.waitFor({ state: 'visible', timeout: 5000 });
  await modal.locator('input[placeholder*="Phí thu gom rác"]').fill('Khoản chi test tạm');
  await modal.locator('input[placeholder="300.000"]').fill('100000');
  await modal.getByRole('button', { name: 'Thêm vào danh mục' }).click();
  await modal.waitFor({ state: 'hidden', timeout: 5000 });
  await dPage.waitForTimeout(400);

  await dPage.locator('button[aria-label="Xóa Khoản chi test tạm"]').click();
  const delConfirm = dPage.locator('[data-testid="delete-recurring-confirm"]');
  await delConfirm.waitFor({ state: 'visible', timeout: 5000 });
  await delConfirm.getByRole('button', { name: 'Xóa khỏi danh mục' }).click();
  await delConfirm.waitFor({ state: 'hidden', timeout: 5000 });
  await dPage.waitForTimeout(400);

  const afterDelTotal = await dPage.locator('[data-testid="recurring-total-monthly"]').innerText();
  assert(afterDelTotal.includes('44.800.000'), `Expected 44.800.000 after deleting temp item, got ${afterDelTotal}`);

  // Verify Firestore single doc hotel_config/recurring_expenses
  const recSnap = await fsMod.getDoc(fsMod.doc(dbSa, 'hotel_config', 'recurring_expenses'));
  assert(recSnap.exists(), 'hotel_config/recurring_expenses should exist in Firestore');
  const savedItems = recSnap.data().items || [];
  const garbageItem = savedItems.find((x) => x.name === 'Phí thu gom rác & vệ sinh');
  assert(Boolean(garbageItem) && garbageItem.amount === 300000 && garbageItem.dueDay === 12, 'Garbage item persisted in single doc');
  assert(!savedItems.some((x) => x.name === 'Khoản chi test tạm'), 'Deleted temp item should not exist in Firestore');

  // 4) Create expense for this period -> badge + Expenses tab + Monthly report
  await dPage.locator(`[data-testid="create-recurring-tx-${garbageItem.id}"]`).click();
  await dPage.waitForSelector(`[data-testid="recurring-created-badge-${garbageItem.id}"]`, { timeout: 8000 });

  // Switch to Tài chính -> Chi phí
  await dPage.getByRole('button', { name: 'Chi phí', exact: true }).first().click();
  await dPage.waitForTimeout(500);
  const expText = await dPage.locator('main').innerText();
  assert(expText.includes('Phí thu gom rác & vệ sinh') && expText.includes('300.000'), 'Created recurring expense must appear in Tài chính -> Chi phí');

  // Switch to Báo cáo -> Báo cáo tháng
  await dPage.getByRole('button', { name: 'Báo cáo' }).first().click();
  await dPage.waitForTimeout(400);
  await dPage.getByRole('button', { name: 'Báo cáo tháng' }).first().click();
  await dPage.waitForTimeout(600);
  const monthlyText = await dPage.locator('main').innerText();
  assert(monthlyText.includes('300.000'), 'Monthly report should reflect the 300.000đ expense');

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
  await mPage.waitForTimeout(600);

  await mPage.locator('header button:visible').first().click();
  await mPage.waitForTimeout(300);
  await mPage.locator('div.fixed button:visible').filter({ hasText: 'Tài chính' }).first().click();
  await mPage.waitForTimeout(400);
  await mPage.getByRole('button', { name: 'Chi phí định kỳ' }).first().click();
  await mPage.waitForSelector('[data-testid="add-recurring-expense-btn"]', { timeout: 10000 });
  await mPage.waitForTimeout(400);

  const mOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!mOverflow, 'Mobile horizontal overflow detected');
  await mCtx.close();

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

  console.log('RECURRING_EXPENSES_CRUD_QA_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
