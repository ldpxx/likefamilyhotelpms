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
const appSa = appMod.initializeApp(emuConfig, 'HkQaSa');
const appOwn = appMod.initializeApp(emuConfig, 'HkQaOwn');
const appHk = appMod.initializeApp(emuConfig, 'HkQaStaff');
const authSa = authMod.getAuth(appSa);
const authOwn = authMod.getAuth(appOwn);
const authHk = authMod.getAuth(appHk);
authMod.connectAuthEmulator(authSa, 'http://127.0.0.1:9099', { disableWarnings: true });
authMod.connectAuthEmulator(authOwn, 'http://127.0.0.1:9099', { disableWarnings: true });
authMod.connectAuthEmulator(authHk, 'http://127.0.0.1:9099', { disableWarnings: true });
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
const hkCred = await authMod.createUserWithEmailAndPassword(authHk, 'hk_emu@likefamilyhotel.com', 'HkEmu#2026');
await fsMod.setDoc(fsMod.doc(dbSa, 'staff_users', hkCred.user.uid), {
  uid: hkCred.user.uid, username: 'hk_emu', email: 'hk_emu@likefamilyhotel.com',
  fullName: 'Cô Lan (Buồng phòng)', phone: '0900000003', role: 'housekeeping', authSource: 'firebase_staff',
  isActive: true, mustChangePassword: false,
  permissions: {
    canViewProfit: false, canEditPrice: false, canUndoAction: false, canManageStaff: false,
    canCleanupPhotos: false, canFullBackup: false, canEditFormTemplates: false, canManageConfig: false,
  },
  createdAt: new Date().toISOString(),
});

const backup = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'backups/firestore_backup_pre_golive_2026-11-28.json'), 'utf8'));
for (const col of ['hotel_config', 'form_templates', 'room_types', 'rooms']) {
  for (const [docId, data] of Object.entries(backup.collections[col] || {})) {
    await fsMod.setDoc(fsMod.doc(dbSa, col, docId), data);
  }
}

// Reset all rooms to clean first, then seed priority scenario
for (const docId of Object.keys(backup.collections.rooms || {})) {
  await fsMod.updateDoc(fsMod.doc(dbSa, 'rooms', docId), { hkStatus: 'clean', housekeepingStatus: 'CLEAN', note: '', housekeepingNote: '' });
}
await fsMod.updateDoc(fsMod.doc(dbSa, 'rooms', 'room_202'), { hkStatus: 'dirty', housekeepingStatus: 'DIRTY' });
await fsMod.updateDoc(fsMod.doc(dbSa, 'rooms', 'room_203'), { hkStatus: 'dirty', housekeepingStatus: 'DIRTY' });
await fsMod.updateDoc(fsMod.doc(dbSa, 'rooms', 'room_204'), { hkStatus: 'dirty', housekeepingStatus: 'DIRTY' });

const addD = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const today = addD(0);
const nowIso = new Date().toISOString();

