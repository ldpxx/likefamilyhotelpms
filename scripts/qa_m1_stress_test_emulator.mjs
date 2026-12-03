import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/M1_STRESS_TEST');
fs.mkdirSync(outDir, { recursive: true });

// 1. Seed 10,962+ bookings, 15,850+ transactions, 5,580+ guests, 302+ guest_documents into Emulator
execFileSync(process.execPath, [path.resolve(rootDir, 'scripts/seed_load_test_emulator.mjs')], {
  stdio: 'inherit',
});

// 2. Run OPT-1.7 cleanup on Emulator (remove 270KB legacy logoBase64 from form_templates)
execFileSync(
  process.execPath,
  [path.resolve(rootDir, 'scripts/cleanup_form_templates_logo.mjs'), '--target=emulator', '--confirm=true'],
  { stdio: 'inherit' }
);

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);
const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const app = appMod.initializeApp(emuConfig, 'M1StressCheck');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
await authMod.signInWithEmailAndPassword(auth, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');

// Measure exact Hot State Firestore Reads on cold start (matching PmsContext.tsx M1 listeners)
const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const addD = (offset) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
const sevenDaysAgoIso = addD(-7);
const fourteenDaysAgoIso = addD(-14);

const [
  cfgSnap,
  tplSnap,
  rtSnap,
  rmSnap,
  cgSnap,
  staffSnap,
  bWinSnap,
  bActSnap,
  txHotSnap,
  maintSnap,
  shiftSnap,
] = await Promise.all([
  fsMod.getDoc(fsMod.doc(db, 'hotel_config', 'main')),
  fsMod.getDocs(fsMod.collection(db, 'form_templates')),
  fsMod.getDocs(fsMod.collection(db, 'room_types')),
  fsMod.getDocs(fsMod.collection(db, 'rooms')),
  fsMod.getDocs(fsMod.collection(db, 'customer_groups')),
  fsMod.getDocs(fsMod.collection(db, 'staff_users')),
  fsMod.getDocs(fsMod.query(fsMod.collection(db, 'bookings'), fsMod.where('checkOut', '>=', sevenDaysAgoIso))),
  fsMod.getDocs(fsMod.query(fsMod.collection(db, 'bookings'), fsMod.where('status', 'in', ['in_house', 'reserved']))),
  fsMod.getDocs(fsMod.query(fsMod.collection(db, 'transactions'), fsMod.where('date', '>=', fourteenDaysAgoIso))),
  fsMod.getDocs(fsMod.query(fsMod.collection(db, 'room_maintenances'), fsMod.where('status', '!=', 'completed'))),
  fsMod.getDocs(fsMod.query(fsMod.collection(db, 'shift_handovers'), fsMod.orderBy('createdAt', 'desc'), fsMod.limit(15))),
]);

const coldStartReadsBreakdown = {
  hotel_config: cfgSnap.exists() ? 1 : 0,
  form_templates: tplSnap.size,
  room_types: rtSnap.size,
  rooms: rmSnap.size,
  customer_groups: cgSnap.size,
  staff_users: staffSnap.size,
  bookings_hot_window: bWinSnap.size,
  bookings_hot_active: bActSnap.size,
  transactions_30d: txHotSnap.size,
  room_maintenances_open: maintSnap.size,
  shift_handovers_15: shiftSnap.size,
};
const totalColdStartReads = Object.values(coldStartReadsBreakdown).reduce((s, n) => s + n, 0);

const PORT = 4192;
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
const results = {
  coldStartReadsBreakdown,
  totalColdStartReads,
};

try {
  // === 1. DESKTOP 1440x900 ===
  const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const dPage = await dCtx.newPage();
  dPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[D] ${m.text()}`); });
  dPage.on('pageerror', (e) => pageErrors.push(`[D] ${e.message}`));
  dPage.on('response', (res) => { if (res.status() >= 400) console.log('[HTTP_ERR_D]', res.status(), res.url()); });

  await dPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await dPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  const tLogin0 = Date.now();
  await dPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('owner_emu');
  await dPage.locator('input[type="password"]').first().fill('OwnerEmu#2026');
  await dPage.locator('button[type="submit"]').first().click();
  await dPage.waitForSelector('aside nav', { timeout: 20000 });
  const hydrationMs = Date.now() - tLogin0;
  await dPage.locator('aside button:visible').filter({ hasText: 'Sơ đồ phòng' }).first().click();
  await dPage.waitForSelector('[data-testid="room-grid-card-201"]', { timeout: 10000 });
  await dPage.screenshot({ path: path.join(outDir, 'desktop_cold_start_room_grid.png'), fullPage: false });

  // Open Lịch Calendar & test Sliding Window across 2024-2026 (including cross-month stays)
  await dPage.locator('aside button:visible').filter({ hasText: 'Lịch Calendar' }).first().click();
  await dPage.waitForTimeout(800);

  // Jump to 2024-07-02 (LOADCM2406: 2024-06-20 -> 2024-07-10 cross-month!)
  const dateInput = dPage.locator('input[type="date"]').first();
  await dateInput.fill('2024-07-02');
  await dPage.waitForSelector('[data-testid="calendar-booking-bar-LOADCM2406"]', { timeout: 10000 });
  const sawCrossMonth2407 = (await dPage.locator('[data-testid="calendar-booking-bar-LOADCM2406"]').count()) > 0;
  await dPage.screenshot({ path: path.join(outDir, 'desktop_calendar_2024_07_cross_month.png'), fullPage: false });

  // Jump to 2025-06-05 (LOADCM2505: 2025-05-20 -> 2025-06-14 cross-month!)
  await dateInput.fill('2025-06-05');
  await dPage.waitForSelector('[data-testid="calendar-booking-bar-LOADCM2505"]', { timeout: 10000 });
  const sawCrossMonth2506 = (await dPage.locator('[data-testid="calendar-booking-bar-LOADCM2505"]').count()) > 0;

  // Jump back to Today (Hôm nay) -> verify cached/hot bookings render smoothly
  await dPage.locator('button:visible').filter({ hasText: 'Hôm nay' }).first().click();
  await dPage.waitForTimeout(600);

  // Create a new booking on an open future slot (Room 201 on 2026-12-20 -> 2026-12-22) via "+ Đặt phòng"
  await dPage.locator('button:visible').filter({ hasText: 'Đặt phòng' }).first().click();
  await dPage.waitForSelector('input[placeholder*="Nguyễn Văn An"], input[placeholder*="Tên khách"]', { timeout: 8000 });
  await dPage.locator('input[placeholder*="Nguyễn Văn An"], input[placeholder*="Tên khách"]').first().fill('Khách M1 Stress Test');
  // Set check-in 2026-12-20 and check-out 2026-12-22
  const modalDates = dPage.locator('div.fixed input[type="date"]');
  if ((await modalDates.count()) >= 2) {
    await modalDates.nth(0).fill('2026-12-20');
    await modalDates.nth(1).fill('2026-12-22');
  }
  await dPage.locator('div.fixed button[type="submit"]').first().click();
  await dPage.waitForTimeout(900);

  // Open Tài chính & P&L (on-demand history load)
  await dPage.locator('aside button:visible').filter({ hasText: 'Tài chính & P&L' }).first().click();
  await dPage.waitForTimeout(1200);
  const financeLoaded = (await dPage.locator('text=Tổng doanh thu').count()) > 0 || (await dPage.locator('text=Doanh thu').count()) > 0;
  await dPage.screenshot({ path: path.join(outDir, 'desktop_finance_15850_tx.png'), fullPage: false });

  // Open Đơn, Đoàn & ASM (on-demand history load on 10,962 bookings + 5,580 guests)
  await dPage.locator('aside button:visible').filter({ hasText: 'Đơn, Đoàn & ASM' }).first().click();
  await dPage.waitForTimeout(1200);
  const bookingsTabLoaded = (await dPage.locator('text=Khách M1 Stress Test').count()) > 0 || (await dPage.locator('text=Tìm thấy').count()) > 0;

  await dCtx.close();

  // === 2. MOBILE 390x844 ===
  const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mPage = await mCtx.newPage();
  mPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[M] ${m.text()}`); });
  mPage.on('pageerror', (e) => pageErrors.push(`[M] ${e.message}`));

  await mPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await mPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  const mLogin0 = Date.now();
  await mPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('owner_emu');
  await mPage.locator('input[type="password"]').first().fill('OwnerEmu#2026');
  await mPage.locator('button[type="submit"]').first().click();
  await mPage.waitForSelector('header h1', { timeout: 20000 });
  const mobileHydrationMs = Date.now() - mLogin0;
  const mobileOverflowPx = await mPage.evaluate(() =>
    Math.round(document.documentElement.scrollWidth - window.innerWidth)
  );
  await mPage.screenshot({ path: path.join(outDir, 'mobile_cold_start_room_grid.png'), fullPage: false });
  await mCtx.close();

  results.desktop = {
    hydrationMs,
    sawCrossMonth2407,
    sawCrossMonth2506,
    financeLoaded,
    bookingsTabLoaded,
  };
  results.mobile = {
    mobileHydrationMs,
    mobileOverflowPx,
  };

  console.log('QA_M1_STRESS_RESULTS:', JSON.stringify(results, null, 2));
  console.log('CONSOLE_ERRORS:', consoleErrors.length, consoleErrors);
  console.log('PAGE_ERRORS:', pageErrors.length, pageErrors);

  const failures = [];
  if (totalColdStartReads >= 120) {
    failures.push(`Cold start reads exceeded target (< 120): got ${totalColdStartReads}`);
  }
  if (!sawCrossMonth2407 || !sawCrossMonth2506) {
    failures.push(`Cross-month Calendar Sliding Window failed: 2024-07=${sawCrossMonth2407}, 2025-06=${sawCrossMonth2506}`);
  }
  if (!financeLoaded || !bookingsTabLoaded) {
    failures.push(`On-demand secondary tabs failed: finance=${financeLoaded}, bookings=${bookingsTabLoaded}`);
  }
  if (mobileOverflowPx > 0) {
    failures.push(`Mobile horizontal overflow: ${mobileOverflowPx}px`);
  }
  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    failures.push('Console or page errors detected');
  }

  if (failures.length > 0) {
    throw new Error('QA_M1_STRESS_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_M1_STRESS_TESTS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
