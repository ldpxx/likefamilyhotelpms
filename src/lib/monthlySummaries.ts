import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import { getRoomRevenueInRange } from './revenueMetrics';
import type {
  Booking,
  MonthlySummary,
  MonthlySummaryEvent,
  OtaAdjustment,
  Transaction,
} from '../types/pms';

export function createEmptyMonthlySummary(month: string): MonthlySummary {
  const [yStr, mStr] = month.split('-');
  const y = Number(yStr) || 2026;
  const m = Number(mStr) || 1;
  const daysInMonth = new Date(y, m, 0).getDate();
  return {
    month,
    currency: 'VND',
    version: 1,
    revenue: {
      room: 0,
      servicesByGroup: { food: 0, drink: 0, service: 0, surcharge: 0 },
      surcharges: 0,
      cancellationFees: 0,
      total: 0,
    },
    expenses: {
      operating: 0,
      maintenance: 0,
      other: 0,
      total: 0,
    },
    occupancy: {
      soldNights: 0,
      hourlyCount: 0,
      availableNights: 15 * daysInMonth,
      occupancyRate: 0,
      adr: 0,
      revpar: 0,
    },
    cashFlow: {
      cashIn: 0,
      bankIn: 0,
      cardIn: 0,
      cashOut: 0,
      bankOut: 0,
      netCashFlow: 0,
    },
    ota: {
      receivable: 0,
      settled: 0,
      adjustments: 0,
    },
    reconciliation: {
      status: 'incremental',
      sourceBookingCount: 0,
      sourceTxCount: 0,
      lastRebuiltAt: null,
      lastRebuiltBy: null,
      checksum: '0',
    },
    updatedAt: new Date().toISOString(),
  };
}

function classifyExpenseBucket(category?: string): 'operating' | 'maintenance' | 'other' {
  const c = (category || '').toLowerCase();
  if (c.includes('bảo trì') || c.includes('sửa chữa') || c.includes('maintenance')) {
    return 'maintenance';
  }
  if (
    c.includes('vận hành') ||
    c.includes('điện') ||
    c.includes('nước') ||
    c.includes('lương') ||
    c.includes('vật tư') ||
    c.includes('operating')
  ) {
    return 'operating';
  }
  return 'other';
}

