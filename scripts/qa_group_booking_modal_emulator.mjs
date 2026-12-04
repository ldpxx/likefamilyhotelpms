import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// MANDATORY PRODUCTION-BLOCK GUARD
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' && process.env.FIRESTORE_EMULATOR_HOST !== 'localhost:8080') {
  console.error(
    `ABORTED: FIRESTORE_EMULATOR_HOST must be 127.0.0.1:8080 (got "${process.env.FIRESTORE_EMULATOR_HOST || ''}").`
  );
  process.exit(1);
}

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/GROUP_BOOKING_MODAL');
fs.mkdirSync(outDir, { recursive: true });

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
const app = appMod.initializeApp(emuConfig, 'GroupModalQA');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
await authMod.signInWithEmailAndPassword(auth, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');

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

  // TEST 1: Open + Đặt đoàn -> Check busy labels, Tìm phòng trống, Conflict Banner, 1-click Swap, Duplicate warning
  await dPage.locator('button:visible').filter({ hasText: '+ Đặt đoàn' }).first().click();
  await dPage.waitForSelector('[data-testid="group-find-available-btn"]', { timeout: 10000 });

  // Set shared dates 2026-12-04 -> 2026-12-06 (LIK00848 occupies P.202, P.302, P.304, P.502)
  const modal = dPage.locator('div.fixed.inset-0.z-50').last();
  const dateInputs = modal.locator('input[type="date"]');
  await dateInputs.nth(0).fill('2026-12-04', { force: true });
  await dateInputs.nth(1).fill('2026-12-06', { force: true });
  await dPage.waitForTimeout(400);

  const select0Text = await modal.locator('[data-testid="group-room-select-0"]').textContent();
  const dropdownHasBusyAndFreeLabels =
    Boolean(select0Text?.includes('Bận / Trùng lịch')) && Boolean(select0Text?.includes('· Trống'));

  // Open Tìm phòng trống picker & add 1 free room
  await modal.locator('[data-testid="group-find-available-btn"]').click();
  await dPage.waitForSelector('[data-testid="group-available-picker"]', { timeout: 5000 });
  const pickerRoomBtns = modal.locator('[data-testid="group-available-picker"] button[data-testid^="picker-room-"]:not([disabled])');
  const availablePickerCount = await pickerRoomBtns.count();
  if (availablePickerCount > 0) {
    await pickerRoomBtns.first().click();
    await modal.locator('[data-testid="group-picker-add-btn"]').click();
    await dPage.waitForTimeout(300);
  }

  // Intentionally pick P.202 (busy with LIK00848-202) on row 0
  const busyOptionVal = await modal
    .locator('[data-testid="group-room-select-0"] option')
    .filter({ hasText: 'P.202' })
    .first()
    .getAttribute('value');
  await modal.locator('[data-testid="group-room-select-0"]').selectOption(busyOptionVal);
  await dPage.waitForTimeout(300);

  const conflictBannerVisible = await modal.locator('[data-testid="group-room-conflict-0"]').isVisible();
  const submitDisabledOnConflict = await modal.locator('[data-testid="group-submit-btn"]').isDisabled();
  await dPage.screenshot({ path: path.join(outDir, 'desktop_group_conflict_swap.png'), fullPage: false });

  // Click 1-click swap suggestion
  await modal.locator('[data-testid^="swap-room-btn-0-"]').first().click();
  await dPage.waitForTimeout(300);
  const conflictClearedAfterSwap = !(await modal.locator('[data-testid="group-room-conflict-0"]').isVisible());

  // Intentionally select same room on row 0 and row 1 -> internal duplicate warning
  const row0RoomVal = await modal.locator('[data-testid="group-room-select-0"]').inputValue();
  await modal.locator('[data-testid="group-room-select-1"]').selectOption(row0RoomVal);
  await dPage.waitForTimeout(300);
  const dupWarningText = (await modal.locator('[data-testid="group-room-conflict-0"]').textContent()) || '';
  const dupWarningVisible = dupWarningText.includes('đang bị chọn trùng giữa 2 mục trong đoàn này');
  const submitDisabledOnDup = await modal.locator('[data-testid="group-submit-btn"]').isDisabled();

  // TEST 2: 3 rooms (4, 10, 13 nights = 27 nights) in 2027-02 -> Group Total 16,480,000đ -> >=7 nights collapsed -> Submit!
  // Swap row 1 back to a free room and set dates in 2027-02
  await modal.locator('[data-testid^="swap-room-btn-1-"]').first().click();
  await dPage.waitForTimeout(200);
  // Ensure we have 3 rooms
  while ((await modal.locator('[data-testid^="group-room-card-"]').count()) < 3) {
    await modal.locator('button:visible').filter({ hasText: 'Thêm phòng' }).click();
    await dPage.waitForTimeout(150);
  }
  const allModalDates = modal.locator('input[type="date"]');
  // Shared dates = 2027-02-01 -> 2027-02-05 (4 nights)
  await allModalDates.nth(0).fill('2027-02-01', { force: true });
  await allModalDates.nth(1).fill('2027-02-05', { force: true });
  await dPage.waitForTimeout(250);
  // Row 1 (card 1) = 10 nights: 2027-02-01 -> 2027-02-11
  await modal.locator('[data-testid="group-room-card-1"] input[type="date"]').nth(1).fill('2027-02-11', { force: true });
  // Row 2 (card 2) = 13 nights: 2027-02-01 -> 2027-02-14
  await modal.locator('[data-testid="group-room-card-2"] input[type="date"]').nth(1).fill('2027-02-14', { force: true });
  await dPage.waitForTimeout(350);

  const row1CollapsedByDefault = await modal.locator('[data-testid="group-room-toggle-nights-1"]').isVisible();
  const row2CollapsedByDefault = await modal.locator('[data-testid="group-room-toggle-nights-2"]').isVisible();

  await modal.locator('[data-testid="group-total-target-input"]').fill('16480000');
  await modal.locator('[data-testid="group-prorate-btn"]').click();
  await dPage.waitForTimeout(300);

  const groupGrandTotal = parseVnd(await modal.locator('[data-testid="group-grand-total"]').textContent());
  await modal.locator('input[placeholder="Trần Quang Minh"]').fill('Đoàn QA 27 Đêm');
  await dPage.screenshot({ path: path.join(outDir, 'desktop_group_prorated_27_nights.png'), fullPage: false });

  await modal.locator('[data-testid="group-submit-btn"]').click();
  await dPage.waitForTimeout(1800);
  const groupModalClosedAfterSubmit = (await dPage.locator('[data-testid="group-submit-btn"]').count()) === 0;

  // TEST 3: Single Booking 31 nights with 5,500,000đ -> Chia đều -> Submit!
  await dPage.locator('button:visible').filter({ hasText: '+ Đặt phòng mới' }).first().click();
  await dPage.waitForTimeout(500);
  const singleModal = dPage.locator('div.fixed.inset-0.z-50').last();
  const sDates = singleModal.locator('input[type="date"]');
  await sDates.nth(0).fill('2027-03-01', { force: true });
  await sDates.nth(1).fill('2027-04-01', { force: true });
  await dPage.waitForTimeout(400);

  // Pick a free room (P.503) if default room had a conflict
  const p503Val = await singleModal.locator('select option').filter({ hasText: 'P.503' }).first().getAttribute('value');
  if (p503Val) {
    await singleModal.locator('select').first().selectOption(p503Val);
    await dPage.waitForTimeout(300);
  }

  const singleToggleVisible = await singleModal.locator('[data-testid="pricing-toggle-nights"]').isVisible();
  await singleModal.locator('input[placeholder="VD: 2000000"]').fill('5500000');
  await singleModal.locator('button:visible').filter({ hasText: /^Chia đều$/ }).first().click();
  await dPage.waitForTimeout(250);
  await singleModal.locator('input[placeholder="Nguyễn Văn An"]').fill('Khách QA 31 Đêm');
  await singleModal.locator('button[type="submit"]').click();
  await dPage.waitForTimeout(1600);
  const singleModalClosedAfterSubmit = (await dPage.locator('button[type="submit"]:has-text("Tạo đặt phòng")').count()) === 0;

  await dCtx.close();

  // Verify Firestore Emulator saved both bookings with exact totals
  const bSnapAfter = await fsMod.getDocs(fsMod.collection(db, 'bookings'));
  const qaGroupBookings = bSnapAfter.docs.map((d) => d.data()).filter((b) => b.primaryGuestName === 'Đoàn QA 27 Đêm');
  const qaGroupDbSum = qaGroupBookings.reduce((s, b) => s + (b.grossRoomTotal || 0), 0);
  const qaSingleBooking = bSnapAfter.docs.map((d) => d.data()).find((b) => b.primaryGuestName === 'Khách QA 31 Đêm');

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
  await mPage.waitForTimeout(300);
  await mPage.locator('button:visible').filter({ hasText: 'Đơn, Đoàn & ASM' }).first().click();
  await mPage.waitForTimeout(600);
  await mPage.locator('button:visible').filter({ hasText: /Khách đoàn/i }).first().click();
  await mPage.waitForTimeout(400);
  await mPage.locator('button:visible').filter({ hasText: /Đặt khách đoàn|Tạo đoàn|Đặt đoàn/i }).first().click();
  await mPage.waitForSelector('[data-testid="group-find-available-btn"]', { timeout: 10000 });
  const mobileOverflowPx = await mPage.evaluate(() => Math.round(document.documentElement.scrollWidth - window.innerWidth));
  await mPage.screenshot({ path: path.join(outDir, 'mobile_group_booking_modal.png'), fullPage: false });
  await mCtx.close();

  const results = {
    dropdownHasBusyAndFreeLabels,
    availablePickerCount,
    conflictBannerVisible,
    submitDisabledOnConflict,
    conflictClearedAfterSwap,
    dupWarningVisible,
    submitDisabledOnDup,
    row1CollapsedByDefault,
    row2CollapsedByDefault,
    groupGrandTotal,
    groupModalClosedAfterSubmit,
    qaGroupBookingsCount: qaGroupBookings.length,
    qaGroupDbSum,
    singleToggleVisible,
    singleModalClosedAfterSubmit,
    qaSingleDbTotal: qaSingleBooking?.grossRoomTotal || 0,
    qaSingleDbNights: qaSingleBooking?.nights || 0,
    mobileOverflowPx,
    consoleErrorsCount: consoleErrors.length,
    pageErrorsCount: pageErrors.length,
  };
  console.log('QA_GROUP_BOOKING_MODAL_RESULTS:', JSON.stringify(results, null, 2));

  const failures = [];
  if (!dropdownHasBusyAndFreeLabels) failures.push('Dropdown missing Busy/Free labels');
  if (!conflictBannerVisible || !submitDisabledOnConflict) failures.push('External conflict guard failed');
  if (!conflictClearedAfterSwap) failures.push('1-click swap failed');
  if (!dupWarningVisible || !submitDisabledOnDup) failures.push('Internal duplicate warning failed');
  if (!row1CollapsedByDefault || !row2CollapsedByDefault) failures.push('>=7 nights rooms not collapsed by default');
  if (groupGrandTotal !== 16480000 || !groupModalClosedAfterSubmit || qaGroupDbSum !== 16480000) {
    failures.push(`Group proration/save mismatch: ui=${groupGrandTotal}, db=${qaGroupDbSum}`);
  }
  if (!singleToggleVisible || !singleModalClosedAfterSubmit || qaSingleBooking?.grossRoomTotal !== 5500000) {
    failures.push('Single 31-night booking test failed');
  }
  if (mobileOverflowPx > 0) failures.push(`Mobile overflow: ${mobileOverflowPx}px`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console or page errors detected');

  if (failures.length > 0) {
    throw new Error('QA_GROUP_BOOKING_MODAL_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_GROUP_BOOKING_MODAL_TESTS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
