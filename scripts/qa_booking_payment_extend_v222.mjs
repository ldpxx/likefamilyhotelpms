import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/BOOKING_PAYMENT_EXTEND_v2.2.2');
fs.mkdirSync(outDir, { recursive: true });

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);
const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const appSa = appMod.initializeApp(emuConfig, 'PayExtSa');
const appOwn = appMod.initializeApp(emuConfig, 'PayExtOwn');
const authSa = authMod.getAuth(appSa);
const authOwn = authMod.getAuth(appOwn);
authMod.connectAuthEmulator(authSa, 'http://127.0.0.1:9099', { disableWarnings: true });
authMod.connectAuthEmulator(authOwn, 'http://127.0.0.1:9099', { disableWarnings: true });
const dbSa = fsMod.getFirestore(appSa);
fsMod.connectFirestoreEmulator(dbSa, '127.0.0.1', 8080);

const fullPerms = {
  canViewProfit: true,
  canEditPrice: true,
  canUndoAction: true,
  canManageStaff: true,
  canCleanupPhotos: true,
  canFullBackup: true,
  canEditFormTemplates: true,
  canManageConfig: true,
};

const saCred = await authMod.createUserWithEmailAndPassword(authSa, 'ducphuong84@gmail.com', 'DemoSa#2026');
await fsMod.setDoc(fsMod.doc(dbSa, 'system_meta', 'bootstrap'), {
  adminInitialized: true,
  superAdminUid: saCred.user.uid,
  ownerUid: saCred.user.uid,
  superAdminEmail: 'ducphuong84@gmail.com',
  initializedAt: new Date().toISOString(),
});
await fsMod.setDoc(fsMod.doc(dbSa, 'staff_users', saCred.user.uid), {
  uid: saCred.user.uid,
  username: 'ducphuong84',
  email: 'ducphuong84@gmail.com',
  fullName: 'SuperAdmin Gốc',
  phone: '',
  role: 'superadmin',
  authSource: 'firebase_superadmin',
  isActive: true,
  permissions: fullPerms,
  createdAt: new Date().toISOString(),
});
const ownCred = await authMod.createUserWithEmailAndPassword(authOwn, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');
await fsMod.setDoc(fsMod.doc(dbSa, 'staff_users', ownCred.user.uid), {
  uid: ownCred.user.uid,
  username: 'owner_emu',
  email: 'owner_emu@likefamilyhotel.com',
  fullName: 'Chủ Khách Sạn (Emulator)',
  phone: '0900000001',
  role: 'owner',
  authSource: 'firebase_staff',
  isActive: true,
  mustChangePassword: false,
  permissions: fullPerms,
  createdAt: new Date().toISOString(),
});

const backup = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'backups/firestore_backup_pre_golive_2026-11-28.json'), 'utf8'));
for (const col of ['hotel_config', 'form_templates', 'room_types', 'rooms']) {
  for (const [docId, data] of Object.entries(backup.collections[col] || {})) {
    await fsMod.setDoc(fsMod.doc(dbSa, col, docId), data);
  }
}

const addD = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const makeDailyRates = (startOffset, nights, rate) =>
  Array.from({ length: nights }, (_, i) => ({ date: addD(startOffset + i), rate }));
const nowIso = new Date().toISOString();

// 1. Seed Daria Shvetsova + LIK00842 (P.502, Expedia OTA Collect + 20.000đ desk payment + Đổi PTTT pair)
// Intentionally seed with guestPaid: 0 (the historical unhealed bug) to verify both UI calculation AND automatic Firestore healing!
await fsMod.setDoc(fsMod.doc(dbSa, 'guests', 'g_daria'), {
  id: 'g_daria',
  guestCategory: 'foreigner',
  fullName: 'Daria Shvetsova',
  normalizedName: 'daria shvetsova',
  phone: '0933112233',
  normalizedPhone: '0933112233',
  gender: 'Nữ',
  dob: '1995-04-10',
  nationality: 'RU',
  idType: 'passport',
  idNumber: '751234567',
  totalStays: 1,
  totalSpent: 1947800,
  createdAt: nowIso,
  updatedAt: nowIso,
});

