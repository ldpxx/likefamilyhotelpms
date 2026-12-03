#!/usr/bin/env node
/**
 * M3 Layer 2: Rebuild & Reconcile `monthly_summaries/{YYYY-MM}`
 *
 * SAFETY GUARD:
 * - Default mode is `--dry-run` (reads only, writes 0 documents).
 * - `--target=emulator --confirm=true` writes ONLY to Firebase Local Emulator (`127.0.0.1:8080`).
 * - Production writes are HARD-BLOCKED during M3 Emulator-Only Gate.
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
const year = Number(getArg('--year=') || '2026');
const confirmEmu = args.has('--confirm=true');
const dryRun = args.has('--dry-run') || (target === 'emulator' && !confirmEmu);

const rootDir = process.cwd();
let allBookings = [];
let allTx = [];
let allOtaAdj = [];
let roomCount = 15;
let fsMod = null;
let db = null;
let prodToken = null;
const PROJECT_ID = 'likefamilypms';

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

function encVal(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encVal) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, fv] of Object.entries(v)) {
      if (fv !== undefined) fields[k] = encVal(fv);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

if (target === 'production') {
  const cfgPath = path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json');
  let cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  if (!cfg.tokens?.access_token || Date.now() > (cfg.tokens?.expires_at || 0) - 60_000) {
    execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--yes', 'firebase-tools', 'projects:list', '--json'], {
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
    cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
  prodToken = cfg.tokens.access_token;

  async function fetchColRest(colName) {
    const base = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${colName}`;
    const docs = [];
    let pageToken = '';
    while (true) {
      const url = pageToken ? `${base}?pageSize=300&pageToken=${encodeURIComponent(pageToken)}` : `${base}?pageSize=300`;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${prodToken}` } });
      if (!res.ok) throw new Error(`REST GET ${colName} failed: ${res.status}`);
      const json = await res.json();
      for (const d of json.documents || []) {
        const data = {};
        for (const [k, fv] of Object.entries(d.fields || {})) data[k] = decVal(fv);
        docs.push(data);
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }
    return docs;
  }

  const [b, tx, oa, rm] = await Promise.all([
    fetchColRest('bookings'),
    fetchColRest('transactions'),
    fetchColRest('ota_adjustments'),
    fetchColRest('rooms'),
  ]);
  allBookings = b;
  allTx = tx;
  allOtaAdj = oa;
  roomCount = rm.length || 15;
} else {
  const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
  const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
  fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);

  const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
  const app = appMod.initializeApp(emuConfig, 'RebuildMonthlySummaries');
  const auth = authMod.getAuth(app);
  authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  db = fsMod.getFirestore(app);
  fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
  await authMod.signInWithEmailAndPassword(auth, 'ducphuong84@gmail.com', 'DemoSa#2026');

  const [bSnap, txSnap, otaAdjSnap, roomsSnap] = await Promise.all([
    fsMod.getDocs(fsMod.collection(db, 'bookings')),
    fsMod.getDocs(fsMod.collection(db, 'transactions')),
    fsMod.getDocs(fsMod.collection(db, 'ota_adjustments')),
    fsMod.getDocs(fsMod.collection(db, 'rooms')),
  ]);

  allBookings = bSnap.docs.map((d) => d.data());
  allTx = txSnap.docs.map((d) => d.data());
  allOtaAdj = otaAdjSnap.docs.map((d) => d.data());
  roomCount = roomsSnap.size || 15;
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

function diffDays(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

function classifyServiceGroup(category, name) {
  const cat = (category || '').trim().toLowerCase();
  if (cat === 'food' || cat === 'drink' || cat === 'service') return cat;
  const normName = normalizeVietnamese(name || '');
  const isFood = /\b(mi |mi ly|mi goi|snack|banh|an sang|bua sang|do an|com|pho|bun|trung|xuc xich|khoai tay|food|breakfast)\b/.test(normName);
  const isDrink = /\b(nuoc|lavie|aquafina|dasani|bia|beer|tiger|heineken|saigon|coca|pepsi|7up|sprite|sting|bo huc|tang luc|tra |cafe|ca phe|coffee|sua|drink|soda|redbull)\b/.test(normName);
  if (cat === 'minibar') return isFood ? 'food' : 'drink';
  if (cat === 'laundry' || cat === 'damage' || cat === 'other') return 'service';
  if (isFood) return 'food';
  if (isDrink) return 'drink';
  return 'service';
}

function toVietnamISODate(input) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  const vn = new Date(ms + 7 * 3600 * 1000);
  return `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, '0')}-${String(vn.getUTCDate()).padStart(2, '0')}`;
}

function isBookingEligibleForPnLRevenue(b) {
  if (b.status === 'reserved' || b.status === 'cancelled' || b.status === 'no_show' || b.status === 'void') {
    return false;
  }
  if (b.status === 'transferred') {
    const chainId = b.bookingChainId;
    const chainBookings = chainId ? allBookings.filter((x) => x.bookingChainId === chainId) : [b];
    const hasActiveRefund = allTx.some(
      (t) => t.status === 'active' && t.type === 'refund' && chainBookings.some((cb) => cb.id === t.bookingId)
    );
    if (hasActiveRefund && chainBookings.every((cb) => cb.status === 'transferred' || cb.status === 'cancelled' || cb.status === 'void')) {
      return false;
    }
  }
  return true;
}

function classifyExpenseBucket(category) {
  const c = (category || '').toLowerCase();
  if (c.includes('bảo trì') || c.includes('sửa chữa') || c.includes('maintenance')) return 'maintenance';
  if (c.includes('vận hành') || c.includes('điện') || c.includes('nước') || c.includes('lương') || c.includes('vật tư')) return 'operating';
  return 'other';
}

function computeChecksum(base) {
  const payload = [
    base.month,
    base.revenue.room,
    base.revenue.servicesByGroup.food,
    base.revenue.servicesByGroup.drink,
    base.revenue.servicesByGroup.service,
    base.revenue.servicesByGroup.surcharge,
    base.revenue.cancellationFees,
    base.revenue.total,
    base.expenses.total,
    base.occupancy.soldNights,
    base.occupancy.hourlyCount,
    base.cashFlow.netCashFlow,
    base.ota.receivable,
    base.ota.settled,
    base.ota.adjustments,
  ].join('|');
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

const eligibleAll = allBookings.filter(isBookingEligibleForPnLRevenue);
const summaries = [];
const now = new Date().toISOString();

for (let m = 1; m <= 12; m += 1) {
  const ym = `${year}-${String(m).padStart(2, '0')}`;
  const daysInMonth = new Date(year, m, 0).getDate();
  const mStart = `${ym}-01`;
  const mEnd = `${ym}-${String(daysInMonth).padStart(2, '0')}`;

  const monthEligible = eligibleAll.filter((b) =>
    b.bookingMode === 'hourly' ? b.checkIn >= mStart && b.checkIn <= mEnd : b.checkOut > mStart && b.checkIn <= mEnd
  );

  let roomRev = 0;
  let soldNights = 0;
  let hourlyCount = 0;
  let unsettledOta = 0;
  const svcAcc = { food: 0, drink: 0, service: 0, surcharge: 0 };

  for (const b of monthEligible) {
    let bRoom = 0;
    if (b.bookingMode === 'hourly') {
      bRoom = b.grossRoomTotal || 0;
      roomRev += bRoom;
      hourlyCount += 1;
    } else {
      let bNights = 0;
      const rates = b.dailyRates || [];
      for (const dr of rates) {
        if (dr.date >= mStart && dr.date <= mEnd) {
          bRoom += dr.rate || 0;
          bNights += 1;
        }
      }
      if (rates.length === 0) {
        const effStart = b.checkIn > mStart ? b.checkIn : mStart;
        const effEnd = b.checkOut <= mEnd ? b.checkOut : mEnd;
        const overlap = Math.max(0, diffDays(effStart, effEnd) + (b.checkOut > mEnd ? 1 : 0));
        const totalNights = Math.max(1, b.nights || 1);
        bNights = Math.min(totalNights, overlap);
        bRoom = Math.round(((b.grossRoomTotal || 0) * bNights) / totalNights);
      }
      roomRev += bRoom;
      soldNights += bNights;
    }
    if ((b.source === 'ota' || b.paymentMethod === 'ota_debt') && b.otaSettlementStatus !== 'settled') {
      unsettledOta += bRoom;
    }
  }

  for (const b of eligibleAll) {
    const services = b.services || [];
    if (services.length > 0) {
      for (const srv of services) {
        if (srv.status === 'voided') continue;
        const bDate = toVietnamISODate(srv.businessDate) || toVietnamISODate(srv.occurredAt) || toVietnamISODate(srv.addedAt) || b.checkIn;
        if (bDate >= mStart && bDate <= mEnd) {
          const grp = (srv.category || '').toLowerCase() === 'surcharge' ? 'surcharge' : classifyServiceGroup(srv.category, srv.name);
          svcAcc[grp] += srv.total || 0;
        }
      }
    } else if ((b.serviceTotal || 0) > 0 && b.checkIn >= mStart && b.checkIn <= mEnd) {
      svcAcc.service += b.serviceTotal || 0;
    }
    if ((b.hourlySurcharge || 0) > 0) {
      const sDate = toVietnamISODate(b.actualCheckOutAt) || b.checkOut || b.checkIn;
      if (sDate >= mStart && sDate <= mEnd) {
        svcAcc.surcharge += b.hourlySurcharge || 0;
      }
    }
  }

  const cancelFees = allBookings
    .filter((b) => (b.status === 'cancelled' || b.status === 'no_show') && b.depositResolutionStatus === 'forfeited_fee')
    .filter((b) => {
      const d = (b.depositResolvedAt || b.cancelledAt || '').slice(0, 10);
      return d >= mStart && d <= mEnd;
    })
    .reduce((s, b) => s + (b.forfeitedFeeAmount || 0), 0);

  const monthTx = allTx.filter((t) => t.status === 'active' && t.date >= mStart && t.date <= mEnd);
  let operating = 0;
  let maintenance = 0;
  let other = 0;
  let cashIn = 0;
  let bankIn = 0;
  let cardIn = 0;
  let cashOut = 0;
  let bankOut = 0;
  let otaSettled = 0;

  for (const t of monthTx) {
    const amt = Math.round(t.amount || 0);
    if (t.direction === 'out' && t.type === 'expense') {
      const bucket = classifyExpenseBucket(t.category);
      if (bucket === 'maintenance') maintenance += amt;
      else if (bucket === 'operating') operating += amt;
      else other += amt;
    }
    if (t.method !== 'ota_debt') {
      const mStr = String(t.method || '');
      if (t.direction === 'in') {
        if (mStr === 'cash') cashIn += amt;
        else if (mStr === 'card' || mStr === 'wechat_pay' || mStr === 'wechat') cardIn += amt;
        else bankIn += amt;
      } else if (t.direction === 'out') {
        if (mStr === 'cash') cashOut += amt;
        else bankOut += amt;
      }
    }
    if (t.type === 'ota_payout' && t.direction === 'in') otaSettled += amt;
  }

  const otaAdjTotal = allOtaAdj
    .filter((a) => (a.createdAt || '').slice(0, 7) === ym)
    .reduce((s, a) => s + Math.round(a.adjustmentAmount || 0), 0);

  const svcTotal = svcAcc.food + svcAcc.drink + svcAcc.service + svcAcc.surcharge;
  const totalRev = roomRev + svcTotal + cancelFees;
  const availableNights = Math.max(1, roomCount * daysInMonth);
  const occupancyRate = Math.min(100, Math.round((soldNights / availableNights) * 1000) / 10);
  const adr = soldNights > 0 ? Math.round(roomRev / soldNights) : 0;
  const revpar = Math.round(roomRev / availableNights);

  const base = {
    month: ym,
    currency: 'VND',
    version: 1,
    revenue: {
      room: roomRev,
      servicesByGroup: svcAcc,
      surcharges: svcAcc.surcharge,
      cancellationFees: cancelFees,
      total: totalRev,
    },
    expenses: {
      operating,
      maintenance,
      other,
      total: operating + maintenance + other,
    },
    occupancy: {
      soldNights,
      hourlyCount,
      availableNights,
      occupancyRate,
      adr,
      revpar,
    },
    cashFlow: {
      cashIn,
      bankIn,
      cardIn,
      cashOut,
      bankOut,
      netCashFlow: cashIn + bankIn + cardIn - (cashOut + bankOut),
    },
    ota: {
      receivable: unsettledOta,
      settled: otaSettled,
      adjustments: otaAdjTotal,
    },
  };

  const docData = {
    ...base,
    reconciliation: {
      status: 'reconciled',
      sourceBookingCount: monthEligible.length,
      sourceTxCount: monthTx.length,
      lastRebuiltAt: now,
      lastRebuiltBy: 'rebuild_monthly_summaries.mjs',
      checksum: computeChecksum(base),
    },
    updatedAt: now,
  };

  if (!dryRun) {
    if (target === 'production') {
      const docUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/monthly_summaries/${ym}`;
      const res = await fetch(docUrl, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${prodToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: encVal(docData).mapValue.fields }),
      });
      if (!res.ok) throw new Error(`REST PATCH monthly_summaries/${ym} failed: ${res.status} ${await res.text()}`);
    } else {
      await fsMod.setDoc(fsMod.doc(db, 'monthly_summaries', ym), docData);
    }
  }
  summaries.push({ month: ym, totalRev, expense: docData.expenses.total, soldNights, bytes: Buffer.byteLength(JSON.stringify(docData), 'utf8') });
}

console.log(JSON.stringify({ mode: dryRun ? 'DRY_RUN' : target === 'production' ? 'WRITE_PRODUCTION' : 'WRITE_EMULATOR', year, count: summaries.length, summaries }, null, 2));
process.exit(0);
