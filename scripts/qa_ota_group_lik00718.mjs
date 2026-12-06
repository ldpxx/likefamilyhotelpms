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
const appSa = appMod.initializeApp(emuConfig, 'Ota718Sa');
const appOwn = appMod.initializeApp(emuConfig, 'Ota718Own');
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

const fixture = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'tests/fixtures/ota-group-lik00718/fixture.json'), 'utf8'));
await fsMod.setDoc(fsMod.doc(dbSa, 'booking_groups', fixture.group.id), {
  ...fixture.group,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});
for (const b of fixture.bookings) {
  await fsMod.setDoc(fsMod.doc(dbSa, 'bookings', b.id), {
    ...b,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}
for (const t of fixture.transactions) {
  await fsMod.setDoc(fsMod.doc(dbSa, 'transactions', t.id), t);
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
const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERTION_FAILED: ${msg}`);
};

try {
  // --- DESKTOP 1440x900 ---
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
  await dPage.waitForTimeout(600);

  // 1) Open Đối soát OTA -> verify ONLY 2 rows (LIK00718-303: 1.636.752, LIK00718-404: 545.584), total Expedia = 2.182.336
  await dPage.getByRole('button', { name: 'Đối soát OTA' }).first().click();
  await dPage.waitForTimeout(700);

  const otaRows = await dPage.locator('table tbody tr', { hasText: 'SOLGALOVA VERONIKA' }).allInnerTexts();
  assert(otaRows.length === 2, `Expected 2 OTA debt rows for SOLGALOVA VERONIKA, got ${otaRows.length}: ${JSON.stringify(otaRows)}`);
  const joinedOta = otaRows.join('\n');
  assert(joinedOta.includes('1.636.752') && joinedOta.includes('545.584'), `Expected 1.636.752 and 545.584 in OTA rows, got ${joinedOta}`);
  assert(!joinedOta.includes('350.000') && !joinedOta.includes('750.000'), 'Paid cash rooms 304 and 404-2 must NOT appear in OTA debt table');

  const mainOtaText = await dPage.locator('main').innerText();
  assert(mainOtaText.includes('2.182.336'), `Expected channel total 2.182.336 in OTA Reconciliation, got ${mainOtaText}`);

  // 2) Open BookingDetailModal for LIK00718-303 -> Tab Thanh toán
  await dPage.locator('table tbody tr', { hasText: 'LIK00718-303' }).first().locator('td').nth(2).click();
  await dPage.waitForSelector('[data-testid="booking-detail-tab-payment"]', { timeout: 10000 });
  await dPage.locator('[data-testid="booking-detail-tab-payment"]').click();
  await dPage.waitForTimeout(500);

  const payPanelText = await dPage.locator('[data-testid="detail-tab-payment-panel"]').innerText();
  assert(payPanelText.includes('3.282.336'), `Expected total 3.282.336, got ${payPanelText}`);
  assert(payPanelText.includes('1.100.000'), `Expected guest paid 1.100.000, got ${payPanelText}`);
  assert(payPanelText.includes('2.182.336'), `Expected OTA receivable 2.182.336, got ${payPanelText}`);
  assert(payPanelText.includes('P.304 (Đã thu đủ)'), 'Expected P.304 (Đã thu đủ) button');
  assert(payPanelText.includes('P.404 · 15/10–17/10 (Đã thu đủ)'), 'Expected P.404 · 15/10–17/10 (Đã thu đủ) button');
  assert(payPanelText.includes('P.404 · 13/10–15/10 (Chờ OTA: 545.584'), 'Expected P.404 · 13/10–15/10 (Chờ OTA: 545.584) button');
  assert(payPanelText.includes('P.303 (Chờ OTA: 1.636.752'), 'Expected P.303 (Chờ OTA: 1.636.752) button');
  assert(payPanelText.includes('Lịch sử thu chi (2)'), `Expected 2 unique transactions in Lịch sử thu chi, got ${payPanelText}`);
  assert(payPanelText.includes('(P.304)') && payPanelText.includes('(P.404 · 15/10–17/10)'), 'Expected distinct room attribution in transaction history');

  const dOverflow = await dPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!dOverflow, 'Desktop horizontal overflow detected');
  await dCtx.close();

  // --- MOBILE 390x844 ---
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
  await mPage.getByRole('button', { name: 'Đối soát OTA' }).first().click();
  await mPage.waitForTimeout(700);
  const mOtaRows = await mPage.locator('table tbody tr', { hasText: 'SOLGALOVA VERONIKA' }).count();
  assert(mOtaRows === 2, `Mobile expected 2 OTA rows, got ${mOtaRows}`);

  const mOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!mOverflow, 'Mobile horizontal overflow detected');
  await mCtx.close();

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

  console.log('OTA_GROUP_LIK00718_QA_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