await fsMod.setDoc(fsMod.doc(dbSa, 'bookings', 'gh_LIK00842'), {
  id: 'gh_LIK00842',
  bookingCode: 'LIK00842',
  gohostBookingCode: 'LIK00842',
  bookingMode: 'daily',
  checkIn: addD(-3),
  checkOut: addD(0),
  checkInTime: '14:00',
  checkOutTime: '12:00',
  nights: 3,
  primaryGuestId: 'g_daria',
  primaryGuestName: 'Daria Shvetsova',
  primaryGuestNormalizedName: 'daria shvetsova',
  primaryGuestPhone: '0933112233',
  primaryGuestIdNumber: '751234567',
  occupants: [
    {
      occupantId: 'occ_daria',
      guestId: 'g_daria',
      guestCategory: 'foreigner',
      fullName: 'Daria Shvetsova',
      phone: '0933112233',
      gender: 'Nữ',
      dob: '1995-04-10',
      nationality: 'RU',
      idType: 'passport',
      idNumber: '751234567',
      asmStatus: 'declared',
      isPrimary: true,
    },
  ],
  occupantCount: 2,
  hasForeigner: true,
  hasPendingAsm: false,
  hasStayPermitAlert: false,
  isReturningGuest: false,
  source: 'ota',
  otaChannel: 'Expedia',
  sourceLabel: 'Expedia',
  otaBookingRef: 'EXP-8422026',
  roomId: 'room_502',
  roomNumber: '502',
  floor: '5',
  roomTypeId: 'rt_sgl_win',
  roomTypeName: 'Phòng Đơn',
  dailyRates: makeDailyRates(-3, 3, 642600),
  grossRoomTotal: 1927800,
  otaCommissionAmount: 0,
  netRoomTotal: 1927800,
  serviceTotal: 20000,
  services: [
    { id: 'svc_suoi', name: 'Suối lớn', quantity: 1, unitPrice: 20000, total: 20000 },
  ],
  hourlySurcharge: 0,
  depositPaid: 0,
  guestPaid: 0, // Historical unhealed value from old migration
  paymentMethod: 'ota_debt',
  otaSettlementStatus: 'pending_ota',
  status: 'checked_out',
  createdAt: nowIso,
  updatedAt: nowIso,
  createdBy: 'owner_emu',
});

// Seed the original 20,000đ cash receipt + a reclassification pair (-20,000đ cash -> +20,000đ bank_transfer)
await fsMod.setDoc(fsMod.doc(dbSa, 'transactions', 'tx_lik00842_1'), {
  id: 'tx_lik00842_1',
  bookingId: 'gh_LIK00842',
  bookingCode: 'LIK00842',
  roomNumber: '502',
  groupId: null,
  type: 'payment',
  direction: 'in',
  category: 'Thanh toán tiền phòng & dịch vụ',
  amount: 20000,
  method: 'cash',
  date: addD(-1),
  status: 'active',
  createdAt: nowIso,
  createdByUid: 'owner_emu',
  createdByName: 'LE DUC PHUONG',
  note: 'Thu tiền Suối lớn • GoHost LIK00842',
});
await fsMod.setDoc(fsMod.doc(dbSa, 'transactions', 'tx_lik00842_reclass_out'), {
  id: 'tx_lik00842_reclass_out',
  bookingId: 'gh_LIK00842',
  bookingCode: 'LIK00842',
  roomNumber: '502',
  groupId: null,
  type: 'reclassification_out',
  direction: 'out',
  category: 'Điều chỉnh giảm PTTT cũ (Tiền mặt → Chuyển khoản / VietQR)',
  amount: 20000,
  method: 'cash',
  date: addD(0),
  status: 'active',
  relatedTransactionId: 'tx_lik00842_1',
  createdAt: nowIso,
  createdByUid: 'owner_emu',
  createdByName: 'LE DUC PHUONG',
  note: '[Đổi PTTT #tx_lik00842_1] Khách chuyển khoản VietQR',
});
await fsMod.setDoc(fsMod.doc(dbSa, 'transactions', 'tx_lik00842_reclass_in'), {
  id: 'tx_lik00842_reclass_in',
  bookingId: 'gh_LIK00842',
  bookingCode: 'LIK00842',
  roomNumber: '502',
  groupId: null,
  type: 'reclassification_in',
  direction: 'in',
  category: 'Điều chỉnh tăng PTTT mới (Tiền mặt → Chuyển khoản / VietQR)',
  amount: 20000,
  method: 'bank_transfer',
  date: addD(0),
  status: 'active',
  relatedTransactionId: 'tx_lik00842_1',
  createdAt: nowIso,
  createdByUid: 'owner_emu',
  createdByName: 'LE DUC PHUONG',
  note: '[Đổi PTTT #tx_lik00842_1] Khách chuyển khoản VietQR',
});

