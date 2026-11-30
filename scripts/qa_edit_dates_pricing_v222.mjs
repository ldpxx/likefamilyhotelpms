import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/EDIT_DATES_PRICING_v2.2.2');
fs.mkdirSync(outDir, { recursive: true });

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);
const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const appSa = appMod.initializeApp(emuConfig, 'DatesPriceSa');
const appOwn = appMod.initializeApp(emuConfig, 'DatesPriceOwn');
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
const prorateRates = (startOffset, nights, total) => {
  const base = Math.floor(total / nights);
  const rem = total - base * nights;
  return Array.from({ length: nights }, (_, i) => ({
    date: addD(startOffset + i),
    rate: i === nights - 1 ? base + rem : base,
  }));
};
const nowIso = new Date().toISOString();

// 1. Seed Long-stay Booking LIK00821 (P.201 — lishuang, 30 nights, 5.500.000đ paid in full)
await fsMod.setDoc(fsMod.doc(dbSa, 'guests', 'g_lishuang'), {
  id: 'g_lishuang',
  guestCategory: 'foreigner',
  fullName: 'lishuang',
  normalizedName: 'lishuang',
  phone: '0918001122',
  normalizedPhone: '0918001122',
  gender: 'Nam',
  dob: '1991-02-15',
  nationality: 'CN',
  idType: 'visa_passport',
  idNumber: 'EJ8899112',
  totalStays: 1,
  totalSpent: 5500000,
  createdAt: nowIso,
  updatedAt: nowIso,
});

await fsMod.setDoc(fsMod.doc(dbSa, 'bookings', 'bkg_lishuang_201'), {
  id: 'bkg_lishuang_201',
  bookingCode: 'LIK00821',
  bookingMode: 'daily',
  checkIn: addD(-5),
  checkOut: addD(25),
  checkInTime: '14:00',
  checkOutTime: '12:00',
  nights: 30,
  primaryGuestId: 'g_lishuang',
  primaryGuestName: 'lishuang',
  primaryGuestNormalizedName: 'lishuang',
  primaryGuestPhone: '0918001122',
  primaryGuestIdNumber: 'EJ8899112',
  occupants: [
    {
      occupantId: 'occ_lishuang',
      guestId: 'g_lishuang',
      guestCategory: 'foreigner',
      fullName: 'lishuang',
      phone: '0918001122',
      gender: 'Nam',
      dob: '1991-02-15',
      nationality: 'CN',
      idType: 'visa_passport',
      idNumber: 'EJ8899112',
      asmStatus: 'declared_asm',
      isPrimary: true,
    },
  ],
  occupantCount: 1,
  hasForeigner: true,
  hasPendingAsm: false,
  hasStayPermitAlert: false,
  isReturningGuest: false,
  source: 'walk_in',
  otaChannel: null,
  roomId: 'room_201',
  roomNumber: '201',
  floor: '2',
  roomTypeId: 'rt_sgl_win',
  roomTypeName: 'Phòng Đơn',
  dailyRates: prorateRates(-5, 30, 5500000),
  grossRoomTotal: 5500000,
  otaCommissionAmount: 0,
  netRoomTotal: 5500000,
  serviceTotal: 0,
  services: [],
  hourlySurcharge: 0,
  depositPaid: 0,
  guestPaid: 5500000,
  paidAmount: 5500000,
  balanceDue: 0,
  paymentMethod: 'bank_transfer',
  otaSettlementStatus: 'not_applicable',
  status: 'in_house',
  createdAt: nowIso,
  updatedAt: nowIso,
  createdBy: 'owner_emu',
});

await fsMod.setDoc(fsMod.doc(dbSa, 'transactions', 'tx_lishuang_55m'), {
  id: 'tx_lishuang_55m',
  bookingId: 'bkg_lishuang_201',
  bookingCode: 'LIK00821',
  roomNumber: '201',
  groupId: null,
  type: 'payment',
  direction: 'in',
  category: 'Thanh toán tiền phòng thuê tháng (30 đêm)',
  amount: 5500000,
  method: 'bank_transfer',
  date: addD(-5),
  status: 'active',
  createdAt: nowIso,
  createdByUid: 'owner_emu',
  createdByName: 'LE DUC PHUONG',
  note: 'Thu trọn gói 30 đêm P.201',
});