function computeSummaryChecksum(s: Omit<MonthlySummary, 'reconciliation' | 'updatedAt'>): string {
  const payload = [
    s.month,
    s.revenue.room,
    s.revenue.servicesByGroup.food,
    s.revenue.servicesByGroup.drink,
    s.revenue.servicesByGroup.service,
    s.revenue.servicesByGroup.surcharge,
    s.revenue.cancellationFees,
    s.revenue.total,
    s.expenses.total,
    s.occupancy.soldNights,
    s.occupancy.hourlyCount,
    s.cashFlow.netCashFlow,
    s.ota.receivable,
    s.ota.settled,
    s.ota.adjustments,
  ].join('|');
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export interface MonthlySummaryDelta {
  revenue?: {
    room?: number;
    food?: number;
    drink?: number;
    service?: number;
    surcharge?: number;
    cancellationFees?: number;
  };
  expenses?: {
    operating?: number;
    maintenance?: number;
    other?: number;
  };
  cashFlow?: {
    cashIn?: number;
    bankIn?: number;
    cardIn?: number;
    cashOut?: number;
    bankOut?: number;
  };
  ota?: {
    receivable?: number;
    settled?: number;
    adjustments?: number;
  };
}

/**
 * Layer 1 Incremental Update with independent `monthly_summary_events/{eventKey}` idempotency ledger.
 * Strictly blocked for locked accounting periods (`businessDate <= accountingLockDate`).
 */
export async function applyMonthlySummaryDelta(params: {
  eventKey: string;
  eventType: string;
  businessDate: string;
  accountingLockDate?: string | null;
  allowUnlockedOverride?: boolean;
  delta: MonthlySummaryDelta;
}): Promise<{ applied: boolean; reason?: 'locked_period' | 'duplicate_event' }> {
  const { eventKey, eventType, businessDate, accountingLockDate, allowUnlockedOverride, delta } = params;
  if (!allowUnlockedOverride && accountingLockDate && businessDate <= accountingLockDate) {
    return { applied: false, reason: 'locked_period' };
  }

  const month = businessDate.slice(0, 7);
  const now = new Date().toISOString();
  const eventRef = doc(db, 'monthly_summary_events', eventKey);
  const sumRef = doc(db, 'monthly_summaries', month);

  const amountDelta =
    (delta.revenue?.room || 0) +
    (delta.revenue?.food || 0) +
    (delta.revenue?.drink || 0) +
    (delta.revenue?.service || 0) +
    (delta.revenue?.surcharge || 0) +
    (delta.revenue?.cancellationFees || 0) +
    (delta.cashFlow?.cashIn || 0) +
    (delta.cashFlow?.bankIn || 0) +
    (delta.cashFlow?.cardIn || 0) -
    (delta.expenses?.operating || 0) -
    (delta.expenses?.maintenance || 0) -
    (delta.expenses?.other || 0);

  return runTransaction(db, async (tx) => {
    const eventSnap = await tx.get(eventRef);
    if (eventSnap.exists()) {
      return { applied: false, reason: 'duplicate_event' as const };
    }

    const sumSnap = await tx.get(sumRef);
    const cur: MonthlySummary = sumSnap.exists()
      ? (sumSnap.data() as MonthlySummary)
      : createEmptyMonthlySummary(month);

    const rev = {
      room: cur.revenue.room + (delta.revenue?.room || 0),
      servicesByGroup: {
        food: cur.revenue.servicesByGroup.food + (delta.revenue?.food || 0),
        drink: cur.revenue.servicesByGroup.drink + (delta.revenue?.drink || 0),
        service: cur.revenue.servicesByGroup.service + (delta.revenue?.service || 0),
        surcharge: cur.revenue.servicesByGroup.surcharge + (delta.revenue?.surcharge || 0),
      },
      surcharges: cur.revenue.surcharges + (delta.revenue?.surcharge || 0),
      cancellationFees: cur.revenue.cancellationFees + (delta.revenue?.cancellationFees || 0),
      total: 0,
    };
    rev.total =
      rev.room +
      rev.servicesByGroup.food +
      rev.servicesByGroup.drink +
      rev.servicesByGroup.service +
      rev.servicesByGroup.surcharge +
      rev.cancellationFees;

    const exp = {
      operating: cur.expenses.operating + (delta.expenses?.operating || 0),
      maintenance: cur.expenses.maintenance + (delta.expenses?.maintenance || 0),
      other: cur.expenses.other + (delta.expenses?.other || 0),
      total: 0,
    };
    exp.total = exp.operating + exp.maintenance + exp.other;

    const cf = {
      cashIn: cur.cashFlow.cashIn + (delta.cashFlow?.cashIn || 0),
      bankIn: cur.cashFlow.bankIn + (delta.cashFlow?.bankIn || 0),
      cardIn: cur.cashFlow.cardIn + (delta.cashFlow?.cardIn || 0),
      cashOut: cur.cashFlow.cashOut + (delta.cashFlow?.cashOut || 0),
      bankOut: cur.cashFlow.bankOut + (delta.cashFlow?.bankOut || 0),
      netCashFlow: 0,
    };
    cf.netCashFlow = cf.cashIn + cf.bankIn + cf.cardIn - (cf.cashOut + cf.bankOut);

    const ota = {
      receivable: cur.ota.receivable + (delta.ota?.receivable || 0),
      settled: cur.ota.settled + (delta.ota?.settled || 0),
      adjustments: cur.ota.adjustments + (delta.ota?.adjustments || 0),
    };

    const nextBase = {
      month,
      currency: 'VND' as const,
      version: 1 as const,
      revenue: rev,
      expenses: exp,
      occupancy: cur.occupancy,
      cashFlow: cf,
      ota,
    };

    const nextSummary: MonthlySummary = {
      ...nextBase,
      reconciliation: {
        ...cur.reconciliation,
        status: 'incremental',
        sourceTxCount: cur.reconciliation.sourceTxCount + 1,
        checksum: computeSummaryChecksum(nextBase),
      },
      updatedAt: now,
    };

    const evDoc: MonthlySummaryEvent = {
      month,
      eventType,
      amountDelta,
      createdAt: now,
    };

    tx.set(eventRef, evDoc);
    tx.set(sumRef, nextSummary, { merge: true });
    return { applied: true };
  });
}

export async function recordTransactionToMonthlySummary(params: {
  txRecord: Pick<Transaction, 'id' | 'date' | 'direction' | 'type' | 'method' | 'amount' | 'category' | 'postingStatus'>;
  accountingLockDate?: string | null;
  allowUnlockedOverride?: boolean;
}): Promise<void> {
  const { txRecord, accountingLockDate, allowUnlockedOverride } = params;
  if (txRecord.postingStatus === 'UNPOSTED') return;
  if (
    txRecord.type === 'internal_transfer_in' ||
    txRecord.type === 'internal_transfer_out' ||
    txRecord.type === 'deposit_transfer_in' ||
    txRecord.type === 'deposit_transfer_out' ||
    txRecord.type === 'reclassification_in' ||
    txRecord.type === 'reclassification_out'
  ) {
    return;
  }
  const amt = Math.round(txRecord.amount || 0);
  if (amt <= 0 || !txRecord.date) return;

  const delta: MonthlySummaryDelta = {};

  if (txRecord.method !== 'ota_debt') {
    if (txRecord.direction === 'in') {
      const mStr = String(txRecord.method || '');
      if (mStr === 'cash') delta.cashFlow = { cashIn: amt };
      else if (mStr === 'card' || mStr === 'wechat_pay' || mStr === 'wechat') {
        delta.cashFlow = { cardIn: amt };
      } else {
        delta.cashFlow = { bankIn: amt };
      }
    } else if (txRecord.direction === 'out') {
      if (txRecord.method === 'cash') delta.cashFlow = { cashOut: amt };
      else delta.cashFlow = { bankOut: amt };
    }
  }

  if (txRecord.direction === 'out' && txRecord.type === 'expense') {
    const bucket = classifyExpenseBucket(txRecord.category);
    delta.expenses = { [bucket]: amt };
  }

  if (txRecord.type === 'ota_payout' && txRecord.direction === 'in') {
    delta.ota = { settled: amt };
  }

  if (!delta.cashFlow && !delta.expenses && !delta.ota) return;

  try {
    await applyMonthlySummaryDelta({
      eventKey: `tx_${txRecord.id}`,
      eventType: `transaction_${txRecord.type}_${txRecord.direction}`,
      businessDate: txRecord.date,
      accountingLockDate,
      allowUnlockedOverride,
      delta,
    });
  } catch (err) {
    console.warn('[monthlySummaries] Non-blocking incremental tx update failed:', err);
  }
}

function buildBookingTxCashFlowDelta(
  txRecord: Pick<Transaction, 'direction' | 'method' | 'amount'>,
  sign: 1 | -1
): MonthlySummaryDelta | null {
  const amt = Math.round(txRecord.amount || 0) * sign;
  if (!amt || txRecord.method === 'ota_debt') return null;
  if (txRecord.direction === 'in') {
    const mStr = String(txRecord.method || '');
    if (mStr === 'cash') return { cashFlow: { cashIn: amt } };
    if (mStr === 'card' || mStr === 'wechat_pay' || mStr === 'wechat') {
      return { cashFlow: { cardIn: amt } };
    }
    return { cashFlow: { bankIn: amt } };
  }
  if (txRecord.direction === 'out') {
    if (txRecord.method === 'cash') return { cashFlow: { cashOut: amt } };
    return { cashFlow: { bankOut: amt } };
  }
  return null;
}

export async function recordBookingTransactionEditToMonthlySummary(params: {
  oldTx: Pick<Transaction, 'id' | 'date' | 'direction' | 'type' | 'method' | 'amount' | 'postingStatus'>;
  newTx: Pick<Transaction, 'id' | 'date' | 'direction' | 'type' | 'method' | 'amount' | 'postingStatus'>;
  accountingLockDate?: string | null;
  allowUnlockedOverrideOld?: boolean;
  allowUnlockedOverrideNew?: boolean;
}): Promise<void> {
  const { oldTx, newTx, accountingLockDate, allowUnlockedOverrideOld, allowUnlockedOverrideNew } = params;
  if (oldTx.postingStatus === 'UNPOSTED') return;
  const subDelta = buildBookingTxCashFlowDelta(oldTx, -1);
  const addDelta = buildBookingTxCashFlowDelta(newTx, 1);
  const ts = Date.now();
  try {
    if (subDelta && oldTx.date) {
      await applyMonthlySummaryDelta({
        eventKey: `tx_edit_sub_${oldTx.id}_${ts}`,
        eventType: `transaction_edit_subtract_${oldTx.type}`,
        businessDate: oldTx.date,
        accountingLockDate,
        allowUnlockedOverride: allowUnlockedOverrideOld,
        delta: subDelta,
      });
    }
    if (addDelta && newTx.date) {
      await applyMonthlySummaryDelta({
        eventKey: `tx_edit_add_${newTx.id}_${ts}`,
        eventType: `transaction_edit_add_${newTx.type}`,
        businessDate: newTx.date,
        accountingLockDate,
        allowUnlockedOverride: allowUnlockedOverrideNew,
        delta: addDelta,
      });
    }
  } catch (err) {
    console.warn('[monthlySummaries] Non-blocking booking tx edit update failed:', err);
  }
}

export async function recordOtaAdjustmentToMonthlySummary(params: {
  adjustmentId: string;
  businessDate: string;
  amountDelta: number;
  accountingLockDate?: string | null;
}): Promise<void> {
  if (!params.businessDate || !params.amountDelta) return;
  try {
    await applyMonthlySummaryDelta({
      eventKey: `ota_${params.adjustmentId}`,
      eventType: 'ota_adjustment',
      businessDate: params.businessDate,
      accountingLockDate: params.accountingLockDate,
      delta: { ota: { adjustments: Math.round(params.amountDelta) } },
    });
  } catch (err) {
    console.warn('[monthlySummaries] Non-blocking OTA adjustment update failed:', err);
  }
}

export async function recordRoomRevenueDeltaToMonthlySummary(params: {
  bookingId: string;
  oldDailyRates: Array<{ date: string; rate: number }>;
  newDailyRates: Array<{ date: string; rate: number }>;
  accountingLockDate?: string | null;
  eventTag: string;
}): Promise<string[]> {
  const monthTotals = new Map<string, { oldSum: number; newSum: number }>();
  for (const r of params.oldDailyRates) {
    const m = r.date?.slice(0, 7);
    if (!m) continue;
    const cur = monthTotals.get(m) || { oldSum: 0, newSum: 0 };
    cur.oldSum += Math.round(r.rate || 0);
    monthTotals.set(m, cur);
  }
  for (const r of params.newDailyRates) {
    const m = r.date?.slice(0, 7);
    if (!m) continue;
    const cur = monthTotals.get(m) || { oldSum: 0, newSum: 0 };
    cur.newSum += Math.round(r.rate || 0);
    monthTotals.set(m, cur);
  }

  const updatedMonths: string[] = [];
  for (const [month, { oldSum, newSum }] of monthTotals.entries()) {
    const diff = newSum - oldSum;
    if (diff === 0) continue;
    const businessDate = `${month}-28`;
    if (params.accountingLockDate && businessDate <= params.accountingLockDate) continue;
    try {
      const res = await applyMonthlySummaryDelta({
        eventKey: `stay_rev_${params.bookingId}_${month}_${params.eventTag}`,
        eventType: 'stay_schedule_room_delta',
        businessDate,
        accountingLockDate: params.accountingLockDate,
        delta: { revenue: { room: diff } },
      });
      if (res.applied) updatedMonths.push(month);
    } catch (err) {
      console.warn('[monthlySummaries] Non-blocking stay room delta update failed:', err);
    }
  }
  return updatedMonths;
}

export async function recordCancelledFeeToMonthlySummary(params: {
  bookingId: string;
  businessDate: string;
  feeAmount: number;
  accountingLockDate?: string | null;
}): Promise<void> {
  const amt = Math.round(params.feeAmount || 0);
  if (!params.businessDate || amt <= 0) return;
  try {
    await applyMonthlySummaryDelta({
      eventKey: `cancel_fee_${params.bookingId}`,
      eventType: 'forfeited_cancel_fee',
      businessDate: params.businessDate,
      accountingLockDate: params.accountingLockDate,
      delta: { revenue: { cancellationFees: amt } },
    });
  } catch (err) {
    console.warn('[monthlySummaries] Non-blocking cancel fee update failed:', err);
  }
}

/**
 * Layer 2: Authoritative Rebuild & Reconciliation for a single month (`YYYY-MM`).
 * Queries source collections (`bookings`, `transactions`, `ota_adjustments`, `rooms`)
 * and computes all P&L metrics using `revenueMetrics.ts` (Single Source of Truth).
 */
export async function rebuildMonthlySummary(
  month: string,
  actorName: string,
  options: { roomCount?: number } = {}
): Promise<MonthlySummary> {
  const [yStr, mStr] = month.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const daysInMonth = new Date(y, m, 0).getDate();
  const mStart = `${month}-01`;
  const mEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`;

  const [bActiveSnap, bCancelSnap, txSnap, otaAdjSnap, roomsSnap] = await Promise.all([
    getDocs(query(collection(db, 'bookings'), where('checkOut', '>=', mStart))),
    getDocs(query(collection(db, 'bookings'), where('status', 'in', ['cancelled', 'no_show']))),
    getDocs(
      query(
        collection(db, 'transactions'),
        where('date', '>=', mStart),
        where('date', '<=', mEnd)
      )
    ),
    getDocs(
      query(
        collection(db, 'ota_adjustments'),
        where('createdAt', '>=', mStart),
        where('createdAt', '<=', `${mEnd}T23:59:59.999Z`)
      )
    ),
    options.roomCount ? Promise.resolve(null) : getDocs(collection(db, 'rooms')),
  ]);

  const bookingMap = new Map<string, Booking>();
  for (const d of bActiveSnap.docs) {
    bookingMap.set(d.id, d.data() as Booking);
  }
  for (const d of bCancelSnap.docs) {
    bookingMap.set(d.id, d.data() as Booking);
  }
  const monthBookings = Array.from(bookingMap.values());
  const monthTransactions = txSnap.docs.map((d) => d.data() as Transaction);
  const monthOtaAdj = otaAdjSnap.docs.map((d) => d.data() as OtaAdjustment);
  const roomCount = options.roomCount || (roomsSnap ? roomsSnap.size : 15) || 15;

  const metrics = getRoomRevenueInRange(monthBookings, monthTransactions, mStart, mEnd, {
    roomCount,
  });

  const svcMap = { food: 0, drink: 0, service: 0, surcharge: 0 };
  for (const grp of metrics.serviceBreakdownByGroup) {
    svcMap[grp.group] = grp.revenue;
  }

  let operating = 0;
  let maintenance = 0;
  let other = 0;
  let cashIn = 0;
  let bankIn = 0;
  let cardIn = 0;
  let cashOut = 0;
  let bankOut = 0;
  let otaSettled = 0;

  for (const t of monthTransactions) {
    if (t.status !== 'active' || t.postingStatus === 'UNPOSTED') continue;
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
    if (t.type === 'ota_payout' && t.direction === 'in') {
      otaSettled += amt;
    }
  }

  const otaAdjTotal = monthOtaAdj.reduce((s, a) => s + Math.round(a.adjustmentAmount || 0), 0);
  const availableNights = Math.max(1, roomCount * daysInMonth);
  const now = new Date().toISOString();

  const base = {
    month,
    currency: 'VND' as const,
    version: 1 as const,
    revenue: {
      room: metrics.roomRev,
      servicesByGroup: svcMap,
      surcharges: svcMap.surcharge,
      cancellationFees: metrics.forfeitedCancelFees,
      total: metrics.totalRevenue,
    },
    expenses: {
      operating,
      maintenance,
      other,
      total: operating + maintenance + other,
    },
    occupancy: {
      soldNights: metrics.soldNights,
      hourlyCount: metrics.hourlyBookingsCount,
      availableNights,
      occupancyRate: metrics.occupancyPct,
      adr: metrics.adr,
      revpar: metrics.revPar,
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
      receivable: metrics.unsettledOtaDebt,
      settled: otaSettled,
      adjustments: otaAdjTotal,
    },
  };

  const summary: MonthlySummary = {
    ...base,
    reconciliation: {
      status: 'reconciled',
      sourceBookingCount: metrics.eligibleBookings.length,
      sourceTxCount: monthTransactions.filter((t) => t.status === 'active' && t.postingStatus !== 'UNPOSTED').length,
      lastRebuiltAt: now,
      lastRebuiltBy: actorName,
      checksum: computeSummaryChecksum(base),
    },
    updatedAt: now,
  };

  await setDoc(doc(db, 'monthly_summaries', month), summary);
  return summary;
}

export async function rebuildMonthsBatch(
  months: string[],
  actorName: string,
  options: { roomCount?: number } = {}
): Promise<MonthlySummary[]> {
  if (months.length === 0) return [];
  const sorted = [...months].sort();
  const oldestMonth = sorted[0];
  const newestMonth = sorted[sorted.length - 1];
  const [ny, nm] = newestMonth.split('-').map(Number);
  const newestEnd = `${newestMonth}-${String(new Date(ny, nm, 0).getDate()).padStart(2, '0')}`;
  const oldestStart = `${oldestMonth}-01`;

  const [bActiveSnap, bCancelSnap, txSnap, otaAdjSnap, roomsSnap] = await Promise.all([
    getDocs(query(collection(db, 'bookings'), where('checkOut', '>=', oldestStart))),
    getDocs(query(collection(db, 'bookings'), where('status', 'in', ['cancelled', 'no_show']))),
    getDocs(
      query(
        collection(db, 'transactions'),
        where('date', '>=', oldestStart),
        where('date', '<=', newestEnd)
      )
    ),
    getDocs(
      query(
        collection(db, 'ota_adjustments'),
        where('createdAt', '>=', oldestStart),
        where('createdAt', '<=', `${newestEnd}T23:59:59.999Z`)
      )
    ),
    options.roomCount ? Promise.resolve(null) : getDocs(collection(db, 'rooms')),
  ]);

  const bookingMap = new Map<string, Booking>();
  for (const d of bActiveSnap.docs) bookingMap.set(d.id, d.data() as Booking);
  for (const d of bCancelSnap.docs) bookingMap.set(d.id, d.data() as Booking);
  const allWindowBookings = Array.from(bookingMap.values());
  const allWindowTx = txSnap.docs.map((d) => d.data() as Transaction);
  const allWindowOtaAdj = otaAdjSnap.docs.map((d) => d.data() as OtaAdjustment);
  const roomCount = options.roomCount || (roomsSnap ? roomsSnap.size : 15) || 15;
  const now = new Date().toISOString();

  const results: MonthlySummary[] = [];
  for (const month of months) {
    const [yStr, mStr] = month.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    const daysInMonth = new Date(y, m, 0).getDate();
    const mStart = `${month}-01`;
    const mEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`;

    const monthTx = allWindowTx.filter((t) => t.date >= mStart && t.date <= mEnd);
    const monthOtaAdj = allWindowOtaAdj.filter((a) => (a.createdAt || '').slice(0, 7) === month);
    const metrics = getRoomRevenueInRange(allWindowBookings, monthTx, mStart, mEnd, { roomCount });

    const svcMap = { food: 0, drink: 0, service: 0, surcharge: 0 };
    for (const grp of metrics.serviceBreakdownByGroup) {
      svcMap[grp.group] = grp.revenue;
    }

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
      if (t.status !== 'active' || t.postingStatus === 'UNPOSTED') continue;
      const amt = Math.round(t.amount || 0);
      if (t.direction === 'out' && t.type === 'expense') {
        const bucket = classifyExpenseBucket(t.category);
        if (bucket === 'maintenance') maintenance += amt;
        else if (bucket === 'operating') operating += amt;
        else other += amt;
      }
      if (t.method !== 'ota_debt') {
        const mStr2 = String(t.method || '');
        if (t.direction === 'in') {
          if (mStr2 === 'cash') cashIn += amt;
          else if (mStr2 === 'card' || mStr2 === 'wechat_pay' || mStr2 === 'wechat') cardIn += amt;
          else bankIn += amt;
        } else if (t.direction === 'out') {
          if (mStr2 === 'cash') cashOut += amt;
          else bankOut += amt;
        }
      }
      if (t.type === 'ota_payout' && t.direction === 'in') otaSettled += amt;
    }

    const otaAdjTotal = monthOtaAdj.reduce((s, a) => s + Math.round(a.adjustmentAmount || 0), 0);
    const availableNights = Math.max(1, roomCount * daysInMonth);
    const base = {
      month,
      currency: 'VND' as const,
      version: 1 as const,
      revenue: {
        room: metrics.roomRev,
        servicesByGroup: svcMap,
        surcharges: svcMap.surcharge,
        cancellationFees: metrics.forfeitedCancelFees,
        total: metrics.totalRevenue,
      },
      expenses: { operating, maintenance, other, total: operating + maintenance + other },
      occupancy: {
        soldNights: metrics.soldNights,
        hourlyCount: metrics.hourlyBookingsCount,
        availableNights,
        occupancyRate: metrics.occupancyPct,
        adr: metrics.adr,
        revpar: metrics.revPar,
      },
      cashFlow: {
        cashIn,
        bankIn,
        cardIn,
        cashOut,
        bankOut,
        netCashFlow: cashIn + bankIn + cardIn - (cashOut + bankOut),
      },
      ota: { receivable: metrics.unsettledOtaDebt, settled: otaSettled, adjustments: otaAdjTotal },
    };

    const summary: MonthlySummary = {
      ...base,
      reconciliation: {
        status: 'reconciled',
        sourceBookingCount: metrics.eligibleBookings.length,
        sourceTxCount: monthTx.filter((t) => t.status === 'active' && t.postingStatus !== 'UNPOSTED').length,
        lastRebuiltAt: now,
        lastRebuiltBy: actorName,
        checksum: computeSummaryChecksum(base),
      },
      updatedAt: now,
    };
    results.push(summary);
  }

  await Promise.all(results.map((s) => setDoc(doc(db, 'monthly_summaries', s.month), s)));
  return results;
}

