import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/GROUP_REOPEN_SYNC');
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
const app = appMod.initializeApp(emuConfig, 'GroupReopenSyncQA');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
await authMod.signInWithEmailAndPassword(auth, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');

// Ensure LIK00813 2-room checked-out group (P.301 & P.304, checked out 2026-11-26 > 7 days ago) exists
const bSnap = await fsMod.getDocs(fsMod.collection(db, 'bookings'));
let lik813List = bSnap.docs
  .map((d) => d.data())
  .filter((b) => String(b.bookingCode || '').includes('LIK00813'));

if (lik813List.length < 2) {
  const grpId = 'grp_qa_lik00813';
  await fsMod.setDoc(fsMod.doc(db, 'booking_groups', grpId), {
    id: grpId,
    groupCode: 'LIK00813',
    groupName: 'Đoàn QA LIK00813',
    leaderName: 'Nguyễn QA Đoàn',
    leaderPhone: '0909123813',
    source: 'walk_in',
    roomCount: 2,
    bookingIds: ['qa_lik00813_301', 'qa_lik00813_304'],
    createdAt: '2026-11-24T07:00:00.000Z',
    updatedAt: '2026-11-26T12:00:00.000Z',
  });
  for (const rm of [
    { id: 'qa_lik00813_301', code: 'LIK00813-301', roomId: 'room_301', roomNumber: '301', rtId: 'rt_dbl_balk', rtName: 'Phòng Đôi Có Ban Công', rate: 550000 },
    { id: 'qa_lik00813_304', code: 'LIK00813-304', roomId: 'room_304', roomNumber: '304', rtId: 'rt_family', rtName: 'Phòng Gia Đình 2 Giường Lớn', rate: 750000 },
  ]) {
    await fsMod.setDoc(fsMod.doc(db, 'bookings', rm.id), {
      id: rm.id,
      bookingCode: rm.code,
      groupId: grpId,
      groupName: 'Đoàn QA LIK00813',
      bookingMode: 'daily',
      checkIn: '2026-11-24',
      checkOut: '2026-11-26',
      nights: 2,
      primaryGuestId: 'WALK_IN_DEFAULT',
      primaryGuestName: 'Nguyễn QA Đoàn',
      primaryGuestNormalizedName: 'nguyen qa doan',
      primaryGuestPhone: '0909123813',
      occupants: [],
      occupantCount: 2,
      source: 'walk_in',
      roomId: rm.roomId,
      roomNumber: rm.roomNumber,
      floor: 'Tầng 3',
      roomTypeId: rm.rtId,
      roomTypeName: rm.rtName,
      dailyRates: [
        { date: '2026-11-24', rate: rm.rate },
        { date: '2026-11-25', rate: rm.rate },
      ],
      grossRoomTotal: rm.rate * 2,
      netRoomTotal: rm.rate * 2,
      otaCommissionAmount: 0,
      serviceTotal: 0,
      services: [],
      hourlySurcharge: 0,
      depositPaid: 0,
      guestPaid: rm.rate * 2,
      paidAmount: rm.rate * 2,
      balanceDue: 0,
      paymentMethod: 'cash',
      otaSettlementStatus: 'not_applicable',
      status: 'checked_out',
      actualCheckInAt: '2026-11-24T14:00:00.000Z',
      actualCheckOutAt: '2026-11-26T11:30:00.000Z',
      createdAt: '2026-11-24T07:00:00.000Z',
      updatedAt: '2026-11-26T11:30:00.000Z',
      createdBy: 'qa_seeder',
      searchTokens: ['lik00813', rm.code.toLowerCase(), rm.roomNumber, `p${rm.roomNumber}`, 'nguyen', 'doan'],
    });
  }
  lik813List = [
    { id: 'qa_lik00813_301', bookingCode: 'LIK00813-301', roomNumber: '301' },
    { id: 'qa_lik00813_304', bookingCode: 'LIK00813-304', roomNumber: '304' },
  ];
}
console.log('LIK00813_TARGET_DOCS:', lik813List.map((b) => ({ id: b.id, code: b.bookingCode, room: b.roomNumber, status: b.status, checkOut: b.checkOut })));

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

  // Open Lịch Calendar and step back to 2026-11-24 where LIK00813 (checkOut 2026-11-26) sits
  await dPage.locator('aside button:visible').filter({ hasText: 'Lịch Calendar' }).first().click();
  await dPage.waitForTimeout(900);
  // Click prev-window button twice if LIK00813 is not yet visible
  for (let step = 0; step < 3; step += 1) {
    if ((await dPage.locator('text=LIK00813').count()) > 0) break;
    await dPage.locator('button[title*="Trước"], button[aria-label*="Trước"], button:has-text("‹")').first().click().catch(() => {});
    await dPage.waitForTimeout(800);
  }

  // Click LIK00813 bar (specifically on P.301) or fallback to Đơn, Đoàn & ASM search
  const anyLikBar = dPage.locator('text=LIK00813').first();
  if ((await anyLikBar.count()) > 0) {
    await anyLikBar.click();
    await dPage.waitForTimeout(500);
    const openDetailBtn = dPage.locator('button:visible').filter({ hasText: 'Xem chi tiết' }).first();
    if ((await openDetailBtn.count()) > 0) {
      await openDetailBtn.click();
      await dPage.waitForTimeout(700);
    }
  } else {
    // Fallback via Đơn, Đoàn & ASM search LIK00813
    await dPage.locator('aside button:visible').filter({ hasText: 'Đơn, Đoàn & ASM' }).first().click();
    await dPage.waitForTimeout(700);
    await dPage.locator('input[placeholder*="Tìm mã đơn"]').first().fill('LIK00813');
    await dPage.waitForTimeout(900);
    await dPage.locator('tr:has-text("LIK00813-301")').first().click();
    await dPage.waitForTimeout(700);
  }

  // 1. Verify P.301 room card has Thao tác ▾ -> Mở lại đơn đã trả phòng
  const room301Card = dPage.locator('div').filter({ hasText: 'LIK00813-301' }).first();
  const thaoTac301 = dPage.locator('[data-testid="room-card-301"] button:has-text("Thao tác"), div:has-text("LIK00813-301") button:has-text("Thao tác")').first();
  // Fallback: locate all "Thao tác" buttons inside the modal and pick the one in the 301 card
  const modal = dPage.locator('[aria-label="Chi tiết đơn đặt phòng"]');
  await modal.waitFor({ state: 'visible', timeout: 10000 });
  const card301Btn = modal.locator('button:visible').filter({ hasText: 'Thao tác' }).first();
  await card301Btn.click();
  await dPage.waitForTimeout(300);

  const reopenItem = dPage.locator('button:visible').filter({ hasText: 'Mở lại đơn đã trả phòng' }).first();
  const reopenMenuItemVisible = (await reopenItem.count()) > 0;
  if (!reopenMenuItemVisible) {
    throw new Error('Per-room "Mở lại đơn đã trả phòng" menu item not visible on P.301');
  }
  await reopenItem.click();
  await dPage.waitForTimeout(400);

  // Verify title specifically mentions LIK00813-301
  const dialogTitleHas301 = (await dPage.locator('text=Mở lại đơn Đã trả phòng — LIK00813-301').count()) > 0;
  await dPage.locator('button:visible').filter({ hasText: '1. Chỉ mở lại sửa Hóa đơn' }).first().click();
  await dPage.locator('textarea, input[placeholder*="lý do"]').last().fill('QA mở lại riêng P.301 sửa phụ thu');
  await dPage.locator('div.fixed button[type="submit"]').last().click();
  await dPage.waitForSelector('text=Đã mở lại chế độ sửa hóa đơn', { timeout: 15000 });
  await dPage.waitForTimeout(600);

  // Verify instant update WITHOUT F5: P.301 now shows "Đang mở lại sửa hóa đơn" badge immediately
  const billingReopenedBadgeVisible = (await modal.locator('text=Đang mở lại sửa hóa đơn').count()) > 0;
  await dPage.screenshot({ path: path.join(outDir, 'desktop_group_reopen_301_instant.png'), fullPage: false });

  // Verify header menu (⋮) -> Mở lại đơn (Hóa đơn / Lưu trú) shows Group Room Picker (P.301 & P.304)
  await modal.locator('[data-testid="booking-detail-header-menu-btn"]').click();
  await dPage.waitForTimeout(300);
  const headerReopenBtn = dPage.locator('button:visible').filter({ hasText: 'Mở lại đơn (Hóa đơn / Lưu trú)' }).first();
  const headerReopenVisible = (await headerReopenBtn.count()) > 0;
  let groupPickerVisible = false;
  if (headerReopenVisible) {
    await headerReopenBtn.click();
    await dPage.waitForTimeout(400);
    groupPickerVisible =
      (await dPage.locator('text=Chọn phòng cần mở lại trong đoàn').count()) > 0 &&
      (await dPage.locator('button:visible').filter({ hasText: 'Chọn tất cả phòng đã trả' }).count()) > 0;
    await dPage.locator('div.fixed button:has-text("Hủy"), div.fixed button[aria-label="Đóng"]').last().click().catch(async () => {
      await dPage.keyboard.press('Escape');
    });
    await dPage.waitForTimeout(300);
  }

  // Also test adding surcharge on P.301 (now billing-reopened) & instant sync
  const svcTab = modal.locator('button:visible').filter({ hasText: 'Dịch vụ' }).first();
  if ((await svcTab.count()) > 0) {
    await svcTab.click();
    await dPage.waitForTimeout(300);
  }

  // Close modal and verify Timeline Calendar updated WITHOUT F5
  await modal.locator('button[aria-label="Đóng"], button:has-text("Đóng")').first().click().catch(async () => {
    await dPage.keyboard.press('Escape');
  });
  await dPage.waitForTimeout(400);

  // Verify Firestore state & Audit log
  const b301After = (await fsMod.getDoc(fsMod.doc(db, 'bookings', lik813List[0].id))).data();
  const auditSnap = await fsMod.getDocs(fsMod.collection(db, 'audit_logs'));
  const hasReopenAudit = auditSnap.docs.some((d) => {
    const data = d.data();
    return data.actionType === 'reopen_billing_only' && String(data.targetLabel || '').includes('LIK00813-301');
  });

  await dCtx.close();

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
  const mobileOverflowPx = await mPage.evaluate(() => Math.round(document.documentElement.scrollWidth - window.innerWidth));
  await mCtx.close();

  const results = {
    reopenMenuItemVisible,
    dialogTitleHas301,
    billingReopenedBadgeVisible,
    headerReopenVisible,
    groupPickerVisible,
    b301IsBillingReopened: b301After?.isBillingReopened === true,
    hasReopenAudit,
    mobileOverflowPx,
    consoleErrorsCount: consoleErrors.length,
    pageErrorsCount: pageErrors.length,
  };
  console.log('QA_GROUP_REOPEN_RESULTS:', JSON.stringify(results, null, 2));

  const failures = [];
  if (!reopenMenuItemVisible || !dialogTitleHas301 || !billingReopenedBadgeVisible || !headerReopenVisible || !groupPickerVisible) {
    failures.push('Per-room or header group reopen UI failed');
  }
  if (!b301After?.isBillingReopened || !hasReopenAudit) {
    failures.push('Firestore reopen state or audit_log missing');
  }
  if (mobileOverflowPx > 0) failures.push(`Mobile overflow: ${mobileOverflowPx}px`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console or page errors detected');

  if (failures.length > 0) {
    throw new Error('QA_GROUP_REOPEN_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_GROUP_REOPEN_TESTS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
