import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const backupPath = path.resolve(rootDir, 'backups/pre_m2_m4_release_2026-12-03/core_data.json');
const outDir = path.resolve(rootDir, 'tests/fixtures/payment-group');
fs.mkdirSync(outDir, { recursive: true });

const raw = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
const cols = raw.collections || raw;
const asArr = (c) => (Array.isArray(c) ? c : Object.values(c || {}));

const rawBookings = asArr(cols.bookings)
  .filter((b) => String(b.bookingCode || '').startsWith('LIK00848'))
  .sort((a, b) => String(a.roomNumber).localeCompare(String(b.roomNumber), undefined, { numeric: true }));

const bookingIds = new Set(rawBookings.map((b) => b.id));
const groupIds = new Set(rawBookings.map((b) => b.groupId).filter(Boolean));
const rawGroups = asArr(cols.booking_groups).filter((g) => groupIds.has(g.id));
const rawTxs = asArr(cols.transactions).filter(
  (t) => bookingIds.has(t.bookingId) || (t.groupId && groupIds.has(t.groupId))
);

const anonymizeBooking = (b) => ({
  ...b,
  primaryGuestName: 'Khách QA Đoàn 848',
  primaryGuestPhone: '0900000848',
  guestEmail: 'qa848@example.test',
  primaryGuestIdNumber: '000000000848',
  groupName: b.groupName ? 'Đoàn QA 848 (LIK00848)' : b.groupName,
  occupants: Array.isArray(b.occupants)
    ? b.occupants.map((o, idx) => ({
        ...o,
        fullName: `Khách Lưu Trú QA ${b.roomNumber}-${idx + 1}`,
        idNumber: `000000${b.roomNumber}${idx + 1}`,
        phone: '0900000848',
      }))
    : [],
});

const anonymizeGroup = (g) => ({
  ...g,
  groupName: 'Đoàn QA 848 (LIK00848)',
  leaderName: 'Khách QA Đoàn 848',
  leaderPhone: '0900000848',
});

const anonymizeTx = (t) => ({
  ...t,
  createdByName: 'Nhân viên QA',
  note: t.note ? String(t.note).replace(/Trương Thúy Vy/gi, 'Khách QA Đoàn 848') : '',
});

const lik00848Fixture = {
  meta: {
    source: 'backups/pre_m2_m4_release_2026-12-03/core_data.json',
    productionReads: 0,
    anonymizedAt: new Date().toISOString(),
  },
  groups: rawGroups.map(anonymizeGroup),
  bookings: rawBookings.map(anonymizeBooking),
  transactions: rawTxs.map(anonymizeTx),
};

fs.writeFileSync(path.join(outDir, 'lik00848.json'), JSON.stringify(lik00848Fixture, null, 2));