// 2. Seed Group LIK00848 (Trương Thúy Vy, 4 rooms: 202, 302, 304, 404)
await fsMod.setDoc(fsMod.doc(dbSa, 'guests', 'g_vy'), {
  id: 'g_vy',
  guestCategory: 'vietnamese',
  fullName: 'Trương Thúy Vy',
  normalizedName: 'truong thuy vy',
  phone: '0908889999',
  normalizedPhone: '0908889999',
  gender: 'Nữ',
  dob: '1988-09-20',
  nationality: 'VN',
  idType: 'cccd',
  idNumber: '079188001234',
  totalStays: 1,
  totalSpent: 15000000,
  createdAt: nowIso,
  updatedAt: nowIso,
});

await fsMod.setDoc(fsMod.doc(dbSa, 'booking_groups', 'grp_lik00848'), {
  id: 'grp_lik00848',
  groupCode: 'LIK00848',
  groupName: 'Đoàn Trương Thúy Vy',
  leaderGuestId: 'g_vy',
  leaderName: 'Trương Thúy Vy',
  leaderPhone: '0908889999',
  depositAmount: 1000000,
  billingMode: 'master',
  status: 'active',
  note: 'Khách đoàn 4 phòng nhận phòng linh hoạt từng phòng',
  createdAt: nowIso,
  createdBy: 'owner_emu',
});

const groupRooms = [
  { id: 'bkg_lik00848_202', code: 'LIK00848-202', roomId: 'room_202', rn: '202', floor: '2', rtName: 'Phòng Đôi', ciOff: 0, coOff: 3, nights: 3, rate: 500000, dep: 1000000 },
  { id: 'bkg_lik00848_302', code: 'LIK00848-302', roomId: 'room_302', rn: '302', floor: '3', rtName: 'Phòng Đôi', ciOff: 0, coOff: 3, nights: 3, rate: 500000, dep: 0 },
  { id: 'bkg_lik00848_304', code: 'LIK00848-304', roomId: 'room_304', rn: '304', floor: '3', rtName: 'Phòng Đôi', ciOff: 1, coOff: 4, nights: 3, rate: 500000, dep: 0 },
  { id: 'bkg_lik00848_404', code: 'LIK00848-404', roomId: 'room_404', rn: '404', floor: '4', rtName: 'Phòng Đôi', ciOff: 1, coOff: 4, nights: 3, rate: 500000, dep: 0 },
];

