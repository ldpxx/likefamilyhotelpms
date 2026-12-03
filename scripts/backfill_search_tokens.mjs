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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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

if (target === 'production') {
  const PROJECT_ID = 'likefamilypms';
  const cfgPath = path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json');
  let cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  if (!cfg.tokens?.access_token || Date.now() > (cfg.tokens?.expires_at || 0) - 60_000) {
    execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--yes', 'firebase-tools', 'projects:list', '--json'], {
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
    cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
  const token = cfg.tokens.access_token;

  function decVal(v) {
    if (!v || typeof v !== 'object') return v;
    if ('nullValue' in v) return null;
    if ('booleanValue' in v) return Boolean(v.booleanValue);
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('timestampValue' in v) return String(v.timestampValue);
    if ('stringValue' in v) return String(v.stringValue);
    if ('arrayValue' in v) return (v.arrayValue?.values || []).map(decVal);
    if ('mapValue' in v) {
      const o = {};
      for (const [k, fv] of Object.entries(v.mapValue?.fields || {})) o[k] = decVal(fv);
      return o;
    }
    return v;
  }

  async function fetchColRest(colName) {
    const base = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${colName}`;
    const docs = [];
    let pageToken = '';
    while (true) {
      const url = pageToken ? `${base}?pageSize=300&pageToken=${encodeURIComponent(pageToken)}` : `${base}?pageSize=300`;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`REST GET ${colName} failed: ${res.status} ${await res.text()}`);
      const json = await res.json();
      for (const d of json.documents || []) {
        const id = d.name.split('/').pop();
        const data = {};
        for (const [k, v] of Object.entries(d.fields || {})) data[k] = decVal(v);
        docs.push({ id, data });
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }
    return docs;
  }

  async function commitSearchTokensRest(colName, updates) {
    const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit`;
    for (let i = 0; i < updates.length; i += 400) {
      const chunk = updates.slice(i, i + 400);
      const writes = chunk.map(({ id, tokens }) => ({
        update: {
          name: `projects/${PROJECT_ID}/databases/(default)/documents/${colName}/${id}`,
          fields: {
            searchTokens: { arrayValue: { values: tokens.map((t) => ({ stringValue: t })) } },
          },
        },
        updateMask: { fieldPaths: ['searchTokens'] },
      }));
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ writes }),
      });
      if (!res.ok) throw new Error(`REST commit ${colName} failed: ${res.status} ${await res.text()}`);
    }
  }

  async function processProdCol(colName, buildFn) {
    const docs = await fetchColRest(colName);
    const updates = [];
    let sample = null;
    for (const { id, data } of docs) {
      const tokens = buildFn(data);
      if (!sample && tokens.length > 0) sample = { id, tokens };
      if (!arraysEqual(data.searchTokens, tokens)) updates.push({ id, tokens });
    }
    if (!dryRun && updates.length > 0) await commitSearchTokensRest(colName, updates);
    return { colName, total: docs.length, needUpdate: updates.length, updated: dryRun ? 0 : updates.length, sample };
  }

  const bRes = await processProdCol('bookings', buildBookingTokensFromDoc);
  const gRes = await processProdCol('guests', buildGuestTokensFromDoc);
  console.log(JSON.stringify({ mode: dryRun ? 'DRY_RUN_PROD' : 'WRITE_PRODUCTION', target, bookings: bRes, guests: gRes }, null, 2));
  process.exit(0);
}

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