const edgeCasesFixture = {
  meta: {
    description: 'Representative accounting edge cases for payment calculation & group allocation',
    accountingLockDate: '2026-10-31',
  },
  cases: {
    duplicateTxId: {
      bookingId: 'bk_dup',
      totalAmount: 1000000,
      txs: [
        { id: 'tx_1', bookingId: 'bk_dup', type: 'payment', direction: 'in', amount: 400000, method: 'cash', date: '2026-12-01', status: 'active' },
        { id: 'tx_1', bookingId: 'bk_dup', type: 'payment', direction: 'in', amount: 400000, method: 'cash', date: '2026-12-01', status: 'active' },
      ],
      expectedPaid: 400000,
      expectedRemaining: 600000,
    },
    refundAndReversal: {
      bookingId: 'bk_ref',
      totalAmount: 1000000,
      txs: [
        { id: 'tx_r1', bookingId: 'bk_ref', type: 'deposit', direction: 'in', amount: 500000, method: 'bank_transfer', date: '2026-12-01', status: 'active' },
        { id: 'tx_r2', bookingId: 'bk_ref', type: 'payment', direction: 'in', amount: 500000, method: 'cash', date: '2026-12-02', status: 'active' },
        { id: 'tx_r3', bookingId: 'bk_ref', type: 'refund', direction: 'out', amount: 200000, method: 'cash', date: '2026-12-02', status: 'active' },
        { id: 'tx_r4', bookingId: 'bk_ref', type: 'reversal', direction: 'out', amount: 100000, method: 'cash', date: '2026-12-02', status: 'active' },
      ],
      expectedPaid: 700000,
      expectedRemaining: 300000,
    },
    reclassificationAndVoid: {
      bookingId: 'bk_reclass',
      totalAmount: 1500000,
      txs: [
        { id: 'tx_c1', bookingId: 'bk_reclass', type: 'payment', direction: 'in', amount: 500000, method: 'cash', date: '2026-12-01', status: 'active' },
        { id: 'tx_c2', bookingId: 'bk_reclass', type: 'reclassification_out', direction: 'out', amount: 500000, method: 'cash', date: '2026-12-01', status: 'active' },
        { id: 'tx_c3', bookingId: 'bk_reclass', type: 'reclassification_in', direction: 'in', amount: 500000, method: 'bank_transfer', date: '2026-12-01', status: 'active' },
        { id: 'tx_c4', bookingId: 'bk_reclass', type: 'payment', direction: 'in', amount: 300000, method: 'card', date: '2026-12-01', status: 'voided_by_undo' },
      ],
      expectedPaid: 500000,
      expectedRemaining: 1000000,
    },
    otaDebtAndDeskMix: {
      bookingId: 'bk_ota',
      source: 'ota',
      paymentMethod: 'ota_debt',
      otaSettlementStatus: 'unsettled',
      grossRoomTotal: 1927800,
      serviceTotal: 20000,
      otaReceivableAmount: 1927800,
      txs: [
        { id: 'tx_o1', bookingId: 'bk_ota', type: 'payment', direction: 'in', amount: 20000, method: 'cash', date: '2026-12-01', status: 'active' },
        { id: 'tx_o2', bookingId: 'bk_ota', type: 'payment', direction: 'in', amount: 1927800, method: 'ota_debt', date: '2026-12-01', status: 'active' },
      ],
      expectedPaid: 20000,
      expectedOtaDebt: 1927800,
      expectedRemaining: 0,
    },
    postCheckoutAdjustmentAndLockedPeriod: {
      bookingId: 'bk_postco',
      status: 'checked_out',
      checkIn: '2026-10-25',
      checkOut: '2026-10-28',
      grossRoomTotal: 1200000,
      serviceTotal: 150000,
      txs: [
        { id: 'tx_p1', bookingId: 'bk_postco', type: 'payment', direction: 'in', amount: 1200000, method: 'bank_transfer', date: '2026-10-28', status: 'active' },
      ],
      expectedPaid: 1200000,
      expectedRemaining: 150000,
    },
  },
};

fs.writeFileSync(path.join(outDir, 'edge_cases.json'), JSON.stringify(edgeCasesFixture, null, 2));

const readme = `# Payment Group QA Fixtures (\`v2.2.3\`)

- **Nguồn trích xuất:** \`backups/pre_m2_m4_release_2026-12-03/core_data.json\` (0 reads Production).
- **Thời điểm trích xuất & ẩn danh hóa:** ${new Date().toISOString()}
- **Số lượng document:**
  - \`lik00848.json\`: \`${lik00848Fixture.groups.length}\` booking_group, \`${lik00848Fixture.bookings.length}\` bookings (\`P.202\`, \`P.302\`, \`P.304\`, \`P.502\`), \`${lik00848Fixture.transactions.length}\` transaction (\`gh_tx_in_0008\`).
  - \`edge_cases.json\`: 5 nhóm kịch bản đại diện (\`duplicateTxId\`, \`refundAndReversal\`, \`reclassificationAndVoid\`, \`otaDebtAndDeskMix\`, \`postCheckoutAdjustmentAndLockedPeriod <= 2026-10-31\`).
- **Các trường đã ẩn danh:** \`primaryGuestName\`, \`leaderName\`, \`primaryGuestPhone\`, \`leaderPhone\`, \`guestEmail\`, \`primaryGuestIdNumber\`, \`occupants[].fullName/idNumber/phone\`, \`createdByName\`, \`note\`.
- **Các trường giữ nguyên 100%:** \`id\`, \`groupId\`, \`bookingId\`, \`bookingCode\`, \`roomNumber\`, ngày tháng (\`checkIn\`, \`checkOut\`, \`date\`) và toàn bộ số tiền tài chính.
- **Cách tái tạo:** Chạy \`node scripts/extract_payment_group_fixtures.mjs\` từ thư mục gốc dự án.
`;

fs.writeFileSync(path.join(outDir, 'README.md'), readme);
console.log('FIXTURES_CREATED:', {
  groups: lik00848Fixture.groups.length,
  bookings: lik00848Fixture.bookings.length,
  transactions: lik00848Fixture.transactions.length,
});