for (const r of groupRooms) {
  const gross = r.nights * r.rate;
  await fsMod.setDoc(fsMod.doc(dbSa, 'bookings', r.id), {
    id: r.id,
    bookingCode: r.code,
    bookingMode: 'daily',
    groupId: 'grp_lik00848',
    groupName: 'Đoàn Trương Thúy Vy',
    checkIn: addD(r.ciOff),
    checkOut: addD(r.coOff),
    checkInTime: '14:00',
    checkOutTime: '12:00',
    nights: r.nights,
    primaryGuestId: 'g_vy',
    primaryGuestName: 'Trương Thúy Vy',
    primaryGuestNormalizedName: 'truong thuy vy',
    primaryGuestPhone: '0908889999',
    primaryGuestIdNumber: '079188001234',
    occupants: [
      {
        occupantId: `occ_${r.rn}`,
        guestId: 'g_vy',
        guestCategory: 'vietnamese',
        fullName: 'Trương Thúy Vy',
        phone: '0908889999',
        gender: 'Nữ',
        dob: '1988-09-20',
        nationality: 'VN',
        idType: 'cccd',
        idNumber: '079188001234',
        asmStatus: 'not_applicable',
        isPrimary: true,
      },
    ],
    occupantCount: 2,
    adultsCount: 2,
    childrenCount: 0,
    infantsCount: 0,
    hasForeigner: false,
    hasPendingAsm: false,
    hasStayPermitAlert: false,
    isReturningGuest: false,
    source: 'group',
    otaChannel: null,
    roomId: r.roomId,
    roomNumber: r.rn,
    floor: r.floor,
    roomTypeId: 'rt_dbl_balk',
    roomTypeName: r.rtName,
    dailyRates: makeDailyRates(r.ciOff, r.nights, r.rate),
    grossRoomTotal: gross,
    otaCommissionAmount: 0,
    netRoomTotal: gross,
    serviceTotal: 0,
    services: [],
    hourlySurcharge: 0,
    depositPaid: r.dep,
    guestPaid: 0,
    paymentMethod: 'bank_transfer',
    otaSettlementStatus: 'not_applicable',
    status: 'reserved',
    note: 'Đoàn gia đình 4 phòng',
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: 'owner_emu',
  });
}

