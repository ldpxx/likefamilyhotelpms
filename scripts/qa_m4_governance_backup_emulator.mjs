import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'QA_REPORTS/M4_GOVERNANCE_BACKUP');
const dlDir = path.join(os.tmpdir(), 'lfpms_m4_downloads');
fs.rmSync(dlDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(dlDir, { recursive: true });

// 1. Seed Emulator with prod_snapshot_2026-12-03 + 302 guest_documents + 10,962 bookings
execFileSync(process.execPath, [path.resolve(rootDir, 'scripts/seed_load_test_emulator.mjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [path.resolve(rootDir, 'scripts/cleanup_form_templates_logo.mjs'), '--target=emulator', '--confirm=true'], { stdio: 'inherit' });

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);
const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const app = appMod.initializeApp(emuConfig, 'M4GovernanceCheck');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
await authMod.signInWithEmailAndPassword(auth, 'ducphuong84@gmail.com', 'DemoSa#2026');
const emuGdSnap = await fsMod.getDocs(fsMod.collection(db, 'guest_documents'));
console.log('EMU_GD_COUNT_BEFORE_UI:', emuGdSnap.size);

const PORT = 4195;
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
const downloadedFiles = [];

function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

try {
  const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const dPage = await dCtx.newPage();
  dPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[D] ${m.text()}`); });
  dPage.on('pageerror', (e) => pageErrors.push(`[D] ${e.message}`));
  dPage.on('framenavigated', (f) => console.log('FRAME_NAV:', f.url()));
  dPage.on('download', async (dl) => {
    const dest = path.join(dlDir, dl.suggestedFilename());
    await dl.saveAs(dest);
    downloadedFiles.push(dest);
  });

  // Login as SuperAdmin on /superadmin
  await dPage.goto(`http://127.0.0.1:${PORT}/superadmin`, { waitUntil: 'domcontentloaded' });
  await dPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  await dPage.locator('input[type="email"], input[type="text"]').first().fill('ducphuong84@gmail.com');
  await dPage.locator('input[type="password"]').first().fill('DemoSa#2026');
  await dPage.locator('button[type="submit"]').first().click();
  await dPage.waitForSelector('header h1', { timeout: 20000 });

  // Navigate to Cài đặt & Sao lưu -> Tab Dọn ảnh cũ & Sao lưu (SuperAdmin)
  await dPage.locator('aside button:visible').filter({ hasText: 'Cài đặt & Sao lưu' }).first().click();
  await dPage.waitForTimeout(700);
  await dPage.locator('button:visible').filter({ hasText: 'Dọn ảnh cũ & Sao lưu' }).first().click();
  await dPage.waitForTimeout(800);
  console.log('STEP_SETTINGS_H1:', await dPage.locator('header h1').textContent());

  // 1. Export Core Data JSON (Stream 1: 0 Base64)
  const coreBtn = dPage.locator('button:visible').filter({ hasText: 'Xuất Core Data JSON' }).first();
  await coreBtn.waitFor({ state: 'visible', timeout: 10000 });
  const [coreDl] = await Promise.all([
    dPage.waitForEvent('download', { timeout: 60000 }),
    coreBtn.click(),
  ]);
  const coreFile = path.join(dlDir, coreDl.suggestedFilename());
  await coreDl.saveAs(coreFile);
  const coreParsed = JSON.parse(fs.readFileSync(coreFile, 'utf8'));
  const coreShaValid = coreParsed.manifest?.sha256 === sha256Hex(JSON.stringify(coreParsed.data));
  const coreHasAnyBase64 = JSON.stringify(coreParsed.data.guestDocumentsMetadata || []).includes('data:image/');
  console.log('CORE_BACKUP_OK:', { coreShaValid, coreHasAnyBase64, counts: coreParsed.manifest?.counts });

  // 2. Scan guest_documents for Safe Pruning
  const h1BeforeScan = await dPage.locator('header h1').textContent();
  console.log('STEP_BEFORE_SCAN_H1:', h1BeforeScan);
  if (!h1BeforeScan?.includes('Cài đặt')) {
    await dPage.locator('aside button:visible').filter({ hasText: 'Cài đặt & Sao lưu' }).first().click();
    await dPage.waitForTimeout(500);
    await dPage.locator('button:visible').filter({ hasText: 'Dọn ảnh cũ & Sao lưu' }).first().click();
    await dPage.waitForTimeout(500);
  }
  await dPage.locator('button:visible').filter({ hasText: 'Quét thống kê & Xem trước' }).first().click();
  await dPage.waitForSelector('text=Đủ điều kiện dọn:', { timeout: 30000 });
  const scanSummaryText = await dPage.locator('text=Đủ điều kiện dọn:').locator('..').textContent();
  console.log('SCAN_SUMMARY_TEXT:', scanSummaryText);

  // Verify Xác nhận dọn ảnh button is DISABLED before verification
  const pruneBtn = dPage.locator('button:visible').filter({ hasText: 'Xác nhận dọn ảnh' }).first();
  const pruneDisabledBeforeGate = await pruneBtn.isDisabled();

  // 3. Export Media Archive batches (Stream 2: <= 50 docs/file)
  await dPage.locator('button:visible').filter({ hasText: '1. Xuất Media Archive' }).first().click();
  await dPage.waitForSelector('text=Đã xuất lô', { timeout: 25000 });
  await dPage.waitForTimeout(1000);
  const mediaFiles = downloadedFiles.filter((f) => path.basename(f).startsWith('MediaArchive_') && f.endsWith('.json'));
  const allMediaPartsValid =
    mediaFiles.length >= 2 &&
    mediaFiles.every((f) => {
      const p = JSON.parse(fs.readFileSync(f, 'utf8'));
      return (
        p.manifest?.schemaVersion === 'm4-media-v1' &&
        p.documents.length <= 50 &&
        p.manifest?.sha256 === sha256Hex(JSON.stringify(p.documents))
      );
    });

  // 4. Test Pre-Prune Verification Gate: reject tampered file first
  const tamperedPath = path.join(dlDir, 'tampered_media.json');
  const firstPart = JSON.parse(fs.readFileSync(mediaFiles[0], 'utf8'));
  firstPart.manifest.sha256 = '0000deadbeef';
  fs.writeFileSync(tamperedPath, JSON.stringify(firstPart), 'utf8');

  const fileInputs = dPage.locator('input[type="file"]');
  await fileInputs.nth(0).setInputFiles(tamperedPath);
  await dPage.waitForTimeout(500);
  const tamperedRejected = (await dPage.locator('text=sai mã băm SHA-256').count()) > 0 && (await pruneBtn.isDisabled());

  // 5. Upload real MediaArchive_*.json parts -> gate unlocks!
  await fileInputs.nth(0).setInputFiles(mediaFiles);
  await dPage.waitForSelector('text=✓ Hợp lệ', { timeout: 10000 });
  const pruneUnlockedAfterVerify = !(await pruneBtn.isDisabled());

  await dPage.screenshot({ path: path.join(outDir, 'desktop_superadmin_data_governance.png'), fullPage: false });

  // 6. Execute Safe Pruning
  await pruneBtn.click();
  await dPage.waitForSelector('div.fixed button:has-text("Xóa ảnh cũ")', { timeout: 5000 });
  await dPage.locator('div.fixed button:has-text("Xóa ảnh cũ")').last().click();
  await dPage.waitForSelector('text=Đã dọn an toàn', { timeout: 25000 });

  // Verify Firestore Emulator state after Safe Pruning
  const prunedSnap = await fsMod.getDoc(fsMod.doc(db, 'guest_documents', 'load_gd_0001'));
  const prunedDoc = prunedSnap.data();
  const prunedMetadataPreserved =
    prunedDoc.isPruned === true &&
    prunedDoc.frontImageBase64 === null &&
    Boolean(prunedDoc.backupBatchId) &&
    Boolean(prunedDoc.backupChecksum) &&
    Boolean(prunedDoc.guestName);

  // 7. Test Restore & Verify (Dry-Run + Restore Missing from part1)
  await dPage.locator('input[type="file"]').last().setInputFiles(mediaFiles[0]);
  await dPage.waitForTimeout(300);
  await dPage.locator('button:visible').filter({ hasText: 'Kiểm tra toàn vẹn (Dry-Run)' }).first().click();
  await dPage.waitForSelector('text=Chế độ Dry-Run (0 ghi)', { timeout: 10000 });

  await dPage.locator('button:visible').filter({ hasText: 'Khôi phục bản ghi thiếu' }).first().click();
  await dPage.waitForSelector('text=Đã khôi phục', { timeout: 15000 });

  const restoredSnap = await fsMod.getDoc(fsMod.doc(db, 'guest_documents', 'load_gd_0001'));
  const restoredDoc = restoredSnap.data();
  const restorePart1Worked =
    restoredDoc.isPruned === false && Boolean(restoredDoc.frontImageBase64);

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
    coreShaValid,
    coreHasAnyBase64,
    coreCounts: coreParsed.manifest?.counts,
    mediaPartsCount: mediaFiles.length,
    allMediaPartsValid,
    pruneDisabledBeforeGate,
    tamperedRejected,
    pruneUnlockedAfterVerify,
    prunedMetadataPreserved,
    restorePart1Worked,
    mobileOverflowPx,
    consoleErrorsCount: consoleErrors.length,
    pageErrorsCount: pageErrors.length,
  };
  console.log('QA_M4_RESULTS:', JSON.stringify(results, null, 2));

  const failures = [];
  if (!coreShaValid || coreHasAnyBase64) failures.push('CoreDataBackup SHA-256 or Zero-Base64 check failed');
  if (!allMediaPartsValid) failures.push('MediaArchive batch split or SHA-256 check failed');
  if (!pruneDisabledBeforeGate || !tamperedRejected || !pruneUnlockedAfterVerify) {
    failures.push('Pre-Prune Verification Gate failed');
  }
  if (!prunedMetadataPreserved) failures.push('Safe Pruning metadata preservation failed');
  if (!restorePart1Worked) failures.push('MediaArchive restore failed');
  if (mobileOverflowPx > 0) failures.push(`Mobile overflow: ${mobileOverflowPx}px`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console or page errors detected');

  if (failures.length > 0) {
    throw new Error('QA_M4_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_M4_TESTS_PASSED');
} catch (err) {
  try {
    const pages = browser.contexts().flatMap((c) => c.pages());
    if (pages[0]) {
      await pages[0].screenshot({ path: path.join(outDir, 'debug_fail.png'), fullPage: false });
    }
  } catch {}
  console.error('QA_M4_ERROR_CONSOLE:', consoleErrors);
  console.error('QA_M4_ERROR_PAGE:', pageErrors);
  throw err;
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
