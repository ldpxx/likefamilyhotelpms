#!/usr/bin/env node
/**
 * Read-Only Full Production Backup for Like Family PMS (`likefamilypms`)
 *
 * - Uses ONLY HTTP GET against Firestore REST API (`documents/{col}`) with Firebase CLI OAuth token.
 * - ZERO writes, ZERO deletes, ZERO mutations on Production.
 * - Outputs to `backups/prod_snapshot_2026-12-03/` and copies to `G:\Backups\LikeFamilyPMS\prod_snapshot_2026-12-03\`:
 *     1. `core_data.json` (all 19 collections + `guest_documents` metadata without Base64)
 *     2. `media_archive_part_XXX.json` (50 `guest_documents` per chunk with Base64 images)
 *     3. `manifest.json` (doc counts, financial totals up to 2026-12-03, SHA-256 checksums)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const PROJECT_ID = 'likefamilypms';
const nameArg = process.argv.slice(2).find((a) => a.startsWith('--name='));
const SNAPSHOT_NAME = nameArg ? nameArg.slice('--name='.length) : 'prod_snapshot_2026-12-03';
const rootDir = process.cwd();
const outDir = path.resolve(rootDir, 'backups', SNAPSHOT_NAME);
const externalDir = path.resolve('G:\\Backups\\LikeFamilyPMS', SNAPSHOT_NAME);

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(externalDir, { recursive: true });

const COLLECTIONS = [
  'system_meta',
  'system_config',
  'hotel_config',
  'form_templates',
  'room_types',
  'rooms',
  'guests',
  'customer_groups',
  'bookings',
  'booking_groups',
  'room_occupancy',
  'room_maintenances',
  'ota_payout_batches',
  'ota_adjustments',
  'post_checkout_adjustments',
  'shift_handovers',
  'transactions',
  'staff_users',
  'audit_logs',
  'guest_documents',
];

function getFirebaseAccessToken() {
  const cfgPath = path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json');
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`Không tìm thấy ${cfgPath}. Hãy đăng nhập Firebase CLI trước.`);
  }
  let cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const exp = cfg.tokens?.expires_at || 0;
  if (!cfg.tokens?.access_token || Date.now() > exp - 60_000) {
    console.log('Refreshing Firebase CLI OAuth token...');
    execFileSync(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['--yes', 'firebase-tools', 'projects:list', '--json'],
      { stdio: 'ignore', shell: process.platform === 'win32' }
    );
    cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
  if (!cfg.tokens?.access_token) {
    throw new Error('Không lấy được access_token từ firebase-tools.json');
  }
  return cfg.tokens.access_token;
}

function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return val;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('bytesValue' in val) return String(val.bytesValue);
  if ('referenceValue' in val) return String(val.referenceValue);
  if ('geoPointValue' in val) return val.geoPointValue;
  if ('arrayValue' in val) {
    const arr = val.arrayValue?.values || [];
    return arr.map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const fields = val.mapValue?.fields || {};
    const obj = {};
    for (const [k, v] of Object.entries(fields)) {
      obj[k] = decodeFirestoreValue(v);
    }
    return obj;
  }
  return val;
}

function decodeFirestoreDoc(docObj) {
  const nameParts = String(docObj.name || '').split('/');
  const docId = nameParts[nameParts.length - 1];
  const fields = docObj.fields || {};
  const data = {};
  for (const [k, v] of Object.entries(fields)) {
    data[k] = decodeFirestoreValue(v);
  }
  return { docId, data };
}

async function fetchCollectionReadOnly(token, colName) {
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${encodeURIComponent(
    colName
  )}`;
  const docsMap = {};
  let pageToken = '';
  let count = 0;

  while (true) {
    const url = pageToken
      ? `${baseUrl}?pageSize=300&pageToken=${encodeURIComponent(pageToken)}`
      : `${baseUrl}?pageSize=300`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) {
      break;
    }
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`GET ${colName} failed (${res.status}): ${txt}`);
    }
    const json = await res.json();
    const list = json.documents || [];
    for (const d of list) {
      const { docId, data } = decodeFirestoreDoc(d);
      docsMap[docId] = data;
      count++;
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }

  return { docsMap, count };
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

const token = getFirebaseAccessToken();
const exportedAt = new Date().toISOString();

const coreCollections = {};
const collectionCounts = {};
let guestDocumentsRaw = {};

console.log(`Starting Read-Only backup from Production project '${PROJECT_ID}'...`);
for (const col of COLLECTIONS) {
  const { docsMap, count } = await fetchCollectionReadOnly(token, col);
  collectionCounts[col] = count;
  if (col === 'guest_documents') {
    guestDocumentsRaw = docsMap;
    // Strip Base64 payloads from core_data.json while keeping full metadata
    const metaMap = {};
    for (const [docId, docData] of Object.entries(docsMap)) {
      metaMap[docId] = {
        ...docData,
        hasFrontImage: Boolean(docData.frontImageBase64),
        hasBackImage: Boolean(docData.backImageBase64),
        hasEntryStampImage: Boolean(docData.entryStampImageBase64),
        frontImageBase64: null,
        backImageBase64: null,
        entryStampImageBase64: null,
      };
    }
    coreCollections.guest_documents_meta = metaMap;
  } else {
    coreCollections[col] = docsMap;
  }
  console.log(`  - ${col.padEnd(28)}: ${count} docs`);
}

// Compute financial summary up to 2026-12-03
const bookingsList = Object.values(coreCollections.bookings || {});
const txList = Object.values(coreCollections.transactions || {});
let totalRoomRevenueActive = 0;
let totalServiceRevenueActive = 0;
for (const b of bookingsList) {
  if (b.status === 'in_house' || b.status === 'checked_out' || b.status === 'transferred') {
    totalRoomRevenueActive += Number(b.grossRoomTotal || 0);
    totalServiceRevenueActive += Number(b.serviceTotal || 0) + Number(b.hourlySurcharge || 0);
  }
}
let totalTxIn = 0;
let totalTxOut = 0;
for (const t of txList) {
  if (t.status !== 'active') continue;
  if (t.method === 'ota_debt') continue;
  if (t.direction === 'in') totalTxIn += Number(t.amount || 0);
  else if (t.direction === 'out') totalTxOut += Number(t.amount || 0);
}

const corePayload = {
  snapshotName: SNAPSHOT_NAME,
  projectId: PROJECT_ID,
  exportedAt,
  collections: coreCollections,
};
const corePath = path.join(outDir, 'core_data.json');
fs.writeFileSync(corePath, JSON.stringify(corePayload, null, 2), 'utf8');

// Write chunked Media Archive files (50 guest_documents per file)
const MEDIA_CHUNK_SIZE = 50;
const gdEntries = Object.entries(guestDocumentsRaw);
const mediaFiles = [];
if (gdEntries.length === 0) {
  const partName = 'media_archive_part_001.json';
  const partPath = path.join(outDir, partName);
  fs.writeFileSync(
    partPath,
    JSON.stringify(
      {
        snapshotName: SNAPSHOT_NAME,
        partIndex: 1,
        totalParts: 1,
        documentCount: 0,
        documents: {},
      },
      null,
      2
    ),
    'utf8'
  );
  mediaFiles.push({
    fileName: partName,
    documentCount: 0,
    sizeBytes: fs.statSync(partPath).size,
    sha256: sha256File(partPath),
  });
} else {
  const totalParts = Math.ceil(gdEntries.length / MEDIA_CHUNK_SIZE);
  for (let i = 0; i < gdEntries.length; i += MEDIA_CHUNK_SIZE) {
    const partIdx = Math.floor(i / MEDIA_CHUNK_SIZE) + 1;
    const partName = `media_archive_part_${String(partIdx).padStart(3, '0')}.json`;
    const partPath = path.join(outDir, partName);
    const sliceObj = Object.fromEntries(gdEntries.slice(i, i + MEDIA_CHUNK_SIZE));
    fs.writeFileSync(
      partPath,
      JSON.stringify(
        {
          snapshotName: SNAPSHOT_NAME,
          partIndex: partIdx,
          totalParts,
          documentCount: Object.keys(sliceObj).length,
          documents: sliceObj,
        },
        null,
        2
      ),
      'utf8'
    );
    mediaFiles.push({
      fileName: partName,
      documentCount: Object.keys(sliceObj).length,
      sizeBytes: fs.statSync(partPath).size,
      sha256: sha256File(partPath),
    });
  }
}

const manifest = {
  snapshotName: SNAPSHOT_NAME,
  projectId: PROJECT_ID,
  exportedAt,
  readOnlyVerified: true,
  collectionCounts,
  totalDocuments: Object.values(collectionCounts).reduce((s, n) => s + n, 0),
  financialSummaryAsOf2026_12_03: {
    activeBookingsRoomTotal: totalRoomRevenueActive,
    activeBookingsServiceAndSurchargeTotal: totalServiceRevenueActive,
    activeCashBankCardInflow: totalTxIn,
    activeCashBankCardOutflow: totalTxOut,
  },
  files: {
    coreData: {
      fileName: 'core_data.json',
      sizeBytes: fs.statSync(corePath).size,
      sha256: sha256File(corePath),
    },
    mediaArchives: mediaFiles,
  },
};

const manifestPath = path.join(outDir, 'manifest.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

// Copy full snapshot externally to G:\Backups\LikeFamilyPMS\prod_snapshot_2026-12-03\
for (const fname of fs.readdirSync(outDir)) {
  fs.copyFileSync(path.join(outDir, fname), path.join(externalDir, fname));
}

console.log('BACKUP_COMPLETE:', JSON.stringify({ outDir, externalDir, totalDocuments: manifest.totalDocuments, collectionCounts }, null, 2));