// 3. Seed next booking LIK00899 on Room 202 starting addD(4) -> addD(6) so extending P.202 by +2 nights triggers conflict detection!
await fsMod.setDoc(fsMod.doc(dbSa, 'bookings', 'bkg_lik00899'), {
  id: 'bkg_lik00899',
  bookingCode: 'LIK00899',
  bookingMode: 'daily',
  checkIn: addD(4),
  checkOut: addD(6),
  checkInTime: '14:00',
  checkOutTime: '12:00',
  nights: 2,
  primaryGuestId: 'g_vy',
  primaryGuestName: 'Nguyễn Minh Hoàng',
  primaryGuestNormalizedName: 'nguyen minh hoang',
  primaryGuestPhone: '0911223344',
  primaryGuestIdNumber: '079090112233',
  occupants: [],
  occupantCount: 2,
  hasForeigner: false,
  hasPendingAsm: false,
  hasStayPermitAlert: false,
  isReturningGuest: false,
  source: 'walk_in',
  otaChannel: null,
  roomId: 'room_202',
  roomNumber: '202',
  floor: '2',
  roomTypeId: 'rt_dbl_balk',
  roomTypeName: 'Phòng Đôi',
  dailyRates: makeDailyRates(4, 2, 500000),
  grossRoomTotal: 1000000,
  otaCommissionAmount: 0,
  netRoomTotal: 1000000,
  serviceTotal: 0,
  services: [],
  hourlySurcharge: 0,
  depositPaid: 0,
  guestPaid: 0,
  paymentMethod: 'cash',
  otaSettlementStatus: 'not_applicable',
  status: 'reserved',
  createdAt: nowIso,
  updatedAt: nowIso,
  createdBy: 'owner_emu',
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
const results = {};

try {
  // === 1. DESKTOP 1440x900 ===
  const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const dPage = await dCtx.newPage();
  dPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[D] ${m.text()}`); });
  dPage.on('pageerror', (e) => pageErrors.push(`[D] ${e.message}`));

  await dPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await dPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  await dPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('owner_emu');
  await dPage.locator('input[type="password"]').first().fill('OwnerEmu#2026');
  await dPage.locator('button[type="submit"]').first().click();
  await dPage.waitForSelector('aside nav', { timeout: 20000 });
  await dPage.waitForTimeout(1200);

  // Check Firestore auto-healed document gh_LIK00842
  const healedSnap = await fsMod.getDoc(fsMod.doc(dbSa, 'bookings', 'gh_LIK00842'));
  const healedData = healedSnap.data();

  // Navigate to Lịch Calendar
  await dPage.locator('aside button:visible').filter({ hasText: 'Lịch Calendar' }).first().click();
  await dPage.waitForSelector('[data-testid="calendar-booking-bar-LIK00842"]', { timeout: 12000 });
  await dPage.waitForTimeout(400);

  // Open LIK00842 (P.502 - Daria Shvetsova)
  await dPage.locator('[data-testid="calendar-booking-bar-LIK00842"]').click();
  await dPage.waitForSelector('[data-testid="calendar-quick-preview-sheet"]', { timeout: 8000 });
  const quickPreviewLik842Text = await dPage.locator('[data-testid="calendar-quick-preview-sheet"]').innerText();
  await dPage.locator('[data-testid="quick-preview-detail-btn"]').click();
  await dPage.waitForSelector('[data-testid="booking-detail-modal"]', { timeout: 8000 });

  // Switch to Tab Thanh toán
  await dPage.locator('[data-testid="booking-detail-tab-payment"]').click();
  await dPage.waitForSelector('[data-testid="detail-tab-payment-panel"]', { timeout: 5000 });
  await dPage.waitForTimeout(300);

  const statTotalBill = await dPage.locator('[data-testid="payment-stat-total-bill"]').innerText();
  const statGuestPaid = await dPage.locator('[data-testid="payment-stat-guest-paid"]').innerText();
  const statOtaDebt = await dPage.locator('[data-testid="payment-stat-ota-debt"]').innerText();
  const statGuestBalance = await dPage.locator('[data-testid="payment-stat-guest-balance"]').innerText();

  await dPage.screenshot({ path: path.join(outDir, 'desktop_lik00842_payment_4stats.png'), fullPage: false });

  // Close LIK00842 detail modal
  await dPage.keyboard.press('Escape');
  await dPage.waitForTimeout(300);
  await dPage.keyboard.press('Escape');
  await dPage.waitForTimeout(300);

  // Open Group LIK00848 (Trương Thúy Vy - 4 rooms)
  await dPage.locator('[data-testid="calendar-booking-bar-LIK00848-202"]').click();
  await dPage.waitForSelector('[data-testid="calendar-quick-preview-sheet"]', { timeout: 8000 });
  await dPage.locator('[data-testid="quick-preview-detail-btn"]').click();
  await dPage.waitForSelector('[data-testid="booking-detail-modal"]', { timeout: 8000 });
  await dPage.waitForTimeout(300);

  // 1) Check in ONLY Room 202 via direct 1-tap button
  const initialQuickCheckInBtns = await dPage.locator('[data-testid^="room-quick-checkin-btn-"]').count();
  await dPage.locator('[data-testid="room-quick-checkin-btn-202"]').click();
  await dPage.waitForTimeout(700);
  const afterQuickCheckInBtns = await dPage.locator('[data-testid^="room-quick-checkin-btn-"]').count();
  const room202CardText = await dPage.locator('[data-testid="room-accordion-card-202"]').innerText();
  const room302CardTextBefore = await dPage.locator('[data-testid="room-accordion-card-302"]').innerText();

  await dPage.screenshot({ path: path.join(outDir, 'desktop_group_partial_checkin.png'), fullPage: false });

  // 2) Expand Room 302 and extend by +1 night via StayDateTimeFormModal (clicking timeline box)
  await dPage.locator('[data-testid="room-accordion-toggle-302"]').click();
  await dPage.waitForSelector('[data-testid="room-timeline-box-302"]', { timeout: 5000 });
  await dPage.locator('[data-testid="room-timeline-box-302"]').click();
  await dPage.waitForSelector('[data-testid="stay-datetime-form-modal"]', { timeout: 5000 });
  await dPage.locator('[data-testid="quick-extend-1"]').click();
  await dPage.waitForTimeout(250);
  await dPage.locator('[data-testid="stay-datetime-form-modal-submit-btn"]').click();
  await dPage.waitForTimeout(700);
  const room302CardTextAfter = await dPage.locator('[data-testid="room-accordion-card-302"]').innerText();

  // 3) Attempt to extend Room 202 by +2 nights (overlapping with LIK00899 on Room 202) -> verify conflict alert!
  await dPage.locator('[data-testid="room-quick-dates-btn-202"]').click();
  await dPage.waitForSelector('[data-testid="stay-datetime-form-modal"]', { timeout: 5000 });
  await dPage.locator('[data-testid="quick-extend-2"]').click();
  await dPage.waitForSelector('[data-testid="stay-conflict-alert"]', { timeout: 5000 });
  const conflictAlertText = await dPage.locator('[data-testid="stay-conflict-alert"]').innerText();
  const submitDisabledOnConflict = await dPage.locator('[data-testid="stay-datetime-form-modal-submit-btn"]').isDisabled();
  await dPage.screenshot({ path: path.join(outDir, 'desktop_stay_extend_conflict.png'), fullPage: false });
  await dPage.locator('[data-testid="stay-datetime-form-modal-cancel-btn"]').click();
  await dPage.waitForTimeout(300);

  // 4) Edit general booking info via GeneralBookingEditModal
  await dPage.locator('[data-testid="edit-general-info-btn"]').click();
  await dPage.waitForSelector('[data-testid="general-booking-edit-modal"]', { timeout: 5000 });
  await dPage.locator('[data-testid="general-modal-phone-input"]').fill('0908887777');
  await dPage.locator('[data-testid="general-modal-tags-input"]').fill('VIP, Đoàn công ty');
  await dPage.locator('[data-testid="general-booking-edit-modal-submit-btn"]').click();
  await dPage.waitForTimeout(700);
  const detailModalTextAfterEdit = await dPage.locator('[data-testid="booking-detail-modal"]').innerText();

  await dCtx.close();

  // === 2. MOBILE 390x844 ===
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
  await mPage.waitForTimeout(800);

  await mPage.locator('header button:visible').first().click();
  await mPage.waitForTimeout(300);
  await mPage.locator('div.fixed button:visible').filter({ hasText: 'Lịch Calendar' }).first().click();
  await mPage.waitForSelector('[data-testid="calendar-booking-bar-LIK00842"]', { timeout: 10000 });
  await mPage.waitForTimeout(400);

  await mPage.locator('[data-testid="calendar-booking-bar-LIK00842"]').click();
  await mPage.waitForSelector('[data-testid="calendar-quick-preview-sheet"]', { timeout: 8000 });
  await mPage.locator('[data-testid="quick-preview-detail-btn"]').click();
  await mPage.waitForSelector('[data-testid="booking-detail-modal"]', { timeout: 8000 });
  await mPage.locator('[data-testid="booking-detail-tab-payment"]').click();
  await mPage.waitForSelector('[data-testid="detail-tab-payment-panel"]', { timeout: 5000 });
  await mPage.waitForTimeout(300);

  const mobileOverflowPx = await mPage.evaluate(() =>
    Math.round(document.documentElement.scrollWidth - window.innerWidth)
  );
  await mPage.screenshot({ path: path.join(outDir, 'mobile_lik00842_payment_4stats.png'), fullPage: false });
  await mCtx.close();

  results.healedFirestoreDoc = {
    guestPaid: healedData?.guestPaid,
    paidAmount: healedData?.paidAmount,
    otaReceivableAmount: healedData?.otaReceivableAmount,
    balanceDue: healedData?.balanceDue,
  };
  results.lik00842 = {
    quickPreviewHasOtaLabel: quickPreviewLik842Text.includes('Công nợ OTA') || quickPreviewLik842Text.includes('1.927.800'),
    statTotalBill,
    statGuestPaid,
    statOtaDebt,
    statGuestBalance,
  };
  results.groupLik00848 = {
    initialQuickCheckInBtns,
    afterQuickCheckInBtns,
    room202IsInHouse: room202CardText.includes('Đang lưu trú'),
    room302StayedReserved: room302CardTextBefore.includes('Đặt trước'),
    room302ExtendedTo4Nights: room302CardTextAfter.includes('4 đêm') && room302CardTextAfter.includes('2.000.000'),
    conflictAlertHasLik00899: conflictAlertText.includes('LIK00899') && conflictAlertText.includes('Nguyễn Minh Hoàng'),
    submitDisabledOnConflict,
    generalEditSaved: detailModalTextAfterEdit.includes('0908887777') && detailModalTextAfterEdit.includes('VIP'),
  };
  results.mobile = { mobileOverflowPx };

  console.log('QA_PAYMENT_EXTEND_RESULTS:', JSON.stringify(results, null, 2));
  console.log('CONSOLE_ERRORS:', consoleErrors.length, consoleErrors);
  console.log('PAGE_ERRORS:', pageErrors.length, pageErrors);

  const failures = [];
  if (results.healedFirestoreDoc.guestPaid !== 20000 || results.healedFirestoreDoc.paidAmount !== 20000) {
    failures.push(`Firestore auto-heal failed for guestPaid/paidAmount: ${JSON.stringify(results.healedFirestoreDoc)}`);
  }
  if (results.healedFirestoreDoc.otaReceivableAmount !== 1927800 || results.healedFirestoreDoc.balanceDue !== 0) {
    failures.push(`Firestore auto-heal failed for otaReceivableAmount/balanceDue: ${JSON.stringify(results.healedFirestoreDoc)}`);
  }
  if (!statTotalBill.includes('1.947.800')) failures.push(`Total bill mismatch: ${statTotalBill}`);
  if (!statGuestPaid.includes('20.000')) failures.push(`Guest paid mismatch: ${statGuestPaid}`);
  if (!statOtaDebt.includes('1.927.800') || !statOtaDebt.includes('Chưa đối soát OTA')) {
    failures.push(`OTA debt card mismatch: ${statOtaDebt}`);
  }
  if (!statGuestBalance.includes('0') || !statGuestBalance.includes('Khách hết nợ tại quầy')) {
    failures.push(`Guest balance card mismatch: ${statGuestBalance}`);
  }
  if (initialQuickCheckInBtns !== 4 || afterQuickCheckInBtns !== 3 || !results.groupLik00848.room202IsInHouse || !results.groupLik00848.room302StayedReserved) {
    failures.push(`Independent per-room check-in failed: ${JSON.stringify(results.groupLik00848)}`);
  }
  if (!results.groupLik00848.room302ExtendedTo4Nights) {
    failures.push(`Room 302 +1 night extension failed: ${room302CardTextAfter}`);
  }
  if (!results.groupLik00848.conflictAlertHasLik00899 || !results.groupLik00848.submitDisabledOnConflict) {
    failures.push(`Conflict detection on Room 202 failed: ${conflictAlertText}`);
  }
  if (!results.groupLik00848.generalEditSaved) {
    failures.push('GeneralBookingEditModal changes did not persist');
  }
  if (mobileOverflowPx > 0) {
    failures.push(`Mobile horizontal overflow: ${mobileOverflowPx}px`);
  }
  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    failures.push('Console or page errors detected');
  }

  if (failures.length > 0) {
    throw new Error('QA_PAYMENT_EXTEND_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_PAYMENT_EXTEND_QA_CHECKS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