// 2. Seed Booking LIK00860 (P.301 — Phạm Quốc Bảo, 4 nights addD(0)..addD(4), 500k/night = 2.000.000đ paid in full)
// Plus seed room_occupancy on room_301 for addD(0)..addD(4) so we can verify early check-out frees addD(2) & addD(3)!
await fsMod.setDoc(fsMod.doc(dbSa, 'guests', 'g_bao'), {
  id: 'g_bao',
  guestCategory: 'vietnamese',
  fullName: 'Phạm Quốc Bảo',
  normalizedName: 'pham quoc bao',
  phone: '0905123456',
  normalizedPhone: '0905123456',
  gender: 'Nam',
  dob: '1989-11-10',
  nationality: 'VN',
  idType: 'cccd',
  idNumber: '079089001234',
  totalStays: 1,
  totalSpent: 2000000,
  createdAt: nowIso,
  updatedAt: nowIso,
});

await fsMod.setDoc(fsMod.doc(dbSa, 'bookings', 'bkg_early_301'), {
  id: 'bkg_early_301',
  bookingCode: 'LIK00860',
  bookingMode: 'daily',
  checkIn: addD(0),
  checkOut: addD(4),
  checkInTime: '14:00',
  checkOutTime: '12:00',
  nights: 4,
  primaryGuestId: 'g_bao',
  primaryGuestName: 'Phạm Quốc Bảo',
  primaryGuestNormalizedName: 'pham quoc bao',
  primaryGuestPhone: '0905123456',
  primaryGuestIdNumber: '079089001234',
  occupants: [
    {
      occupantId: 'occ_bao',
      guestId: 'g_bao',
      guestCategory: 'vietnamese',
      fullName: 'Phạm Quốc Bảo',
      phone: '0905123456',
      gender: 'Nam',
      dob: '1989-11-10',
      nationality: 'VN',
      idType: 'cccd',
      idNumber: '079089001234',
      asmStatus: 'not_applicable',
      isPrimary: true,
    },
  ],
  occupantCount: 2,
  hasForeigner: false,
  hasPendingAsm: false,
  hasStayPermitAlert: false,
  isReturningGuest: false,
  source: 'walk_in',
  otaChannel: null,
  roomId: 'room_301',
  roomNumber: '301',
  floor: '3',
  roomTypeId: 'rt_sgl_win',
  roomTypeName: 'Phòng Đơn',
  dailyRates: prorateRates(0, 4, 2000000),
  grossRoomTotal: 2000000,
  otaCommissionAmount: 0,
  netRoomTotal: 2000000,
  serviceTotal: 0,
  services: [],
  hourlySurcharge: 0,
  depositPaid: 0,
  guestPaid: 2000000,
  paidAmount: 2000000,
  balanceDue: 0,
  paymentMethod: 'cash',
  otaSettlementStatus: 'not_applicable',
  status: 'in_house',
  createdAt: nowIso,
  updatedAt: nowIso,
  createdBy: 'owner_emu',
});

await fsMod.setDoc(fsMod.doc(dbSa, 'transactions', 'tx_bao_2m'), {
  id: 'tx_bao_2m',
  bookingId: 'bkg_early_301',
  bookingCode: 'LIK00860',
  roomNumber: '301',
  groupId: null,
  type: 'payment',
  direction: 'in',
  category: 'Thanh toán tiền phòng (4 đêm)',
  amount: 2000000,
  method: 'cash',
  date: addD(0),
  status: 'active',
  createdAt: nowIso,
  createdByUid: 'owner_emu',
  createdByName: 'LE DUC PHUONG',
  note: 'Khách thanh toán trước 4 đêm P.301',
});

const startEpoch = new Date(`${addD(0)}T14:00:00+07:00`).getTime();
const endEpoch = new Date(`${addD(4)}T12:00:00+07:00`).getTime();
for (let offset = 0; offset <= 4; offset++) {
  const d = addD(offset);
  await fsMod.setDoc(fsMod.doc(dbSa, 'room_occupancy', `room_301_${d}`), {
    roomId: 'room_301',
    date: d,
    intervals: [
      {
        id: 'bkg_early_301',
        kind: 'booking',
        startAt: startEpoch,
        endAt: endEpoch,
        bufferMinutes: 5,
        status: 'active',
        updatedAt: nowIso,
      },
    ],
    updatedAt: nowIso,
  });
}

