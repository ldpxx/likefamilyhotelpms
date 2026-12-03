#!/usr/bin/env node
/**
 * Snapshot Restore Script for Like Family PMS (`backups/prod_snapshot_2026-12-03/`)
 *
 * Two-Layer Safety Lock:
 * - Default target is `emulator` (http://127.0.0.1:8080 & http://127.0.0.1:9099).
 * - Production target is BLOCKED unless BOTH `--target=production` AND `--confirm-restore=2026-12-03` are explicitly passed.
 * - Verifies SHA-256 checksums of `core_data.json` and every `media_archive_part_*.json` against `manifest.json` BEFORE writing.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const args = process.argv.slice(2);
const targetArg = args.find((a) => a.startsWith('--target='))?.split('=')[1] || 'emulator';
const confirmArg = args.find((a) => a.startsWith('--confirm-restore='))?.split('=')[1] || '';
const snapshotDir =
  args.find((a) => a.startsWith('--dir='))?.split('=')[1] ||
  path.resolve(rootDir, 'backups/prod_snapshot_2026-12-03');

if (targetArg === 'production' && confirmArg !== '2026-12-03') {
  throw new Error(
    'SAFETY_BLOCK: Production restore requires BOTH `--target=production` AND `--confirm-restore=2026-12-03`.'
  );
}
if (targetArg !== 'emulator' && targetArg !== 'production') {
  throw new Error(`Invalid target: ${targetArg}`);
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

const manifestPath = path.join(snapshotDir, 'manifest.json');
if (!fs.existsSync(manifestPath)) {
  throw new Error(`Missing manifest.json at ${manifestPath}`);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

// Verify SHA-256 of core_data.json and all media_archive_part_*.json
const corePath = path.join(snapshotDir, manifest.files.coreData.fileName);
const actualCoreHash = sha256File(corePath);
if (actualCoreHash !== manifest.files.coreData.sha256) {
  throw new Error(`SHA-256 mismatch on ${manifest.files.coreData.fileName}`);
}
for (const part of manifest.files.mediaArchives || []) {
  const pPath = path.join(snapshotDir, part.fileName);
  if (sha256File(pPath) !== part.sha256) {
    throw new Error(`SHA-256 mismatch on ${part.fileName}`);
  }
}
console.log('SHA-256 checksum verification PASSED for all backup files.');

const coreData = JSON.parse(fs.readFileSync(corePath, 'utf8'));
const collections = { ...(coreData.collections || {}) };
delete collections.guest_documents_meta;

// Rehydrate guest_documents from media_archive_part_*.json
const guestDocs = {};
for (const part of manifest.files.mediaArchives || []) {
  const pData = JSON.parse(fs.readFileSync(path.join(snapshotDir, part.fileName), 'utf8'));
  Object.assign(guestDocs, pData.documents || {});
}
collections.guest_documents = guestDocs;

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);

let db;
if (targetArg === 'emulator') {
  const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
  const appSa = appMod.initializeApp(emuConfig, 'RestoreSa');
  const appOwn = appMod.initializeApp(emuConfig, 'RestoreOwn');
  const authSa = authMod.getAuth(appSa);
  const authOwn = authMod.getAuth(appOwn);
  authMod.connectAuthEmulator(authSa, 'http://127.0.0.1:9099', { disableWarnings: true });
  authMod.connectAuthEmulator(authOwn, 'http://127.0.0.1:9099', { disableWarnings: true });
  db = fsMod.getFirestore(appSa);
  fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);

  // Create emulator auth accounts matching system_meta/bootstrap + owner_emu for QA
  const bootstrap = collections.system_meta?.bootstrap;
  const saEmail = bootstrap?.superAdminEmail || 'ducphuong84@gmail.com';
  const saCred = await authMod.createUserWithEmailAndPassword(authSa, saEmail, 'DemoSa#2026').catch(async () => {
    return authMod.signInWithEmailAndPassword(authSa, saEmail, 'DemoSa#2026');
  });
  if (bootstrap) {
    bootstrap.superAdminUid = saCred.user.uid;
    bootstrap.ownerUid = saCred.user.uid;
  }
  const ownCred = await authMod.createUserWithEmailAndPassword(authOwn, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026').catch(async () => {
    return authMod.signInWithEmailAndPassword(authOwn, 'owner_emu@likefamilyhotel.com', 'OwnerEmu#2026');
  });
  collections.staff_users = collections.staff_users || {};
  collections.staff_users[saCred.user.uid] = {
    uid: saCred.user.uid,
    username: 'ducphuong84',
    email: saEmail,
    fullName: 'SuperAdmin Gốc',
    phone: '',
    role: 'superadmin',
    authSource: 'firebase_superadmin',
    isActive: true,
    permissions: {
      canViewProfit: true, canEditPrice: true, canUndoAction: true, canManageStaff: true,
      canCleanupPhotos: true, canFullBackup: true, canEditFormTemplates: true, canManageConfig: true,
    },
    createdAt: new Date().toISOString(),
  };
  collections.staff_users[ownCred.user.uid] = {
    uid: ownCred.user.uid,
    username: 'owner_emu',
    email: 'owner_emu@likefamilyhotel.com',
    fullName: 'Chủ Khách Sạn (Emulator)',
    phone: '0900000001',
    role: 'owner',
    authSource: 'firebase_staff',
    isActive: true,
    mustChangePassword: false,
    permissions: {
      canViewProfit: true, canEditPrice: true, canUndoAction: true, canManageStaff: true,
      canCleanupPhotos: true, canFullBackup: true, canEditFormTemplates: true, canManageConfig: true,
    },
    createdAt: new Date().toISOString(),
  };
} else {
  const envText = fs.readFileSync(path.resolve(rootDir, '.env'), 'utf8');
  const env = {};
  for (const line of envText.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  const appProd = appMod.initializeApp(
    {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    },
    'RestoreProd'
  );
  const authProd = authMod.getAuth(appProd);
  db = fsMod.getFirestore(appProd);
  const email = process.env.RESTORE_AUTH_EMAIL;
  const pwd = process.env.RESTORE_AUTH_PWD;
  if (!email || !pwd) {
    throw new Error('Production restore requires RESTORE_AUTH_EMAIL and RESTORE_AUTH_PWD env vars.');
  }
  await authMod.signInWithEmailAndPassword(authProd, email, pwd);
}

// Write system_meta, hotel_config (with accountingLockDate temporarily null so historical transactions pass Rules), staff_users first
const savedHotelMain = collections.hotel_config?.main ? { ...collections.hotel_config.main } : null;
if (collections.hotel_config?.main) {
  collections.hotel_config.main = { ...collections.hotel_config.main, accountingLockDate: null };
}

const orderedCols = [
  'system_meta',
  'hotel_config',
  'staff_users',
  ...Object.keys(collections).filter((c) => !['system_meta', 'hotel_config', 'staff_users'].includes(c)),
];

let totalRestored = 0;
for (const col of orderedCols) {
  const docsMap = collections[col];
  if (!docsMap) continue;
  const entries = Object.entries(docsMap);
  for (let i = 0; i < entries.length; i += 350) {
    const chunk = entries.slice(i, i + 350);
    const batch = fsMod.writeBatch(db);
    for (const [docId, data] of chunk) {
      batch.set(fsMod.doc(db, col, docId), data);
    }
    await batch.commit();
    totalRestored += chunk.length;
  }
}

// Re-apply original accountingLockDate on hotel_config/main
if (savedHotelMain) {
  await fsMod.setDoc(fsMod.doc(db, 'hotel_config', 'main'), savedHotelMain);
}

console.log(`RESTORE_COMPLETE (${targetArg}): restored ${totalRestored} documents.`);
if (args.includes('--no-exit')) {
  // allow caller to import or chain
} else {
  process.exit(0);
}
