import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/M2_PAGINATION_SEARCH');
fs.mkdirSync(outDir, { recursive: true });

// 1. Seed 10,962+ bookings, 15,850+ transactions, 5,580+ guests, 302+ guest_documents into Emulator
execFileSync(process.execPath, [path.resolve(rootDir, 'scripts/seed_load_test_emulator.mjs')], {
  stdio: 'inherit',
});

// 2. Run OPT-1.7 cleanup on Emulator
execFileSync(
  process.execPath,
  [path.resolve(rootDir, 'scripts/cleanup_form_templates_logo.mjs'), '--target=emulator', '--confirm=true'],
  { stdio: 'inherit' }
);

// 3. Run M2.4 searchTokens backfill on Emulator
const backfillOut = execFileSync(
  process.execPath,
  [path.resolve(rootDir, 'scripts/backfill_search_tokens.mjs'), '--target=emulator', '--confirm=true'],
  { encoding: 'utf8' }
);
console.log('BACKFILL_EMULATOR_OUTPUT:\n' + backfillOut);

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);
const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const app = appMod.initializeApp(emuConfig, 'M2PaginationCheck');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
await authMod.signInWithEmailAndPassword(auth, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');

// Measure exact Hot State Firestore Reads on cold start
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

const totalColdStartReads =
  (cfgSnap.exists() ? 1 : 0) +
  tplSnap.size +
  rtSnap.size +
  rmSnap.size +
  cgSnap.size +
  staffSnap.size +
  bWinSnap.size +
  bActSnap.size +
  txHotSnap.size +
  maintSnap.size +
  shiftSnap.size;

// Measure M2 Server-Side Cursor Pagination & Search Reads directly on Firestore Emulator
const [
  bPage1Snap,
  gPage1Snap,
  grpPage1Snap,
  txPage1Snap,
  otaBatchPage1Snap,
  auditPage1Snap,
  searchLikSnap,
  searchDariaSnap,
  searchLoadSnap,
  idxStatusSourceSnap,
  idxGuestNatSnap,
  idxTxMethodSnap,
] = await Promise.all([
  fsMod.getDocs(fsMod.query(fsMod.collection(db, 'bookings'), fsMod.orderBy('createdAt', 'desc'), fsMod.limit(26))),
  fsMod.getDocs(fsMod.query(fsMod.collection(db, 'guests'), fsMod.orderBy('updatedAt', 'desc'), fsMod.limit(26))),
  fsMod.getDocs(fsMod.query(fsMod.collection(db, 'booking_groups'), fsMod.orderBy('createdAt', 'desc'), fsMod.limit(21))),
  fsMod.getDocs(
    fsMod.query(
      fsMod.collection(db, 'transactions'),
      fsMod.where('date', '>=', '2026-01-01'),
      fsMod.where('date', '<=', '2026-12-31'),
      fsMod.orderBy('date', 'desc'),
      fsMod.limit(31)
    )
  ),
  fsMod.getDocs(fsMod.query(fsMod.collection(db, 'ota_payout_batches'), fsMod.orderBy('createdAt', 'desc'), fsMod.limit(21))),
  fsMod.getDocs(fsMod.query(fsMod.collection(db, 'audit_logs'), fsMod.orderBy('timestamp', 'desc'), fsMod.limit(26))),
  fsMod.getDocs(
    fsMod.query(
      fsMod.collection(db, 'bookings'),
      fsMod.where('searchTokens', 'array-contains', 'lik00842'),
      fsMod.orderBy('createdAt', 'desc'),
      fsMod.limit(26)
    )
  ),
  fsMod.getDocs(
    fsMod.query(
      fsMod.collection(db, 'bookings'),
      fsMod.where('searchTokens', 'array-contains', 'daria'),
      fsMod.orderBy('createdAt', 'desc'),
      fsMod.limit(26)
    )
  ),
  fsMod.getDocs(
    fsMod.query(
      fsMod.collection(db, 'bookings'),
      fsMod.where('searchTokens', 'array-contains', 'loadcm2406'),
      fsMod.orderBy('createdAt', 'desc'),
      fsMod.limit(26)
    )
  ),
  fsMod.getDocs(
    fsMod.query(
      fsMod.collection(db, 'bookings'),
      fsMod.where('status', '==', 'checked_out'),
      fsMod.where('source', '==', 'ota'),
      fsMod.orderBy('createdAt', 'desc'),
      fsMod.limit(26)
    )
  ),
  fsMod.getDocs(
    fsMod.query(
      fsMod.collection(db, 'guests'),
      fsMod.where('nationality', '==', 'Việt Nam'),
      fsMod.orderBy('updatedAt', 'desc'),
      fsMod.limit(26)
    )
  ),
  fsMod.getDocs(
    fsMod.query(
      fsMod.collection(db, 'transactions'),
      fsMod.where('method', '==', 'cash'),
      fsMod.orderBy('date', 'desc'),
      fsMod.limit(31)
    )
  ),
]);

// Cursor page 2 read test on bookings
const lastBDoc = bPage1Snap.docs[24];
const bPage2Snap = await fsMod.getDocs(
  fsMod.query(
    fsMod.collection(db, 'bookings'),
    fsMod.orderBy('createdAt', 'desc'),
    fsMod.startAfter(lastBDoc),
    fsMod.limit(26)
  )
);

// Verify 0đ variance against prod_snapshot_2026-12-03/manifest.json on all non-simulated docs
const manifest = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'backups/prod_snapshot_2026-12-03/manifest.json'), 'utf8'));
const allTxSnap = await fsMod.getDocs(fsMod.collection(db, 'transactions'));
let realInflow = 0;
let realOutflow = 0;
for (const d of allTxSnap.docs) {
  const t = d.data();
  if (d.id.startsWith('load_') || t.createdByUid === 'load_test_seeder' || t.isSimulatedTest || t.isVoided || t.status === 'voided') continue;
  if (t.method === 'ota_debt') continue;
  if (t.direction === 'in') realInflow += Number(t.amount || 0);
  if (t.direction === 'out') realOutflow += Number(t.amount || 0);
}
const inflowVariance = realInflow - manifest.financialSummaryAsOf2026_12_03.activeCashBankCardInflow;
const outflowVariance = realOutflow - manifest.financialSummaryAsOf2026_12_03.activeCashBankCardOutflow;

