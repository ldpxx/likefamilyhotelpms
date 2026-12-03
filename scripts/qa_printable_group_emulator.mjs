import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/PRINTABLE_GROUP');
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
const app = appMod.initializeApp(emuConfig, 'PrintableGroupQA');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
await authMod.signInWithEmailAndPassword(auth, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');

// Inspect LIK00848 (or fallback to any multi-room group)
const bSnap = await fsMod.getDocs(fsMod.collection(db, 'bookings'));
const lik848Rooms = bSnap.docs
  .map((d) => d.data())
  .filter((b) => String(b.bookingCode || '').startsWith('LIK00848'))
  .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }));

console.log(
  'LIK00848_ROOMS:',
  lik848Rooms.map((b) => ({
    code: b.bookingCode,
    room: b.roomNumber,
    grossRoomTotal: b.grossRoomTotal,
    serviceTotal: b.serviceTotal,
    hourlySurcharge: b.hourlySurcharge,
  }))
);

const expectedAllTotal = lik848Rooms.reduce(
  (s, b) => s + (b.grossRoomTotal || 0) + (b.serviceTotal || 0) + (b.hourlySurcharge || 0),
  0
);
const firstTwo = lik848Rooms.slice(0, 2);
const expectedTwoTotal = firstTwo.reduce(
  (s, b) => s + (b.grossRoomTotal || 0) + (b.serviceTotal || 0) + (b.hourlySurcharge || 0),
  0
);

const PORT = 4197;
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

  // Open Đơn, Đoàn & ASM -> search LIK00848 -> open BookingDetailModal
  await dPage.locator('aside button:visible').filter({ hasText: 'Đơn, Đoàn & ASM' }).first().click();
  await dPage.waitForTimeout(800);
  await dPage.locator('input[placeholder*="Tìm mã đơn"]').first().fill('LIK00848');
  await dPage.waitForTimeout(900);
  await dPage.locator('tr:has-text("LIK00848")').first().click();
  await dPage.waitForTimeout(700);

  // Open PrintableFormModal via header ⋮ menu -> Phiếu thanh toán
  await dPage.locator('[data-testid="booking-detail-header-menu-btn"]').click();
  await dPage.waitForTimeout(300);
  await dPage.locator('button:visible').filter({ hasText: /Phiếu thanh toán|Hóa đơn thanh toán/i }).first().click();
  await dPage.waitForSelector('[data-testid="form-paper-grand-total"]', { timeout: 10000 });
  await dPage.waitForTimeout(500);

  const printModal = dPage.locator('div.fixed.inset-0.z-50').last();

  // 1. Default = Tất cả phòng
  const allScopeTotalText = await printModal.locator('[data-testid="form-paper-grand-total"]').textContent();
  const allScopeTotal = parseVnd(allScopeTotalText);
  const allRoomsShownCount = await printModal.locator('[data-testid="form-paper-room-charge-line"]').count();
  await dPage.screenshot({ path: path.join(outDir, 'desktop_print_group_all.png'), fullPage: false });

  // 2. Switch to Phòng lẻ -> Bỏ chọn -> verify empty notice & disabled print
  await printModal.locator('button:visible').filter({ hasText: 'Phòng lẻ' }).first().click();
  await dPage.waitForTimeout(300);
  await printModal.locator('button:visible').filter({ hasText: 'Bỏ chọn' }).first().click();
  await dPage.waitForTimeout(200);
  const emptyPromptVisible = (await printModal.locator('text=Chọn ít nhất một phòng để in hoặc tải phiếu').count()) > 0;
  const printDisabledWhenEmpty = await printModal.locator('button:visible').filter({ hasText: 'In / Lưu PDF' }).first().isDisabled();

  // 3. Select 2 specific rooms (firstTwo) -> verify recalculated total matches expectedTwoTotal
  for (const r of firstTwo) {
    await printModal.locator('aside button:visible').filter({ hasText: `P.${r.roomNumber} -` }).first().click();
  }
  await dPage.waitForTimeout(300);
  const twoScopeTotalText = await printModal.locator('[data-testid="form-paper-grand-total"]').textContent();
  const twoScopeTotal = parseVnd(twoScopeTotalText);
  const twoRoomsShownCount = await printModal.locator('[data-testid="form-paper-room-charge-line"]').count();

  // 4. Switch to Xác nhận đặt phòng & Đăng ký nhận phòng
  await printModal.locator('button:visible').filter({ hasText: 'Xác nhận đặt phòng' }).first().click();
  await dPage.waitForTimeout(300);
  const confirmTabHasScope = (await printModal.locator('text=Phòng lẻ').count()) > 0;

  await printModal.locator('button:visible').filter({ hasText: 'Đăng ký nhận phòng' }).first().click();
  await dPage.waitForTimeout(300);
  const regTabHasScope = (await printModal.locator('text=Phòng lẻ').count()) > 0;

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
    groupRoomCount: lik848Rooms.length,
    expectedAllTotal,
    allScopeTotal,
    allRoomsShownCount,
    emptyPromptVisible,
    printDisabledWhenEmpty,
    expectedTwoTotal,
    twoScopeTotal,
    twoRoomsShownCount,
    confirmTabHasScope,
    regTabHasScope,
    mobileOverflowPx,
    consoleErrorsCount: consoleErrors.length,
    pageErrorsCount: pageErrors.length,
  };
  console.log('QA_PRINTABLE_GROUP_RESULTS:', JSON.stringify(results, null, 2));

  const failures = [];
  if (lik848Rooms.length < 2) failures.push('LIK00848 group has < 2 rooms');
  if (allScopeTotal !== expectedAllTotal) failures.push(`All-room total mismatch: expected ${expectedAllTotal}, got ${allScopeTotal}`);
  if (allRoomsShownCount !== lik848Rooms.length) failures.push(`Expected ${lik848Rooms.length} room rows, got ${allRoomsShownCount}`);
  if (!emptyPromptVisible || !printDisabledWhenEmpty) failures.push('Empty room selection guard failed');
  if (twoScopeTotal !== expectedTwoTotal || twoRoomsShownCount !== 2) {
    failures.push(`2-room custom selection mismatch: expected ${expectedTwoTotal}, got ${twoScopeTotal} (${twoRoomsShownCount} rows)`);
  }
  if (!confirmTabHasScope || !regTabHasScope) failures.push('Scope selector missing on confirmation/registration tabs');
  if (mobileOverflowPx > 0) failures.push(`Mobile overflow: ${mobileOverflowPx}px`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console or page errors detected');

  if (failures.length > 0) {
    throw new Error('QA_PRINTABLE_GROUP_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_PRINTABLE_GROUP_TESTS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