const seedBookings = [
  // P.201 in_house -> will be checked out in Test 2
  { id: 'hk_b_201', code: 'LIK00911', roomId: 'room_201', rn: '201', guest: 'Khách Trả 201', status: 'in_house', ci: addD(-1), co: today, ciTime: '14:00', coTime: '12:00' },
  // P.202 dirty + arrival 13:00 (Priority 1 - first)
  { id: 'hk_b_202', code: 'LIK00912', roomId: 'room_202', rn: '202', guest: 'Khách Đến 13h', status: 'reserved', ci: today, co: addD(2), ciTime: '13:00', coTime: '12:00' },
  // P.203 dirty + arrival 15:00 (Priority 1 - second)
  { id: 'hk_b_203', code: 'LIK00913', roomId: 'room_203', rn: '203', guest: 'Khách Đến 15h', status: 'reserved', ci: today, co: addD(2), ciTime: '15:00', coTime: '12:00' },
  // P.204 dirty + checked_out today (Priority 2)
  { id: 'hk_b_204', code: 'LIK00914', roomId: 'room_204', rn: '204', guest: 'Khách Đã Trả 204', status: 'checked_out', ci: addD(-2), co: today, ciTime: '14:00', coTime: '10:30' },
  // P.301 clean + stayover (Priority 3)
  { id: 'hk_b_301', code: 'LIK00915', roomId: 'room_301', rn: '301', guest: 'Khách Lưu Trú 301', status: 'in_house', ci: addD(-1), co: addD(2), ciTime: '14:00', coTime: '12:00' },
];
for (const s of seedBookings) {
  await fsMod.setDoc(fsMod.doc(dbSa, 'bookings', s.id), {
    id: s.id, bookingCode: s.code, roomId: s.roomId, roomNumber: s.rn,
    roomTypeId: 'rt_dbl_balk', roomTypeName: 'Phòng Đôi Ban Công', bookingMode: 'daily',
    status: s.status, source: 'walk_in', checkIn: s.ci, checkOut: s.co,
    checkInTime: s.ciTime, checkOutTime: s.coTime, nights: 2,
    primaryGuestId: `g_${s.id}`, primaryGuestName: s.guest, primaryGuestNormalizedName: s.guest.toLowerCase(),
    grossRoomTotal: s.id === 'hk_b_201' ? 0 : 1000000, serviceTotal: 0, hourlySurcharge: 0, depositPaid: 0, guestPaid: 0, paidAmount: 0,
    paymentMethod: 'cash', otaSettlementStatus: 'not_applicable', dailyRates: s.id === 'hk_b_201' ? [] : [{ date: s.ci, rate: 500000 }],
    services: [], occupantCount: 1, occupants: [], createdAt: nowIso, updatedAt: nowIso,
  });
}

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
  // --- TEST 1: HOUSEKEEPING ROLE ISOLATION (DESKTOP + MOBILE 390x844) ---
  const hkCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const hkPage = await hkCtx.newPage();
  hkPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`hk: ${m.text()}`); });
  hkPage.on('pageerror', (e) => pageErrors.push(`hk: ${e.message}`));

  await hkPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await hkPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  await hkPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('hk_emu');
  await hkPage.locator('input[type="password"]').first().fill('HkEmu#2026');
  await hkPage.locator('button[type="submit"]').first().click();
  await hkPage.waitForSelector('[data-testid="housekeeping-view"]', { timeout: 20000 });
  await hkPage.waitForTimeout(400);

  // Verify header hides + Đặt phòng mới
  assert((await hkPage.getByRole('button', { name: /\+ Đặt phòng mới/i }).count()) === 0, 'Housekeeping must not see + Đặt phòng mới');

  // Open mobile drawer and verify ONLY Buồng phòng menu item exists
  await hkPage.locator('header button:visible').first().click();
  await hkPage.waitForSelector('[data-testid="mobile-nav-housekeeping"]', { timeout: 5000 });
  const mobileNavCount = await hkPage.locator('[data-testid^="mobile-nav-"]').count();
  assert(mobileNavCount === 1, `Expected ONLY 1 mobile nav item for housekeeping, got ${mobileNavCount}`);
  assert((await hkPage.locator('[data-testid="mobile-nav-housekeeping"]').count()) === 1, 'Expected mobile-nav-housekeeping');
  await hkPage.locator('[data-testid="mobile-nav-housekeeping"]').click();
  await hkPage.waitForTimeout(200);

  // Verify mobile 0px overflow
  const hkOverflow = await hkPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!hkOverflow, 'Housekeeping mobile horizontal overflow detected');
  await hkCtx.close();

  // --- TEST 2 & 3: OWNER CHECK-OUT AUTO-DIRTY + CALENDAR QUICK EDIT + PRIORITY ORDER ---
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
  await oPage.waitForTimeout(600);

  // Test 3a: Open Buồng phòng -> verify priority order: 202 (13:00) -> 203 (15:00) -> 204 (vacant) -> 301 (stayover)
  await oPage.locator('[data-testid="sidebar-nav-housekeeping"]').click();
  await oPage.waitForSelector('[data-testid="hk-priority-list"]', { timeout: 10000 });
  const cardOrder = await oPage
    .locator('[data-testid="hk-priority-list"] [data-testid^="hk-card-"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  const idx202 = cardOrder.indexOf('hk-card-202');
  const idx203 = cardOrder.indexOf('hk-card-203');
  const idx204 = cardOrder.indexOf('hk-card-204');
  const idx301 = cardOrder.indexOf('hk-card-301');
  assert(idx202 !== -1 && idx202 < idx203 && idx203 < idx204 && idx204 < idx301, `Unexpected priority order: ${JSON.stringify(cardOrder)}`);

  // Badge count before cleaning 202
  const badgeBefore = Number(await oPage.locator('[data-testid="nav-badge-housekeeping"]').innerText());
  await oPage.locator('[data-testid="hk-mark-clean-202"]').click();
  await oPage.waitForTimeout(600);
  const badgeAfter = Number(await oPage.locator('[data-testid="nav-badge-housekeeping"]').innerText());
  assert(badgeAfter === badgeBefore - 1, `Expected badge to decrease from ${badgeBefore} to ${badgeBefore - 1}, got ${badgeAfter}`);

  // Test 2a: Check out P.201 via Đơn, Đoàn & ASM -> BookingDetailModal -> Trả phòng
  await oPage.locator('[data-testid="sidebar-nav-bookings"]').click();
  await oPage.waitForTimeout(500);
  await oPage.locator('tr', { hasText: 'LIK00911' }).first().click();
  await oPage.waitForSelector('[data-testid="booking-detail-tab-details"]', { timeout: 10000 });
  await oPage.locator('[data-testid="detail-primary-action-btn"]').click();
  await oPage.waitForTimeout(1200);
  // Close modal if still open
  const closeBtn = oPage.locator('[data-testid="booking-detail-close-btn"]');
  if (await closeBtn.isVisible().catch(() => false)) await closeBtn.click();

  const r201Snap = await fsMod.getDoc(fsMod.doc(dbSa, 'rooms', 'room_201'));
  assert(r201Snap.data().hkStatus === 'dirty' && r201Snap.data().housekeepingStatus === 'DIRTY', `Expected P.201 auto dirty on checkout, got ${JSON.stringify(r201Snap.data())}`);

  // Test 2b: Open Lịch Calendar -> Click P.201 -> change to Đang dọn + note -> Save
  await oPage.locator('[data-testid="sidebar-nav-calendar"]').click();
  await oPage.waitForSelector('[data-testid="calendar-room-cell-201"]', { timeout: 10000 });
  await oPage.locator('[data-testid="calendar-room-cell-201"]').click();
  const hkEditor = oPage.locator('[data-testid="calendar-hk-editor"]');
  await hkEditor.waitFor({ state: 'visible', timeout: 5000 });
  await hkEditor.locator('[data-testid="calendar-hk-opt-cleaning"]').click();
  await hkEditor.locator('input[type="text"]').fill('Đang thay ga P.201');
  assert(await hkEditor.isVisible(), 'Calendar HK editor closed unexpectedly while editing');
  await hkEditor.locator('[data-testid="calendar-hk-save-btn"]').click();
  await hkEditor.waitFor({ state: 'hidden', timeout: 5000 });
  await oPage.waitForTimeout(500);

  const r201After = (await fsMod.getDoc(fsMod.doc(dbSa, 'rooms', 'room_201'))).data();
  assert(r201After.hkStatus === 'cleaning' && r201After.housekeepingNote === 'Đang thay ga P.201', `Expected P.201 cleaning + note, got ${JSON.stringify(r201After)}`);

  const dOverflow = await oPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!dOverflow, 'Desktop horizontal overflow detected');
  await oCtx.close();

  // --- TEST 2c: MOBILE 390x844 CALENDAR HK BOTTOM SHEET ---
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
  await mPage.locator('[data-testid="mobile-nav-calendar"]').click();
  await mPage.waitForSelector('[data-testid="calendar-room-cell-201"]', { timeout: 10000 });
  await mPage.locator('[data-testid="calendar-room-cell-201"]').click();
  const mHkEditor = mPage.locator('[data-testid="calendar-hk-editor"]');
  await mHkEditor.waitFor({ state: 'visible', timeout: 5000 });
  await mHkEditor.locator('[data-testid="calendar-hk-opt-clean"]').click();
  await mHkEditor.locator('input[type="text"]').fill('');
  assert(await mHkEditor.isVisible(), 'Mobile Calendar HK bottom sheet closed unexpectedly');
  await mHkEditor.locator('[data-testid="calendar-hk-save-btn"]').click();
  await mHkEditor.waitFor({ state: 'hidden', timeout: 5000 });

  const mOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!mOverflow, 'Mobile Calendar horizontal overflow detected');
  await mCtx.close();

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

  console.log('HOUSEKEEPING_SUITE_QA_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
