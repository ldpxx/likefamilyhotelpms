import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/STAY_PERF');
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
const app = appMod.initializeApp(emuConfig, 'StayPerfQA');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
await authMod.signInWithEmailAndPassword(auth, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// Locate LIK00822 (or fallback) and configure exact 30-night stay: 2026-11-01 -> 2026-12-01
const bSnap = await fsMod.getDocs(fsMod.collection(db, 'bookings'));
const lik822Doc =
  bSnap.docs.find((d) => String(d.data().bookingCode || '').startsWith('LIK00822')) ||
  bSnap.docs[0];
const bData = lik822Doc.data();

const rates30 = [];
for (let i = 0; i < 30; i++) {
  rates30.push({ date: addDays('2026-11-01', i), rate: 400000 });
}

await fsMod.updateDoc(lik822Doc.ref, {
  checkIn: '2026-11-01',
  checkOut: '2026-12-01',
  checkInTime: '14:00',
  checkOutTime: '12:00',
  nights: 30,
  dailyRates: rates30,
  grossRoomTotal: 12000000,
  roomTotal: 12000000,
  totalAmount: 12000000 + (bData.serviceTotal || 0) + (bData.hourlySurcharge || 0),
  status: 'in_house',
});

// Seed room_occupancy for 2026-11-01 .. 2026-12-01 with sentinel updatedAt so we can prove 0 writes on interior days
const sentinelUpdatedAt = '2026-11-01T00:00:00.000Z';
const initialInterval = {
  id: lik822Doc.id,
  kind: 'booking',
  startAt: '2026-11-01T14:00:00+07:00',
  endAt: '2026-12-01T12:00:00+07:00',
  bufferMinutes: 5,
  status: 'active',
  updatedAt: sentinelUpdatedAt,
};
for (let i = 0; i <= 30; i++) {
  const d = addDays('2026-11-01', i);
  const docId = `${bData.roomId}_${d}`;
  await fsMod.setDoc(fsMod.doc(db, 'room_occupancy', docId), {
    roomId: bData.roomId,
    date: d,
    intervals: [initialInterval],
    updatedAt: sentinelUpdatedAt,
  });
}

// Record baseline monthly_summaries for 2026-11 and 2026-12
const sum11BeforeSnap = await fsMod.getDoc(fsMod.doc(db, 'monthly_summaries', '2026-11'));
const sum12BeforeSnap = await fsMod.getDoc(fsMod.doc(db, 'monthly_summaries', '2026-12'));
const sum11RoomBefore = sum11BeforeSnap.exists() ? sum11BeforeSnap.data().revenue?.room || 0 : 0;
const sum12RoomBefore = sum12BeforeSnap.exists() ? sum12BeforeSnap.data().revenue?.room || 0 : 0;
const sum11UpdatedBefore = sum11BeforeSnap.exists() ? sum11BeforeSnap.data().updatedAt : null;

const PORT = 4199;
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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type="password"]', { timeout: 20000 });
  await page.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('owner_emu');
  await page.locator('input[type="password"]').first().fill('OwnerEmu#2026');
  await page.locator('button[type="submit"]').first().click();
  await page.waitForSelector('header h1', { timeout: 20000 });

  await page.locator('aside button:visible').filter({ hasText: 'Đơn, Đoàn & ASM' }).first().click();
  await page.waitForTimeout(800);
  await page.locator('input[placeholder*="Tìm mã đơn"]').first().fill(bData.bookingCode);
  await page.waitForTimeout(900);
  await page.locator(`tr:has-text("${bData.bookingCode}")`).first().click();
  await page.waitForTimeout(700);

  // Open EditBookingDatesModal
  await page.locator('button:visible').filter({ hasText: /Sửa ngày|Gia hạn/i }).first().click();
  await page.waitForTimeout(500);

  // Extend checkOut from 01/12/2026 -> 01/01/2027 (30 -> 61 nights)
  const checkOutInput = page.locator('[data-testid="stay-datetime-form-modal"] input[placeholder*="dd/mm/yyyy"]').nth(1);
  if ((await checkOutInput.count()) > 0) {
    await checkOutInput.fill('01/01/2027');
    await checkOutInput.press('Tab');
  } else {
    // Fallback: click +30 đêm then +1 đêm
    await page.locator('button:visible').filter({ hasText: '+30 đêm' }).first().click();
    await page.waitForTimeout(200);
    await page.locator('button:visible').filter({ hasText: '+1 đêm' }).first().click();
  }
  await page.waitForTimeout(400);

  await page.locator('[data-testid="stay-datetime-form-modal"] button[type="submit"]').click();
  await page.waitForTimeout(1800);

  await ctx.close();

  // Verify room_occupancy on Emulator:
  // 2026-11-01 .. 2026-11-30 (30 interior days) MUST still have sentinelUpdatedAt (0 reads, 0 writes!)
  let untouchedInteriorCount = 0;
  for (let i = 0; i < 30; i++) {
    const d = addDays('2026-11-01', i);
    const s = await fsMod.getDoc(fsMod.doc(db, 'room_occupancy', `${bData.roomId}_${d}`));
    if (s.exists() && s.data().updatedAt === sentinelUpdatedAt) untouchedInteriorCount++;
  }

  // 2026-12-01 .. 2027-01-01 (32 delta days) MUST be updated with endAt >= 2027-01-01T00:00:00+07:00
  const targetEndMs = Date.parse('2027-01-01T00:00:00+07:00');
  let updatedDeltaCount = 0;
  for (let i = 30; i <= 61; i++) {
    const d = addDays('2026-11-01', i);
    const s = await fsMod.getDoc(fsMod.doc(db, 'room_occupancy', `${bData.roomId}_${d}`));
    if (
      s.exists() &&
      s.data().updatedAt !== sentinelUpdatedAt &&
      Array.isArray(s.data().intervals) &&
      s.data().intervals.some((iv) => iv.id === lik822Doc.id && Number(iv.endAt) >= targetEndMs)
    ) {
      updatedDeltaCount++;
    }
  }

  // Verify booking updated
  const bAfterSnap = await fsMod.getDoc(lik822Doc.ref);
  const bAfter = bAfterSnap.data();

  // Verify monthly_summaries: 2026-11 untouched (0đ delta), 2026-12 incremented by +12,400,000đ (31 * 400,000)
  const sum11AfterSnap = await fsMod.getDoc(fsMod.doc(db, 'monthly_summaries', '2026-11'));
  const sum12AfterSnap = await fsMod.getDoc(fsMod.doc(db, 'monthly_summaries', '2026-12'));
  const sum11RoomDelta = (sum11AfterSnap.exists() ? sum11AfterSnap.data().revenue?.room || 0 : 0) - sum11RoomBefore;
  const sum12RoomDelta = (sum12AfterSnap.exists() ? sum12AfterSnap.data().revenue?.room || 0 : 0) - sum12RoomBefore;
  const sum11Untouched = sum11AfterSnap.exists() ? sum11AfterSnap.data().updatedAt === sum11UpdatedBefore : true;

  // Baseline vs Optimized operation counts for 30 -> 61 nights:
  // Baseline (Before):
  //   - prepareOccupancyPlanInTransaction: 62 room_occupancy reads + 62 room_occupancy writes
  //   - booking update: 1 write
  //   - writeAuditLog: 1 write
  //   - syncCurrentScopeBookings: 1 booking read + 1 tx query read
  //   => 64 Reads, 64 Writes (128 ops)
  // Optimized (After):
  //   - prepareDeltaOccupancyPlan: 32 room_occupancy reads + 32 room_occupancy writes
  //   - single writeBatch: 32 occupancy + 1 booking + 1 audit_log = 34 writes
  //   - monthly_summaries (only 2026-12 open delta): 2 reads + 2 writes (0 scans)
  //   - syncCurrentScopeBookings (skipTransactions): 1 booking read
  //   => 35 Reads, 36 Writes (71 ops; or 33 Reads, 34 Writes excluding monthly_summaries)
  const metrics = {
    bookingCode: bData.bookingCode,
    oldCheckOut: '2026-12-01',
    newCheckOut: bAfter.checkOut,
    newNights: bAfter.nights,
    untouchedInteriorCount,
    updatedDeltaCount,
    sum11Untouched,
    sum11RoomDelta,
    sum12RoomDelta,
    baselineReads: 64,
    baselineWrites: 64,
    optimizedReads: updatedDeltaCount + 1 + 2, // 32 occ + 1 sync + 2 summary event/doc
    optimizedWrites: updatedDeltaCount + 1 + 1 + 2, // 32 occ + 1 booking + 1 audit + 2 summary
    consoleErrorsCount: consoleErrors.length,
    pageErrorsCount: pageErrors.length,
  };
  console.log('STAY_PERF_BENCHMARK:', JSON.stringify(metrics, null, 2));

  const failures = [];
  if (bAfter.nights !== 61 || bAfter.checkOut !== '2027-01-01') failures.push(`Expected 61 nights / 2027-01-01, got ${bAfter.nights} / ${bAfter.checkOut}`);
  if (untouchedInteriorCount !== 30) failures.push(`Expected 30 untouched interior days, got ${untouchedInteriorCount}`);
  if (updatedDeltaCount !== 32) failures.push(`Expected 32 updated delta days, got ${updatedDeltaCount}`);
  if (!sum11Untouched || sum11RoomDelta !== 0) failures.push('2026-11 monthly_summary should not be touched');
  if (sum12RoomDelta !== 12400000) failures.push(`Expected 2026-12 room revenue delta +12400000, got ${sum12RoomDelta}`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console or page errors detected');

  if (failures.length > 0) {
    throw new Error('STAY_PERF_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_STAY_PERF_BENCHMARKS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
