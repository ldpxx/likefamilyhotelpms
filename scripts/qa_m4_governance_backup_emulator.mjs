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

// Create a regular staff account on Emulator for RBAC & Security Rules testing
const staffApp = appMod.initializeApp(emuConfig, 'M4StaffCreator');
const staffAuth = authMod.getAuth(staffApp);
authMod.connectAuthEmulator(staffAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
const staffCred = await authMod.createUserWithEmailAndPassword(staffAuth, 'staff_qa_m4@likefamilyhotel.com', 'StaffQa#2026');
await fsMod.setDoc(fsMod.doc(db, 'staff_users', staffCred.user.uid), {
  uid: staffCred.user.uid,
  username: 'staff_qa_m4',
  email: 'staff_qa_m4@likefamilyhotel.com',
  name: 'Lễ Tân QA M4',
  role: 'staff',
  isActive: true,
  mustChangePassword: false,
  permissions: { canViewProfit: false, canEditRoomPrices: false, canUndoActions: false, canManageStaff: false, canEditTemplates: false, canEditRoomsAndSources: false },
  createdAt: new Date().toISOString(),
});

// Snapshot pre-prune SHA-256 of all active guest_documents
const prePruneSnap = await fsMod.getDocs(fsMod.collection(db, 'guest_documents'));
const prePruneMap = new Map();
prePruneSnap.forEach((d) => {
  const data = d.data();
  prePruneMap.set(d.id, `${data.frontImageBase64 || ''}|${data.backImageBase64 || ''}|${data.entryStampImageBase64 || ''}`);
});
const totalGdBefore = prePruneSnap.size;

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

  // Verify Honest Reads & Storage Governance Card shows NOT AVAILABLE
  const notAvailableCount = await dPage.locator('text=NOT AVAILABLE').count();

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

  // 2. Scan guest_documents for Safe Pruning
  const h1Now = await dPage.locator('header h1').textContent();
  if (!h1Now?.includes('Cài đặt')) {
    await dPage.locator('aside button:visible').filter({ hasText: 'Cài đặt & Sao lưu' }).first().click();
    await dPage.waitForTimeout(500);
    await dPage.locator('button:visible').filter({ hasText: 'Dọn ảnh cũ & Sao lưu' }).first().click();
    await dPage.waitForTimeout(500);
  }
  await dPage.locator('button:visible').filter({ hasText: 'Quét thống kê & Xem trước' }).first().click();
  await dPage.waitForSelector('text=Đủ điều kiện dọn:', { timeout: 30000 });

  const pruneBtn = dPage.locator('button:visible').filter({ hasText: 'Xác nhận dọn ảnh' }).first();
  const pruneDisabledBeforeGate = await pruneBtn.isDisabled();

  // 3. Export Media Archive batches (6 parts <= 50 docs/file)
  await dPage.locator('button:visible').filter({ hasText: '1. Xuất Media Archive' }).first().click();
  await dPage.waitForSelector('text=Đã xuất lô', { timeout: 25000 });
  await dPage.waitForTimeout(1200);
  const mediaFiles = downloadedFiles.filter((f) => path.basename(f).startsWith('MediaArchive_') && f.endsWith('.json'));
  const exportedDocIds = [];
  const allMediaPartsValid =
    mediaFiles.length === 6 &&
    mediaFiles.every((f) => {
      const p = JSON.parse(fs.readFileSync(f, 'utf8'));
      for (const id of p.manifest.docIds || []) exportedDocIds.push(id);
      return (
        p.manifest?.schemaVersion === 'm4-media-v1' &&
        p.documents.length <= 50 &&
        p.manifest?.sha256 === sha256Hex(JSON.stringify(p.documents))
      );
    });

  // 4. Test Pre-Prune Verification Gate: reject tampered file
  const tamperedPath = path.join(dlDir, 'tampered_media.json');
  const firstPart = JSON.parse(fs.readFileSync(mediaFiles[0], 'utf8'));
  firstPart.manifest.sha256 = '0000deadbeef';
  fs.writeFileSync(tamperedPath, JSON.stringify(firstPart), 'utf8');

  const fileInputs = dPage.locator('input[type="file"]');
  await fileInputs.nth(0).setInputFiles(tamperedPath);
  await dPage.waitForTimeout(500);
  const tamperedRejected = (await dPage.locator('text=sai mã băm SHA-256').count()) > 0 && (await pruneBtn.isDisabled());

  // 5. Upload all 6 real MediaArchive_*.json parts -> gate unlocks!
  await fileInputs.nth(0).setInputFiles(mediaFiles);
  await dPage.waitForSelector('text=✓ Hợp lệ', { timeout: 10000 });
  const pruneUnlockedAfterVerify = !(await pruneBtn.isDisabled());
  await dPage.screenshot({ path: path.join(outDir, 'desktop_superadmin_data_governance.png'), fullPage: false });

  // 6. Execute Safe Pruning
  await pruneBtn.click();
  await dPage.waitForSelector('div.fixed button:has-text("Xóa ảnh cũ")', { timeout: 5000 });
  await dPage.locator('div.fixed button:has-text("Xóa ảnh cũ")').last().click();
  await dPage.waitForSelector('text=Đã dọn an toàn', { timeout: 25000 });

  const prunedSnap = await fsMod.getDoc(fsMod.doc(db, 'guest_documents', 'load_gd_0001'));
  const prunedDoc = prunedSnap.data();
  const prunedMetadataPreserved =
    prunedDoc.isPruned === true &&
    prunedDoc.frontImageBase64 === null &&
    Boolean(prunedDoc.backupBatchId) &&
    Boolean(prunedDoc.backupChecksum) &&
    Boolean(prunedDoc.guestName);

  // 7. FULL RESTORE TEST: Restore ALL 6/6 Media Archive parts (270/270 docs)
  const restoreInput = dPage.locator('input[type="file"]').last();
  await restoreInput.setInputFiles(mediaFiles);
  await dPage.waitForTimeout(400);
  await dPage.locator('button:visible').filter({ hasText: 'Kiểm tra toàn vẹn (Dry-Run)' }).first().click();
  await dPage.waitForSelector('text=Chế độ Dry-Run (0 ghi)', { timeout: 10000 });

  await dPage.locator('button:visible').filter({ hasText: 'Khôi phục bản ghi thiếu' }).first().click();
  await dPage.waitForSelector('text=Đã khôi phục 270 bản ghi', { timeout: 30000 });

  // Verify 270/270 docs Base64 content & SHA-256 match 100% vs pre-prune!
  const postRestoreSnap = await fsMod.getDocs(fsMod.collection(db, 'guest_documents'));
  let full270Matched = 0;
  for (const d of postRestoreSnap.docs) {
    if (!exportedDocIds.includes(d.id)) continue;
    const data = d.data();
    const curSig = `${data.frontImageBase64 || ''}|${data.backImageBase64 || ''}|${data.entryStampImageBase64 || ''}`;
    if (
      data.isPruned === false &&
      typeof data.frontImageBase64 === 'string' &&
      data.frontImageBase64.startsWith('data:image/jpeg;base64,') &&
      curSig === prePruneMap.get(d.id)
    ) {
      full270Matched += 1;
    }
  }

  // 8. Test Zero-Duplicate Idempotency (run Restore a 2nd time on all 6 parts -> count unchanged = 302)
  await dPage.locator('button:visible').filter({ hasText: 'Khôi phục bản ghi thiếu' }).first().click();
  await dPage.waitForSelector('text=Đã khôi phục 0 bản ghi', { timeout: 25000 });
  const afterSecondRestoreCount = (await fsMod.getDocs(fsMod.collection(db, 'guest_documents'))).size;

  // 9. Test Anti-Overwrite (skippedNewerCount): update load_gd_0001 with future updatedAt > backup exportedAt
  await fsMod.updateDoc(fsMod.doc(db, 'guest_documents', 'load_gd_0001'), {
    guestName: 'NEWER_RECORD_PROTECTED',
    updatedAt: '2099-01-01T00:00:00.000Z',
  });
  await restoreInput.setInputFiles(mediaFiles[0]);
  await dPage.waitForTimeout(300);
  await dPage.locator('button:visible').filter({ hasText: 'Khôi phục bản ghi thiếu' }).first().click();
  await dPage.waitForSelector('text=1 mới hơn', { timeout: 20000 });
  const protectedDoc = (await fsMod.getDoc(fsMod.doc(db, 'guest_documents', 'load_gd_0001'))).data();
  const newerRecordProtected = protectedDoc.guestName === 'NEWER_RECORD_PROTECTED';

  // 10. Verify Audit Logs contain BACKUP_EXPORT, SAFE_PRUNE_MEDIA, and BACKUP_RESTORE with required fields
  const auditSnap = await fsMod.getDocs(fsMod.collection(db, 'audit_logs'));
  const categoriesSeen = new Set();
  let allAuditFieldsValid = true;
  let sampleAuditId = null;
  auditSnap.forEach((d) => {
    if (!sampleAuditId) sampleAuditId = d.id;
    const ns = d.data()?.newState;
    if (ns?.eventCategory) {
      categoriesSeen.add(ns.eventCategory);
      if (!ns.actorUid || !ns.actorName || !ns.timestamp || !ns.batchId || ns.count === undefined || !ns.status) {
        allAuditFieldsValid = false;
      }
    }
  });
  const auditTrailComplete =
    categoriesSeen.has('BACKUP_EXPORT') &&
    categoriesSeen.has('SAFE_PRUNE_MEDIA') &&
    categoriesSeen.has('BACKUP_RESTORE') &&
    allAuditFieldsValid;

  await dCtx.close();

  // 11. RBAC UI Check as regular staff (role: 'staff')
  const sCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const sPage = await sCtx.newPage();
  await sPage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await sPage.waitForSelector('input[type="password"]', { timeout: 20000 });
  await sPage.locator('input[type="text"], input[placeholder*="Tên đăng nhập"]').first().fill('staff_qa_m4');
  await sPage.locator('input[type="password"]').first().fill('StaffQa#2026');
  await sPage.locator('button[type="submit"]').first().click();
  await sPage.waitForSelector('header h1', { timeout: 20000 });
  await sPage.locator('aside button:visible').filter({ hasText: 'Cài đặt & Sao lưu' }).first().click();
  await sPage.waitForTimeout(500);
  await sPage.locator('button:visible').filter({ hasText: 'Dọn ảnh cũ & Sao lưu' }).first().click();
  await sPage.waitForTimeout(500);
  const staffRestrictedNoticeVisible = (await sPage.locator('text=Tính năng này chỉ dành riêng cho tài khoản SuperAdmin gốc').count()) >= 1;
  const staffPruneButtonsCount =
    (await sPage.locator('button:visible').filter({ hasText: 'Quét thống kê & Xem trước' }).count()) +
    (await sPage.locator('button:visible').filter({ hasText: 'Xác nhận dọn ảnh' }).count()) +
    (await sPage.locator('button:visible').filter({ hasText: 'Khôi phục bản ghi thiếu' }).count());
  await sCtx.close();

  // 12. Direct Firestore Security Rules test as regular staff (PERMISSION_DENIED)
  let staffPruneDenied = false;
  let staffAuditTamperDenied = false;
  try {
    await fsMod.updateDoc(
      fsMod.doc(fsMod.getFirestore(staffApp), 'guest_documents', 'load_gd_0002'),
      { isPruned: true, frontImageBase64: null }
    );
  } catch (e) {
    if (String(e?.code || e?.message).includes('permission-denied')) staffPruneDenied = true;
  }
  try {
    await fsMod.updateDoc(
      fsMod.doc(fsMod.getFirestore(staffApp), 'audit_logs', sampleAuditId),
      { reason: 'tampered' }
    );
  } catch (e) {
    if (String(e?.code || e?.message).includes('permission-denied')) staffAuditTamperDenied = true;
  }

  // 13. Mobile 390x844 check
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
    notAvailableCount,
    coreShaValid,
    coreHasAnyBase64,
    mediaPartsCount: mediaFiles.length,
    allMediaPartsValid,
    pruneDisabledBeforeGate,
    tamperedRejected,
    pruneUnlockedAfterVerify,
    prunedMetadataPreserved,
    full270Matched,
    totalGdBefore,
    afterSecondRestoreCount,
    newerRecordProtected,
    auditCategories: Array.from(categoriesSeen),
    auditTrailComplete,
    staffRestrictedNoticeVisible,
    staffPruneButtonsCount,
    staffPruneDenied,
    staffAuditTamperDenied,
    mobileOverflowPx,
    consoleErrorsCount: consoleErrors.length,
    pageErrorsCount: pageErrors.length,
  };
  console.log('QA_M4_FINAL_RESULTS:', JSON.stringify(results, null, 2));

  const failures = [];
  if (notAvailableCount < 2) failures.push(`Expected >=2 NOT AVAILABLE labels on Governance card, got ${notAvailableCount}`);
  if (!coreShaValid || coreHasAnyBase64) failures.push('CoreDataBackup check failed');
  if (!allMediaPartsValid) failures.push('6-part MediaArchive check failed');
  if (!pruneDisabledBeforeGate || !tamperedRejected || !pruneUnlockedAfterVerify) failures.push('Pre-Prune Verification Gate failed');
  if (!prunedMetadataPreserved) failures.push('Safe Pruning metadata preservation failed');
  if (full270Matched !== 270) failures.push(`Expected 270/270 Base64 & SHA-256 matches after full restore, got ${full270Matched}`);
  if (afterSecondRestoreCount !== totalGdBefore) failures.push(`Duplicate docs created after 2nd restore: ${afterSecondRestoreCount} != ${totalGdBefore}`);
  if (!newerRecordProtected) failures.push('Anti-overwrite skippedNewerCount check failed');
  if (!auditTrailComplete) failures.push('Audit log completeness check failed');
  if (!staffRestrictedNoticeVisible || staffPruneButtonsCount !== 0) failures.push('Staff UI RBAC failed');
  if (!staffPruneDenied || !staffAuditTamperDenied) failures.push(`Firestore Security Rules failed: pruneDenied=${staffPruneDenied}, auditDenied=${staffAuditTamperDenied}`);
  if (mobileOverflowPx > 0) failures.push(`Mobile overflow: ${mobileOverflowPx}px`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push('Console or page errors detected');

  if (failures.length > 0) {
    throw new Error('QA_M4_FINAL_FAILURES:\n- ' + failures.join('\n- '));
  }
  console.log('ALL_M4_FINAL_TESTS_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