const PORT = 4189;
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
  await dPage.waitForTimeout(800);

  // Navigate to Lịch Calendar
  await dPage.locator('aside button:visible').filter({ hasText: 'Lịch Calendar' }).first().click();
  await dPage.waitForSelector('[data-testid="calendar-booking-bar-LIK00821"]', { timeout: 12000 });
  await dPage.waitForTimeout(400);

  // --- SCENARIO 1: LONG-STAY EXTENSION (P.201 lishuang 5.500.000đ, 30 nights -> +2 nights = 32 nights) ---
  await dPage.locator('[data-testid="calendar-booking-bar-LIK00821"]').click();
  await dPage.waitForSelector('[data-testid="calendar-quick-preview-sheet"]', { timeout: 8000 });
  await dPage.locator('[data-testid="quick-preview-detail-btn"]').click();
  await dPage.waitForSelector('[data-testid="booking-detail-modal"]', { timeout: 8000 });

  // Open EditBookingDatesModal
  await dPage.locator('[data-testid="room-timeline-box-201"]').click();
  await dPage.waitForSelector('[data-testid="stay-datetime-form-modal"]', { timeout: 5000 });

  // Click +2 nights (30 -> 32 nights)
  await dPage.locator('[data-testid="quick-extend-2"]').click();
  await dPage.waitForTimeout(200);

  // Mode 2: Keep old room total (5.500.000đ) & prorate across 32 nights
  await dPage.locator('[data-testid="pricing-mode-keep_total_prorate"]').click();
  await dPage.waitForTimeout(200);
  const keepTotalRoomText = await dPage.locator('[data-testid="recon-new-room-total"]').innerText();
  const keepTotalBalancedVisible = (await dPage.locator('[data-testid="recon-balanced"]').count()) === 1;

  // Save Mode 2 and verify in Firestore that 32 nights sum to exactly 5,500,000đ (0đ variance)
  await dPage.locator('[data-testid="stay-datetime-form-modal-submit-btn"]').click();
  await dPage.waitForTimeout(700);

  const lishuangAfterKeepSnap = await fsMod.getDoc(fsMod.doc(dbSa, 'bookings', 'bkg_lishuang_201'));
  const lishuangAfterKeep = lishuangAfterKeepSnap.data();
  const keepRatesSum = (lishuangAfterKeep.dailyRates || []).reduce((s, r) => s + r.rate, 0);

  // Re-open EditBookingDatesModal on P.201 (now 32 nights) and test Mode 3: Custom Total Prorate (6.000.000đ -> Còn thiếu: 500.000đ)
  await dPage.locator('[data-testid="room-timeline-box-201"]').click();
  await dPage.waitForSelector('[data-testid="stay-datetime-form-modal"]', { timeout: 5000 });
  await dPage.locator('[data-testid="pricing-mode-custom_total_prorate"]').click();
  await dPage.waitForSelector('[data-testid="custom-total-prorate-input"]', { timeout: 5000 });
  await dPage.locator('[data-testid="custom-total-prorate-input"]').fill('6000000');
  await dPage.waitForTimeout(250);

  const customProratePreviewText = await dPage.locator('[data-testid="custom-total-prorate-preview"]').innerText();
  const customBalanceDueText = await dPage.locator('[data-testid="recon-balance-due"]').innerText();
  await dPage.screenshot({ path: path.join(outDir, 'desktop_extend_custom_total_6m.png'), fullPage: false });

  await dPage.locator('[data-testid="stay-datetime-form-modal-submit-btn"]').click();
  await dPage.waitForTimeout(700);

  const lishuangAfterCustomSnap = await fsMod.getDoc(fsMod.doc(dbSa, 'bookings', 'bkg_lishuang_201'));
  const lishuangAfterCustom = lishuangAfterCustomSnap.data();
  const customRatesSum = (lishuangAfterCustom.dailyRates || []).reduce((s, r) => s + r.rate, 0);

  // Close P.201 Detail Modal and Quick Preview Sheet
  await dPage.locator('[data-testid="booking-detail-close-btn"]').click();
  await dPage.waitForTimeout(350);
  if ((await dPage.locator('[data-testid="calendar-quick-preview-sheet"]').count()) > 0) {
    await dPage.evaluate(() => window.history.back());
    await dPage.waitForTimeout(350);
  }

  // --- SCENARIO 2: EARLY CHECK-OUT (P.301 Phạm Quốc Bảo, 4 nights -> 2 nights, Custom Per Night + Auto Refund + Release room_occupancy) ---
  await dPage.locator('[data-testid="calendar-booking-bar-LIK00860"]').click();
  await dPage.waitForSelector('[data-testid="calendar-quick-preview-sheet"]', { timeout: 8000 });
  await dPage.locator('[data-testid="quick-preview-detail-btn"]').click();
  await dPage.waitForSelector('[data-testid="booking-detail-modal"]', { timeout: 8000 });

  await dPage.locator('[data-testid="room-timeline-box-301"]').click();
  await dPage.waitForSelector('[data-testid="stay-datetime-form-modal"]', { timeout: 5000 });

  // Shorten stay by 2 nights (-2 đêm: 4 -> 2 nights)
  await dPage.locator('[data-testid="quick-early-checkout-2"]').click();
  await dPage.waitForTimeout(200);

  // Select Mode 4: Custom Per Night & edit 2nd night rate to 400.000đ (Night 1 = 500k + Night 2 = 400k = 900.000đ)
  await dPage.locator('[data-testid="pricing-mode-custom_per_night"]').click();
  await dPage.waitForSelector(`[data-testid="custom-night-rate-${addD(1)}"]`, { timeout: 5000 });
  await dPage.locator(`[data-testid="custom-night-rate-${addD(1)}"]`).fill('400000');
  await dPage.waitForTimeout(250);

  const overpaidAlertText = await dPage.locator('[data-testid="recon-overpaid-alert"]').innerText();
  const autoRefundChecked = await dPage.locator('[data-testid="auto-refund-overpaid-checkbox"]').isChecked();
  await dPage.screenshot({ path: path.join(outDir, 'desktop_early_checkout_overpaid_refund.png'), fullPage: false });

  await dPage.locator('[data-testid="stay-datetime-form-modal-submit-btn"]').click();
  await dPage.waitForTimeout(800);

  // Check Tab Lịch sử diff box
  await dPage.locator('[data-testid="booking-detail-tab-history"]').click();
  await dPage.waitForSelector('[data-testid="history-stay-update-diff"]', { timeout: 5000 });
  const historyDiffText = await dPage.locator('[data-testid="history-stay-update-diff"]').first().innerText();
  await dPage.screenshot({ path: path.join(outDir, 'desktop_history_stay_diff.png'), fullPage: false });

  // Verify Firestore state for P.301 booking, refund transaction, and released room_occupancy dates addD(2) & addD(3)
  const baoAfterEarlySnap = await fsMod.getDoc(fsMod.doc(dbSa, 'bookings', 'bkg_early_301'));
  const baoAfterEarly = baoAfterEarlySnap.data();

  const occDay2Snap = await fsMod.getDoc(fsMod.doc(dbSa, 'room_occupancy', `room_301_${addD(2)}`));
  const occDay3Snap = await fsMod.getDoc(fsMod.doc(dbSa, 'room_occupancy', `room_301_${addD(3)}`));
  const occDay4Snap = await fsMod.getDoc(fsMod.doc(dbSa, 'room_occupancy', `room_301_${addD(4)}`));
  const day2IntervalsForBao = (occDay2Snap.data()?.intervals || []).filter((iv) => iv.id === 'bkg_early_301');
  const day2CheckoutEpochMatches =
    day2IntervalsForBao.length === 1 &&
    day2IntervalsForBao[0].endAt === new Date(`${addD(2)}T12:00:00+07:00`).getTime();
  const day3ReleasedIntervals = (occDay3Snap.data()?.intervals || []).filter((iv) => iv.id === 'bkg_early_301').length;
  const day4ReleasedIntervals = (occDay4Snap.data()?.intervals || []).filter((iv) => iv.id === 'bkg_early_301').length;

  const allTxsSnap = await fsMod.getDocs(fsMod.collection(dbSa, 'transactions'));
  const refundTxsForBao = allTxsSnap.docs
    .map((d) => d.data())
    .filter((t) => t.bookingId === 'bkg_early_301' && t.type === 'refund' && t.direction === 'out');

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
  await mPage.waitForSelector('[data-testid="calendar-booking-bar-LIK00821"]', { timeout: 10000 });
  await mPage.waitForTimeout(400);

  await mPage.locator('[data-testid="calendar-booking-bar-LIK00821"]').click();
  await mPage.waitForSelector('[data-testid="calendar-quick-preview-sheet"]', { timeout: 8000 });
  await mPage.locator('[data-testid="quick-preview-detail-btn"]').click();
  await mPage.waitForSelector('[data-testid="booking-detail-modal"]', { timeout: 8000 });
  await mPage.locator('[data-testid="room-quick-dates-btn-201"]').click();
  await mPage.waitForSelector('[data-testid="stay-datetime-form-modal"]', { timeout: 5000 });
  await mPage.waitForTimeout(300);

  const mobileMetrics = await mPage.evaluate(() => {
    const inp = document.querySelector('[data-testid="stay-modal-reason-input"]');
    const fontPx = inp ? parseFloat(window.getComputedStyle(inp).fontSize) : 0;
    const overflowPx = Math.round(document.documentElement.scrollWidth - window.innerWidth);
    return { fontPx, overflowPx };
  });
  await mPage.screenshot({ path: path.join(outDir, 'mobile_edit_dates_4modes.png'), fullPage: false });
  await mCtx.close();

  results.scenario1Extend = {
    keepTotalRoomText,
    keepTotalBalancedVisible,
    keepNights: lishuangAfterKeep.nights,
    keepGrossRoomTotal: lishuangAfterKeep.grossRoomTotal,
    keepRatesSum,
    customProratePreviewText,
    customBalanceDueText,
    customGrossRoomTotal: lishuangAfterCustom.grossRoomTotal,
    customBalanceDue: lishuangAfterCustom.balanceDue,
    customRatesSum,
  };

  results.scenario2EarlyCheckOut = {
    overpaidAlertText,
    autoRefundChecked,
    earlyNights: baoAfterEarly.nights,
    earlyGrossRoomTotal: baoAfterEarly.grossRoomTotal,
    earlyPaidAmount: baoAfterEarly.paidAmount,
    earlyBalanceDue: baoAfterEarly.balanceDue,
    earlyPaymentStatus: baoAfterEarly.paymentStatus,
    refundTxCount: refundTxsForBao.length,
    refundTxAmount: refundTxsForBao[0]?.amount || 0,
    day2CheckoutEpochMatches,
    day3ReleasedIntervals,
    day4ReleasedIntervals,
    historyDiffText,
  };

  results.mobile = mobileMetrics;

  console.log('QA_EDIT_DATES_PRICING_RESULTS:', JSON.stringify(results, null, 2));
  console.log('CONSOLE_ERRORS:', consoleErrors.length, consoleErrors);
  console.log('PAGE_ERRORS:', pageErrors.length, pageErrors);

  const failures = [];
  if (results.scenario1Extend.keepNights !== 32 || results.scenario1Extend.keepGrossRoomTotal !== 5500000 || results.scenario1Extend.keepRatesSum !== 5500000) {
    failures.push(`Scenario 1 Mode 2 (keep_total_prorate) failed: ${JSON.stringify(results.scenario1Extend)}`);
  }
  if (!results.scenario1Extend.customBalanceDueText.includes('500.000') || results.scenario1Extend.customGrossRoomTotal !== 6000000 || results.scenario1Extend.customBalanceDue !== 500000 || results.scenario1Extend.customRatesSum !== 6000000) {
    failures.push(`Scenario 1 Mode 3 (custom_total_prorate 6.000.000đ) failed: ${JSON.stringify(results.scenario1Extend)}`);
  }
  if (!results.scenario2EarlyCheckOut.overpaidAlertText.includes('1.100.000') || results.scenario2EarlyCheckOut.earlyNights !== 2 || results.scenario2EarlyCheckOut.earlyGrossRoomTotal !== 900000) {
    failures.push(`Scenario 2 Mode 4 (custom_per_night early check-out) failed: ${JSON.stringify(results.scenario2EarlyCheckOut)}`);
  }
  if (results.scenario2EarlyCheckOut.refundTxCount !== 1 || results.scenario2EarlyCheckOut.refundTxAmount !== 1100000 || results.scenario2EarlyCheckOut.earlyPaidAmount !== 900000 || results.scenario2EarlyCheckOut.earlyBalanceDue !== 0) {
    failures.push(`Scenario 2 Auto Refund failed: ${JSON.stringify(results.scenario2EarlyCheckOut)}`);
  }
  if (!results.scenario2EarlyCheckOut.day2CheckoutEpochMatches || results.scenario2EarlyCheckOut.day3ReleasedIntervals !== 0 || results.scenario2EarlyCheckOut.day4ReleasedIntervals !== 0) {
    failures.push(`Scenario 2 room_occupancy residual dates not released: ${JSON.stringify(results.scenario2EarlyCheckOut)}`);
  }
  if (results.mobile.fontPx < 16 || results.mobile.overflowPx > 0) {
    failures.push(`Mobile metrics failed: ${JSON.stringify(results.mobile)}`);
  }
  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    failures.push('Console or page errors detected');
  }

  if (failures.length > 0) {
    throw new Error('QA_EDIT_DATES_PRICING_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_EDIT_DATES_PRICING_QA_CHECKS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