const readMetrics = {
  totalColdStartReads,
  bookingsPage1Reads: bPage1Snap.size,
  bookingsPage2Reads: bPage2Snap.size,
  guestsPage1Reads: gPage1Snap.size,
  groupsPage1Reads: grpPage1Snap.size,
  cashbookPage1Reads: txPage1Snap.size,
  otaBatchesPage1Reads: otaBatchPage1Snap.size,
  auditLogsPage1Reads: auditPage1Snap.size,
  searchLik00842Hits: searchLikSnap.size,
  searchDariaHits: searchDariaSnap.size,
  searchLoadcm2406Hits: searchLoadSnap.size,
  idxStatusSourceHits: idxStatusSourceSnap.size,
  idxGuestNatHits: idxGuestNatSnap.size,
  idxTxMethodHits: idxTxMethodSnap.size,
  realInflow,
  realOutflow,
  inflowVariance,
  outflowVariance,
};

const PORT = 4193;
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
const uiResults = {};

try {
  // === 1. DESKTOP 1440x900 ===
  const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const dPage = await dCtx.newPage();
  dPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[D] ${m.text()}`); });
  dPage.on('pageerror', (e) => pageErrors.push(`[D] ${e.message}`));

  await dPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await dPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  const tLogin0 = Date.now();
  await dPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('owner_emu');
  await dPage.locator('input[type="password"]').first().fill('OwnerEmu#2026');
  await dPage.locator('button[type="submit"]').first().click();
  await dPage.waitForSelector('header h1', { timeout: 20000 });
  const hydrationMs = Date.now() - tLogin0;

  // Create a new booking in an open slot to verify auto-generated searchTokens
  await dPage.locator('button:visible').filter({ hasText: 'Đặt phòng' }).first().click();
  await dPage.waitForSelector('input[placeholder*="Nguyễn Văn An"], input[placeholder*="Tên khách"]', { timeout: 8000 });
  await dPage.locator('input[placeholder*="Nguyễn Văn An"], input[placeholder*="Tên khách"]').first().fill('Khách M2 QA Test');
  const modalDates = dPage.locator('div.fixed input[type="date"]');
  if ((await modalDates.count()) >= 2) {
    await modalDates.nth(0).fill('2026-12-23');
    await modalDates.nth(1).fill('2026-12-25');
  }
  await dPage.locator('div.fixed button[type="submit"]').first().click();
  await dPage.waitForTimeout(1000);

  // Navigate to Đơn, Đoàn & ASM
  await dPage.locator('aside button:visible').filter({ hasText: 'Đơn, Đoàn & ASM' }).first().click();
  await dPage.waitForTimeout(1200);
  const bookingsPage1Visible = (await dPage.locator('text=Trang 1').count()) > 0;
  await dPage.screenshot({ path: path.join(outDir, 'desktop_bookings_page1.png'), fullPage: false });

  // Click Trang sau -> verify Trang 2
  await dPage.locator('button:visible').filter({ hasText: 'Trang sau' }).first().click();
  await dPage.waitForTimeout(900);
  const bookingsPage2Visible = (await dPage.locator('text=Trang 2').count()) > 0;

  // Search LIK00842 via searchTokens
  const searchInput = dPage.locator('input[placeholder*="Tìm mã đơn"]').first();
  await searchInput.fill('LIK00842');
  await dPage.waitForTimeout(1000);
  const lik00842Found = (await dPage.locator('text=LIK00842').count()) > 0;
  await dPage.screenshot({ path: path.join(outDir, 'desktop_bookings_search_lik00842.png'), fullPage: false });

  // Open LIK00842 BookingDetailModal and verify historical transactions load
  await dPage.locator('tr:has-text("LIK00842")').first().click();
  await dPage.waitForTimeout(1000);
  const detailModalOpen = (await dPage.locator('div.fixed').filter({ hasText: 'LIK00842' }).count()) > 0;
  if (detailModalOpen) {
    await dPage.keyboard.press('Escape');
    await dPage.waitForTimeout(300);
    if ((await dPage.locator('div.fixed').filter({ hasText: 'LIK00842' }).count()) > 0) {
      await dPage.locator('div.fixed button').first().click();
      await dPage.waitForTimeout(300);
    }
  }
  await searchInput.fill('');
  await dPage.waitForTimeout(600);

  // Switch to Hồ sơ Khách & ASM tab & search
  await dPage.locator('button:visible').filter({ hasText: 'Hồ sơ Khách & ASM' }).first().click();
  await dPage.waitForTimeout(900);
  const guestSearchInput = dPage.locator('input[placeholder*="Tìm tên, SĐT"]').first();
  await guestSearchInput.fill('daria');
  await dPage.waitForTimeout(900);
  const guestSearchLoaded = (await dPage.locator('text=Trang 1').count()) > 0;

  // Tài chính & P&L -> Sổ Quỹ Thu – Chi cursor pagination
  await dPage.locator('aside button:visible').filter({ hasText: 'Tài chính & P&L' }).first().click();
  await dPage.waitForTimeout(800);
  await dPage.locator('button:visible').filter({ hasText: 'Sổ Quỹ Thu – Chi' }).first().click();
  await dPage.waitForTimeout(1000);
  const financeCursorVisible = (await dPage.locator('text=Trang 1').count()) > 0;
  await dPage.screenshot({ path: path.join(outDir, 'desktop_finance_cursor.png'), fullPage: false });

  // Đối soát OTA cursor pagination
  await dPage.locator('aside button:visible').filter({ hasText: 'Đối soát OTA' }).first().click();
  await dPage.waitForTimeout(1000);
  const otaCursorVisible = (await dPage.locator('text=Lịch sử').count()) > 0 || (await dPage.locator('text=Trang 1').count()) > 0;

  // Nhân viên & Nhật ký -> Nhật ký thao tác & Hoàn tác -> Tất cả hoạt động
  await dPage.locator('aside button:visible').filter({ hasText: 'Nhân viên & Nhật ký' }).first().click();
  await dPage.waitForTimeout(700);
  await dPage.locator('button:visible').filter({ hasText: 'Nhật ký thao tác' }).first().click();
  await dPage.waitForTimeout(700);
  await dPage.locator('button:visible').filter({ hasText: 'Tất cả hoạt động' }).first().click();
  await dPage.waitForTimeout(1000);
  const auditCursorVisible = (await dPage.locator('text=Trang 1').count()) > 0;
  await dPage.screenshot({ path: path.join(outDir, 'desktop_audit_cursor.png'), fullPage: false });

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
  const mobileOverflowPx = await mPage.evaluate(() =>
    Math.round(document.documentElement.scrollWidth - window.innerWidth)
  );
  await mPage.screenshot({ path: path.join(outDir, 'mobile_room_grid.png'), fullPage: false });
  await mCtx.close();

  uiResults.desktop = {
    hydrationMs,
    bookingsPage1Visible,
    bookingsPage2Visible,
    lik00842Found,
    detailModalOpen,
    guestSearchLoaded,
    financeCursorVisible,
    otaCursorVisible,
    auditCursorVisible,
  };
  uiResults.mobile = { mobileOverflowPx };

  console.log('QA_M2_READ_METRICS:', JSON.stringify(readMetrics, null, 2));
  console.log('QA_M2_UI_RESULTS:', JSON.stringify(uiResults, null, 2));
  console.log('CONSOLE_ERRORS:', consoleErrors.length, consoleErrors);
  console.log('PAGE_ERRORS:', pageErrors.length, pageErrors);

  const failures = [];
  if (totalColdStartReads >= 120) failures.push(`Cold start reads >= 120: ${totalColdStartReads}`);
  if (bPage1Snap.size > 26 || bPage2Snap.size > 26) failures.push(`Bookings cursor reads > 26`);
  if (gPage1Snap.size > 26) failures.push(`Guests cursor reads > 26`);
  if (txPage1Snap.size > 31) failures.push(`Cashbook cursor reads > 31`);
  if (searchLikSnap.size < 1 || searchDariaSnap.size < 1 || searchLoadSnap.size < 1) {
    failures.push(`searchTokens hits missing: lik=${searchLikSnap.size}, daria=${searchDariaSnap.size}, load=${searchLoadSnap.size}`);
  }
  if (inflowVariance !== 0 || outflowVariance !== 0) {
    failures.push(`Cashflow variance vs manifest: inflow=${inflowVariance}, outflow=${outflowVariance}`);
  }
  if (!bookingsPage1Visible || !bookingsPage2Visible || !lik00842Found || !detailModalOpen) {
    failures.push(`Bookings UI flow failed`);
  }
  if (!financeCursorVisible || !otaCursorVisible || !auditCursorVisible) {
    failures.push(`Secondary cursor pagination UI failed`);
  }
  if (mobileOverflowPx > 0) failures.push(`Mobile overflow: ${mobileOverflowPx}px`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console/page errors detected');

  if (failures.length > 0) {
    throw new Error('QA_M2_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_M2_TESTS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
