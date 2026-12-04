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
const appSa = appMod.initializeApp(emuConfig, 'MobFilterQaSa');
const appOwn = appMod.initializeApp(emuConfig, 'MobFilterQaOwn');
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

const addD = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const nowIso = new Date().toISOString();
await fsMod.setDoc(fsMod.doc(dbSa, 'bookings', 'mf_1'), {
  id: 'mf_1', bookingCode: 'LIK00901', roomId: 'room_202', roomNumber: '202',
  roomTypeId: 'rt_dbl_balk', roomTypeName: 'Phòng Đôi Ban Công', bookingMode: 'daily',
  status: 'in_house', source: 'walk_in', checkIn: addD(-1), checkOut: addD(3), nights: 4,
  primaryGuestId: 'g_mf_1', primaryGuestName: 'Nguyễn Văn A', primaryGuestNormalizedName: 'nguyen van a',
  primaryGuestPhone: '', primaryGuestIdNumber: '', grossRoomTotal: 2000000, serviceTotal: 0,
  hourlySurcharge: 0, depositPaid: 0, guestPaid: 2000000, paymentMethod: 'cash',
  otaSettlementStatus: 'not_applicable', dailyRates: [{ date: addD(-1), rate: 500000 }],
  services: [], occupantCount: 1, hasPendingAsm: false, hasStayPermitAlert: false,
  occupants: [], createdAt: nowIso, updatedAt: nowIso,
});

const PORT = 4185;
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
  // --- TEST 1: MOBILE 390x844 ---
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
  await mPage.waitForTimeout(800);

  await mPage.locator('header button:visible').first().click();
  await mPage.waitForTimeout(300);
  await mPage.locator('div.fixed button:visible').filter({ hasText: 'Lịch Calendar' }).first().click();
  await mPage.waitForSelector('[data-testid="mobile-calendar-topbar"]', { timeout: 10000 });
  await mPage.waitForTimeout(500);

  // Open Mobile Filter & Display Modal
  await mPage.locator('button[aria-label="Bộ lọc và hiển thị"]').click();
  const modal = mPage.locator('[data-testid="calendar-display-popover"]');
  await modal.waitFor({ state: 'visible', timeout: 5000 });

  // 1) Switch view mode -> 14 ngày -> 30 ngày
  await modal.getByRole('button', { name: '14 ngày', exact: true }).click();
  assert(await modal.isVisible(), 'Modal closed after clicking 14 ngày');
  await modal.getByRole('button', { name: '30 ngày', exact: true }).click();
  assert(await modal.isVisible(), 'Modal closed after clicking 30 ngày');

  // 2) Switch Group By -> Loại phòng
  await modal.getByRole('button', { name: 'Loại phòng', exact: true }).click();
  assert(await modal.isVisible(), 'Modal closed after clicking Loại phòng group');

  // 3) Select Floor -> Tầng 2 (or first non-all floor option)
  const floorSelect = modal.locator('select[aria-label="Lọc theo tầng"]');
  const floorOptions = await floorSelect.locator('option').allInnerTexts();
  const targetFloor = floorOptions.find((t) => t.includes('2')) || floorOptions[1];
  await floorSelect.selectOption({ label: targetFloor });
  assert(await modal.isVisible(), 'Modal closed after selecting Tầng');

  // 4) Select Room Type -> keep 'all' after toggling once
  const rtSelect = modal.locator('select[aria-label="Lọc theo loại phòng"]');
  const rtValues = await rtSelect.locator('option').evaluateAll((opts) => opts.map((o) => o.value));
  if (rtValues.length > 1) {
    await rtSelect.selectOption(rtValues[1]);
    assert(await modal.isVisible(), 'Modal closed after selecting Loại phòng');
    await rtSelect.selectOption('all');
    assert(await modal.isVisible(), 'Modal closed after resetting Loại phòng');
  }

  // 5) Toggle Color By -> Nguồn đặt
  await modal.getByRole('button', { name: 'Nguồn đặt', exact: true }).click();
  assert(await modal.isVisible(), 'Modal closed after clicking Nguồn đặt');

  // 6) Tick checkbox "Hiện tên loại phòng dưới số phòng"
  const subCheckbox = modal.locator('input[type="checkbox"]');
  await subCheckbox.check();
  assert(await modal.isVisible(), 'Modal closed after checking showMobileRoomType');

  // 7) Type into search input
  const searchInput = modal.locator('input[placeholder*="Tìm mã ĐP"]');
  await searchInput.fill('202');
  assert(await modal.isVisible(), 'Modal closed after typing into search input');

  // Verify sticky Apply button is visible inside viewport
  const applyBtn = modal.getByRole('button', { name: 'Áp dụng & Xem lịch' });
  const applyBox = await applyBtn.boundingBox();
  assert(applyBox && applyBox.y + applyBox.height <= 844, `Apply button outside viewport: ${JSON.stringify(applyBox)}`);

  // Click Apply -> modal closes and calendar reflects filters
  await applyBtn.click();
  await modal.waitFor({ state: 'hidden', timeout: 5000 });
  await mPage.waitForTimeout(300);

  const afterApply = await mPage.evaluate(() => {
    const roomRows = Array.from(document.querySelectorAll('[data-testid^="calendar-room-row-"]')).map((el) =>
      el.getAttribute('data-testid')
    );
    const hasRoomTypeHeader = Boolean(document.querySelector('[data-testid="calendar-group-header-room_type"]'));
    const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    return { roomRows, hasRoomTypeHeader, overflow };
  });

  assert(afterApply.roomRows.length === 1 && afterApply.roomRows[0] === 'calendar-room-row-202', `Expected only room 202 after filter, got ${JSON.stringify(afterApply.roomRows)}`);
  assert(afterApply.hasRoomTypeHeader, 'Expected group-by room_type header after apply');
  assert(!afterApply.overflow, 'Mobile horizontal overflow detected after apply');

  await mCtx.close();

  // --- TEST 2: DESKTOP 1440x900 ---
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
  await dPage.waitForTimeout(800);

  await dPage.getByRole('button', { name: 'Lịch Calendar' }).first().click();
  await dPage.waitForSelector('[data-testid="calendar-sticky-corner"]', { timeout: 10000 });
  await dPage.waitForTimeout(400);

  await dPage.getByRole('button', { name: /Hiển thị/i }).first().click();
  const dPopover = dPage.locator('[data-testid="calendar-display-popover"]');
  await dPopover.waitFor({ state: 'visible', timeout: 5000 });
  await dPopover.getByRole('button', { name: 'Thu gọn', exact: true }).click();
  assert(await dPopover.isVisible(), 'Desktop popover closed unexpectedly');
  const dOverflow = await dPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!dOverflow, 'Desktop horizontal overflow detected');
  await dCtx.close();

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

  console.log('MOBILE_CALENDAR_FILTER_MODAL_QA_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
