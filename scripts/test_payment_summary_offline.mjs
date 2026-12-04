import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const rootDir = process.cwd();
const tmpOut = path.resolve(rootDir, 'QA_REPORTS/V223_PAYMENT_GROUP/utils_bundle.mjs');
fs.mkdirSync(path.dirname(tmpOut), { recursive: true });

await build({
  entryPoints: [path.resolve(rootDir, 'src/lib/utils.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: tmpOut,
  logLevel: 'silent',
});

const utils = await import(pathToFileURL(tmpOut).href);
const { calculateBookingPaymentSummary, deduplicateTransactions } = utils;

const likFixture = JSON.parse(
  fs.readFileSync(path.resolve(rootDir, 'tests/fixtures/payment-group/lik00848.json'), 'utf8')
);
const edgeFixture = JSON.parse(
  fs.readFileSync(path.resolve(rootDir, 'tests/fixtures/payment-group/edge_cases.json'), 'utf8')
);

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
};

test('1. LIK00848 raw anonymized fixture: 16,480,128 total, 1,000,000 paid, 15,480,128 remaining (no double-count)', () => {
  const s = calculateBookingPaymentSummary(likFixture.bookings, likFixture.transactions);
  assert.equal(s.totalAmount, 16480128);
  assert.equal(s.paid, 1000000);
  assert.equal(s.remaining, 15480128);
  assert.equal(s.overpaid, 0);
});

test('2. Duplicate tx.id across Hot State & On-Demand query is deduplicated strictly', () => {
  const c = edgeFixture.cases.duplicateTxId;
  const deduped = deduplicateTransactions(c.txs);
  assert.equal(deduped.length, 1);
  const s = calculateBookingPaymentSummary(
    [{ id: c.bookingId, roomNumber: '201', grossRoomTotal: c.totalAmount, status: 'in_house' }],
    c.txs
  );
  assert.equal(s.paid, c.expectedPaid);
  assert.equal(s.remaining, c.expectedRemaining);
});

test('3. Refund and Reversal reduce net paid accurately', () => {
  const c = edgeFixture.cases.refundAndReversal;
  const s = calculateBookingPaymentSummary(
    [{ id: c.bookingId, roomNumber: '202', grossRoomTotal: c.totalAmount, status: 'in_house' }],
    c.txs
  );
  assert.equal(s.paid, c.expectedPaid);
  assert.equal(s.remaining, c.expectedRemaining);
});

test('4. Reclassification (in/out) nets to 0 and voided_by_undo is ignored', () => {
  const c = edgeFixture.cases.reclassificationAndVoid;
  const s = calculateBookingPaymentSummary(
    [{ id: c.bookingId, roomNumber: '203', grossRoomTotal: c.totalAmount, status: 'in_house' }],
    c.txs
  );
  assert.equal(s.paid, c.expectedPaid);
  assert.equal(s.remaining, c.expectedRemaining);
});

test('5. OTA debt + desk payment mix separates OTA receivable from desk balance', () => {
  const c = edgeFixture.cases.otaDebtAndDeskMix;
  const s = calculateBookingPaymentSummary(
    [
      {
        id: c.bookingId,
        roomNumber: '502',
        source: c.source,
        paymentMethod: c.paymentMethod,
        otaSettlementStatus: c.otaSettlementStatus,
        grossRoomTotal: c.grossRoomTotal,
        serviceTotal: c.serviceTotal,
        otaReceivableAmount: c.otaReceivableAmount,
        status: 'in_house',
      },
    ],
    c.txs
  );
  assert.equal(s.paid, c.expectedPaid);
  assert.equal(s.otaReceivable, c.expectedOtaDebt);
  assert.equal(s.remaining, c.expectedRemaining);
});

test('6. Post-checkout adjustment & locked period booking', () => {
  const c = edgeFixture.cases.postCheckoutAdjustmentAndLockedPeriod;
  const s = calculateBookingPaymentSummary(
    [
      {
        id: c.bookingId,
        roomNumber: '301',
        status: c.status,
        checkIn: c.checkIn,
        checkOut: c.checkOut,
        grossRoomTotal: c.grossRoomTotal,
        serviceTotal: c.serviceTotal,
      },
    ],
    c.txs
  );
  assert.equal(s.paid, c.expectedPaid);
  assert.equal(s.remaining, c.expectedRemaining);
});

test('7. Group overpaid room (overpaid > 0, hasImbalance = true) & multi-method payments', () => {
  const bks = [
    { id: 'b1', roomNumber: '301', groupId: 'g1', grossRoomTotal: 774192, status: 'checked_out' },
    { id: 'b2', roomNumber: '304', groupId: 'g1', grossRoomTotal: 5225808, status: 'checked_out' },
  ];
  const txs = [
    { id: 't1', bookingId: 'b1', groupId: 'g1', type: 'deposit', direction: 'in', amount: 2000000, method: 'cash', date: '2026-11-20', status: 'active' },
    { id: 't2', bookingId: 'b1', groupId: 'g1', type: 'payment', direction: 'in', amount: 1774192, method: 'card', date: '2026-11-25', status: 'active' },
  ];
  const s = calculateBookingPaymentSummary(bks, txs);
  assert.equal(s.byBookingId.b1.overpaid, 3000000);
  assert.equal(s.byBookingId.b2.remaining, 5225808);
  assert.equal(s.hasImbalance, true);
  assert.equal(s.remaining, 2225808);
});

console.log(`ALL_OFFLINE_UNIT_INTEGRATION_TESTS_PASSED (${passed}/7)`);
