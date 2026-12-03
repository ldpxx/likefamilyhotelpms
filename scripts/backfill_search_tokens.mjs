#!/usr/bin/env node
/**
 * M2.4 Backfill `searchTokens` for `bookings` & `guests`
 *
 * SAFETY GUARD:
 * - Default mode is `--dry-run` (reads only, writes 0 documents).
 * - `--target=emulator --confirm=true` writes ONLY to Firebase Local Emulator (`127.0.0.1:8080`).
 * - Production writes are HARD-BLOCKED unless BOTH `--target=production` AND
 *   `--confirm-backfill=2026-12-03` are explicitly passed. (NEVER run on Production during M2!)
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = new Set(process.argv.slice(2));
const getArg = (prefix) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
};

const target = getArg('--target=') || 'emulator';
const confirmEmu = args.has('--confirm=true');
const confirmProd = getArg('--confirm-backfill=') === '2026-12-03';
const dryRun = args.has('--dry-run') || (target === 'emulator' && !confirmEmu) || (target === 'production' && !confirmProd);

if (target === 'production' && !dryRun && !confirmProd) {
  console.error('BLOCKED: Production backfill requires --confirm-backfill=2026-12-03. Aborting.');
  process.exit(1);
}

if (target === 'production' && !dryRun) {
  console.error('BLOCKED IN M2: Production backfill is forbidden by M2 Emulator-Only Release Gate.');
  process.exit(1);
}

function normalizeVietnamese(input) {
  if (!input) return '';
  return String(input)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizePhone(phone) {
  if (!phone) return '';
  let digits = String(phone).replace(/[^\d]/g, '');
  if (digits.startsWith('84') && digits.length >= 10) {
    digits = '0' + digits.slice(2);
  }
  return digits;
}

function addWordTokens(set, raw, includeFull = true) {
  const norm = normalizeVietnamese(raw || '');
  if (!norm) return;
  if (includeFull && norm.length >= 2) {
    set.add(norm);
  }
  const parts = norm.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  for (const p of parts) set.add(p);
}

function addPhoneTokens(set, rawPhone) {
  const digits = normalizePhone(rawPhone || '');
  if (!digits) return;
  set.add(digits);
  if (digits.length >= 4) set.add(digits.slice(-4));
}

function buildBookingTokensFromDoc(b) {
  const tokens = new Set();
  const code = (b.bookingCode || '').trim().toLowerCase();
  if (code) {
    tokens.add(code);
    const m = code.match(/(\d{3,})$/);
    if (m) tokens.add(m[1]);
  }
  const ghCode = (b.gohostBookingCode || '').trim().toLowerCase();
  if (ghCode) tokens.add(ghCode);

  const rn = (b.roomNumber || '').trim().toLowerCase();
  if (rn) {
    tokens.add(rn);
    tokens.add(`p${rn}`);
    tokens.add(`p.${rn}`);
  }

  addWordTokens(tokens, b.primaryGuestName, true);
  addPhoneTokens(tokens, b.primaryGuestPhone);

  const idNum = (b.primaryGuestIdNumber || '').trim().toLowerCase();
  if (idNum.length >= 4) tokens.add(idNum);

  const otaRef = (b.otaBookingRef || '').trim().toLowerCase();
  if (otaRef.length >= 3) tokens.add(otaRef);

  addWordTokens(tokens, b.groupName, false);

  for (const occ of (b.occupants || []).slice(0, 4)) {
    addWordTokens(tokens, occ?.fullName, false);
    addPhoneTokens(tokens, occ?.phone);
    const occId = (occ?.idNumber || '').trim().toLowerCase();
    if (occId.length >= 4) tokens.add(occId);
  }

  return Array.from(tokens).slice(0, 24);
}

function buildGuestTokensFromDoc(g) {
  const tokens = new Set();
  addWordTokens(tokens, g.fullName, true);
  addPhoneTokens(tokens, g.phone);
  const idNum = (g.idNumber || '').trim().toLowerCase();
  if (idNum.length >= 4) tokens.add(idNum);
  return Array.from(tokens).slice(0, 20);
}

function arraysEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

const rootDir = process.cwd();
const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const app = appMod.initializeApp(emuConfig, 'BackfillSearchTokens');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);

await authMod.signInWithEmailAndPassword(auth, 'ducphuong84@gmail.com', 'DemoSa#2026');

async function processCollection(colName, buildFn) {
  const snap = await fsMod.getDocs(fsMod.collection(db, colName));
  let total = 0;
  let needUpdate = 0;
  let updated = 0;
  let sample = null;

  let batch = fsMod.writeBatch(db);
  let batchCount = 0;

  for (const d of snap.docs) {
    total += 1;
    const data = d.data();
    const tokens = buildFn(data);
    if (!sample && tokens.length > 0) {
      sample = { id: d.id, tokens };
    }
    if (!arraysEqual(data.searchTokens, tokens)) {
      needUpdate += 1;
      if (!dryRun) {
        batch.update(d.ref, { searchTokens: tokens });
        batchCount += 1;
        updated += 1;
        if (batchCount >= 400) {
          await batch.commit();
          batch = fsMod.writeBatch(db);
          batchCount = 0;
        }
      }
    }
  }
  if (!dryRun && batchCount > 0) {
    await batch.commit();
  }
  return { colName, total, needUpdate, updated, sample };
}

const bRes = await processCollection('bookings', buildBookingTokensFromDoc);
const gRes = await processCollection('guests', buildGuestTokensFromDoc);

console.log(
  JSON.stringify(
    {
      mode: dryRun ? 'DRY_RUN' : 'WRITE_EMULATOR',
      target,
      bookings: bRes,
      guests: gRes,
    },
    null,
    2
  )
);
process.exit(0);