export async function rebuildYearSummaries(
  year: number,
  actorName: string,
  options: { roomCount?: number; maxMonth?: number } = {}
): Promise<MonthlySummary[]> {
  const maxM = options.maxMonth ?? 12;
  const months = Array.from({ length: maxM }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  return rebuildMonthsBatch(months, actorName, options);
}

/**
 * Owner/SuperAdmin temporary unlock of a single locked `monthly_summaries/{YYYY-MM}` document
 * (1 Write to `monthly_summaries` + 1 immutable entry in `audit_logs`).
 */
export async function tempUnlockMonthlySummary(params: {
  month: string;
  reason: string;
  actor: { uid: string; name: string; role: string };
}): Promise<void> {
  const { month, reason, actor } = params;
  const cleanReason = reason.trim();
  if (!cleanReason) throw new Error('Vui lòng nhập lý do mở khóa tạm thời.');
  const now = new Date().toISOString();
  await setDoc(
    doc(db, 'monthly_summaries', month),
    {
      month,
      isLocked: false,
      tempUnlocked: true,
      tempUnlockReason: cleanReason,
      tempUnlockedBy: actor.name,
      tempUnlockedAt: now,
      updatedAt: now,
    },
    { merge: true }
  );

  const auditId = `aud_unlock_${month}_${Date.now()}`;
  await setDoc(doc(db, 'audit_logs', auditId), {
    id: auditId,
    actionType: 'temp_unlock_period',
    targetCollection: 'monthly_summaries',
    targetId: month,
    targetLabel: `Mở khóa tạm thời kỳ ${month}`,
    actorUid: actor.uid,
    actorName: actor.name,
    actorRole: actor.role,
    reason: cleanReason,
    previousState: { isLocked: true },
    newState: { isLocked: false, tempUnlocked: true, tempUnlockReason: cleanReason },
    timestamp: now,
  });
}

/**
 * Re-lock a temporarily unlocked month:
 * 1) Runs single-month reconciliation (`rebuildMonthsBatch([month])`) to recalculate exact expenses/profit.
 * 2) Sets `isLocked: true, tempUnlocked: false` on `monthly_summaries/{month}`.
 * 3) Writes immutable audit entry.
 */
export async function relockMonthlySummary(params: {
  month: string;
  actor: { uid: string; name: string; role: string };
  roomCount?: number;
}): Promise<MonthlySummary | null> {
  const { month, actor, roomCount } = params;
  const now = new Date().toISOString();
  const rebuilt = await rebuildMonthsBatch([month], actor.name, { roomCount });
  await setDoc(
    doc(db, 'monthly_summaries', month),
    {
      isLocked: true,
      tempUnlocked: false,
      relockedAt: now,
      relockedBy: actor.name,
      updatedAt: now,
    },
    { merge: true }
  );

  const auditId = `aud_relock_${month}_${Date.now()}`;
  await setDoc(doc(db, 'audit_logs', auditId), {
    id: auditId,
    actionType: 'relock_period',
    targetCollection: 'monthly_summaries',
    targetId: month,
    targetLabel: `Khóa sổ lại kỳ ${month}`,
    actorUid: actor.uid,
    actorName: actor.name,
    actorRole: actor.role,
    reason: 'Hoàn tất bổ sung chứng từ & đối soát lại tháng',
    previousState: { isLocked: false, tempUnlocked: true },
    newState: {
      isLocked: true,
      tempUnlocked: false,
      totalExpenses: rebuilt[0]?.expenses?.total ?? 0,
      netCashFlow: rebuilt[0]?.cashFlow?.netCashFlow ?? 0,
    },
    timestamp: now,
  });
  return rebuilt[0] || null;
}

export async function applyExpenseAdjustmentToMonthlySummary(params: {
  eventKey: string;
  eventType: string;
  businessDate: string;
  category: string;
  method: Transaction['method'];
  signedAmountDelta: number;
  accountingLockDate?: string | null;
  allowUnlockedOverride?: boolean;
}): Promise<void> {
  const {
    eventKey,
    eventType,
    businessDate,
    category,
    method,
    signedAmountDelta,
    accountingLockDate,
    allowUnlockedOverride,
  } = params;
  const amt = Math.round(signedAmountDelta);
  if (amt === 0 || !businessDate) return;

  const bucket = classifyExpenseBucket(category);
  const delta: MonthlySummaryDelta = {
    expenses: { [bucket]: amt },
  };
  if (method !== 'ota_debt') {
    if (method === 'cash') delta.cashFlow = { cashOut: amt };
    else delta.cashFlow = { bankOut: amt };
  }
  try {
    await applyMonthlySummaryDelta({
      eventKey,
      eventType,
      businessDate,
      accountingLockDate,
      allowUnlockedOverride,
      delta,
    });
  } catch (err) {
    console.warn('[monthlySummaries] Non-blocking expense adjustment failed:', err);
  }
}
