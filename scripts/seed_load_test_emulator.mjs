#!/usr/bin/env node
/**
 * Stage 2: Load-Test Seeder for Firebase Local Emulator ONLY
 *
 * - HARD-BLOCKED against Production: uses `demo-api-key` + mandatory `connectFirestoreEmulator('127.0.0.1', 8080)`.
 * - First restores `backups/prod_snapshot_2026-12-03/` into Emulator, then seeds:
 *     +10,000 bookings (2024–2026, including cross-month long stays, OTA, groups, cancelled)
 *     +15,000 transactions
 *     +5,000 guests
 *     +300 guest_documents (with compressed JPEG Base64)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();

// 1. Restore exact Production snapshot (2026-12-03) into Local Emulator first
console.log('Step 1: Restoring prod_snapshot_2026-12-03 into Local Emulator...');
execFileSync(
  process.execPath,
  [path.resolve(rootDir, 'scripts/restore_from_snapshot.mjs'), '--target=emulator'],
  { stdio: 'inherit' }
);

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const app = appMod.initializeApp(emuConfig, 'LoadTestSeeder');
const auth = authMod.getAuth(app);
authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = fsMod.getFirestore(app);
fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);

// Sign in as SuperAdmin on Emulator
await authMod.signInWithEmailAndPassword(auth, 'ducphuong84@gmail.com', 'DemoSa#2026');

const ROOMS = [
  { id: 'room_201', num: '201', floor: 'Tầng 2', rtId: 'rt_dbl_balk', rtName: 'Phòng Đôi Có Ban Công', rate: 550000 },
  { id: 'room_202', num: '202', floor: 'Tầng 2', rtId: 'rt_dbl_nobalk', rtName: 'Phòng Đôi Không Ban Công', rate: 500000 },
  { id: 'room_203', num: '203', floor: 'Tầng 2', rtId: 'rt_std_single', rtName: 'Phòng Đơn Tiêu Chuẩn', rate: 400000 },
  { id: 'room_204', num: '204', floor: 'Tầng 2', rtId: 'rt_family', rtName: 'Phòng Gia Đình 2 Giường Lớn', rate: 750000 },
  { id: 'room_301', num: '301', floor: 'Tầng 3', rtId: 'rt_dbl_balk', rtName: 'Phòng Đôi Có Ban Công', rate: 550000 },
  { id: 'room_302', num: '302', floor: 'Tầng 3', rtId: 'rt_dbl_nobalk', rtName: 'Phòng Đôi Không Ban Công', rate: 500000 },
  { id: 'room_303', num: '303', floor: 'Tầng 3', rtId: 'rt_std_single', rtName: 'Phòng Đơn Tiêu Chuẩn', rate: 400000 },
  { id: 'room_304', num: '304', floor: 'Tầng 3', rtId: 'rt_family', rtName: 'Phòng Gia Đình 2 Giường Lớn', rate: 750000 },
  { id: 'room_401', num: '401', floor: 'Tầng 4', rtId: 'rt_dbl_balk', rtName: 'Phòng Đôi Có Ban Công', rate: 550000 },
  { id: 'room_402', num: '402', floor: 'Tầng 4', rtId: 'rt_dbl_nobalk', rtName: 'Phòng Đôi Không Ban Công', rate: 500000 },
  { id: 'room_403', num: '403', floor: 'Tầng 4', rtId: 'rt_std_single', rtName: 'Phòng Đơn Tiêu Chuẩn', rate: 400000 },
  { id: 'room_404', num: '404', floor: 'Tầng 4', rtId: 'rt_family', rtName: 'Phòng Gia Đình 2 Giường Lớn', rate: 750000 },
  { id: 'room_501', num: '501', floor: 'Tầng 5', rtId: 'rt_dbl_nobalk', rtName: 'Phòng Đôi Không Ban Công', rate: 500000 },
  { id: 'room_502', num: '502', floor: 'Tầng 5', rtId: 'rt_std_single', rtName: 'Phòng Đơn Tiêu Chuẩn', rate: 400000 },
  { id: 'room_503', num: '503', floor: 'Tầng 5', rtId: 'rt_dbl_balk', rtName: 'Phòng Đôi Có Ban Công', rate: 550000 },
];

const FIRST_NAMES = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Võ', 'Đặng', 'Bùi', 'Đỗ'];
const LAST_NAMES = ['An', 'Bình', 'Châu', 'Dũng', 'Giang', 'Hà', 'Hải', 'Hùng', 'Khánh', 'Linh', 'Minh', 'Nam', 'Phương', 'Quân', 'Thảo', 'Trang', 'Tuấn', 'Vy'];
const OTA_CHANNELS = ['Booking.com', 'Agoda', 'Expedia', 'Traveloka'];

function addDaysISO(baseISO, delta) {
  const ms = Date.parse(`${baseISO}T00:00:00Z`) + delta * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

// Tiny valid JPEG Base64 (~600B) repeated cleanly for load-test guest_documents
const SAMPLE_JPEG_B64 =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

console.log('Step 2: Generating +5,000 guests, +10,000 bookings, +15,000 transactions, +300 guest_documents...');

const t0 = Date.now();
const pendingWrites = [];

// +5,000 Guests
const guestRecords = [];
for (let i = 1; i <= 5000; i++) {
  const id = `load_g_${String(i).padStart(5, '0')}`;
  const fullName = `${FIRST_NAMES[i % FIRST_NAMES.length]} Văn ${LAST_NAMES[(i * 3) % LAST_NAMES.length]} ${i}`;
  const phone = `09${String(10000000 + i).slice(0, 8)}`;
  const isForeign = i % 5 === 0;
  const g = {
    id,
    guestCategory: isForeign ? 'foreigner' : 'vietnamese',
    fullName,
    normalizedName: fullName.toLowerCase(),
    phone,
    normalizedPhone: phone,
    gender: i % 2 === 0 ? 'Nam' : 'Nữ',
    dob: '1992-05-15',
    nationality: isForeign ? 'KR' : 'VN',
    idType: isForeign ? 'visa_passport' : 'cccd',
    idNumber: isForeign ? `P${1000000 + i}` : `079092${String(i).padStart(6, '0')}`,
    totalStays: 1 + (i % 4),
    totalSpent: 1500000,
    createdAt: '2024-01-01T10:00:00.000Z',
    updatedAt: '2026-10-31T10:00:00.000Z',
  };
  guestRecords.push(g);
  pendingWrites.push({ col: 'guests', id, data: g });
}

// +10,000 Bookings (2024-01-01 .. 2026-10-31, including explicit cross-month stays)
const crossMonthAnchors = [
  { ci: '2024-06-20', nights: 20, roomIdx: 0, code: 'LOADCM2406' }, // 2024-06-20 -> 2024-07-10
  { ci: '2024-11-22', nights: 18, roomIdx: 1, code: 'LOADCM2411' }, // 2024-11-22 -> 2024-12-10
  { ci: '2025-05-20', nights: 25, roomIdx: 2, code: 'LOADCM2505' }, // 2025-05-20 -> 2025-06-14
  { ci: '2026-02-20', nights: 16, roomIdx: 3, code: 'LOADCM2602' }, // 2026-02-20 -> 2026-03-08
];

let txSeq = 1;
for (let i = 1; i <= 10000; i++) {
  const id = `load_b_${String(i).padStart(5, '0')}`;
  const isAnchor = i <= crossMonthAnchors.length;
  const anchor = isAnchor ? crossMonthAnchors[i - 1] : null;
  const rm = anchor ? ROOMS[anchor.roomIdx] : ROOMS[i % ROOMS.length];
  const g = guestRecords[i % guestRecords.length];

  // Spread dates uniformly from 2024-01-01 across ~1020 days (up to ~2026-10-17)
  const dayOffset = (i * 1020) / 10000;
  const checkIn = anchor ? anchor.ci : addDaysISO('2024-01-01', Math.floor(dayOffset));
  const nights = anchor ? anchor.nights : 1 + (i % 4);
  const checkOut = addDaysISO(checkIn, nights);
  const dailyRates = Array.from({ length: nights }, (_, k) => ({
    date: addDaysISO(checkIn, k),
    rate: rm.rate,
  }));
  const grossRoomTotal = nights * rm.rate;
  const isCancelled = !isAnchor && i % 10 === 0;
  const isOta = i % 3 === 0;
  const status = isCancelled ? 'cancelled' : 'checked_out';
  const paid = isCancelled ? 0 : grossRoomTotal;
  const bookingCode = anchor ? anchor.code : `LOAD${String(i).padStart(5, '0')}`;

  const bDoc = {
    id,
    bookingCode,
    bookingMode: 'daily',
    checkIn,
    checkOut,
    checkInTime: '14:00',
    checkOutTime: '12:00',
    nights,
    primaryGuestId: g.id,
    primaryGuestName: g.fullName,
    primaryGuestNormalizedName: g.normalizedName,
    primaryGuestPhone: g.phone,
    primaryGuestIdNumber: g.idNumber,
    occupants: [
      {
        occupantId: `occ_${id}`,
        guestId: g.id,
        guestCategory: g.guestCategory,
        fullName: g.fullName,
        phone: g.phone,
        gender: g.gender,
        dob: g.dob,
        nationality: g.nationality,
        idType: g.idType,
        idNumber: g.idNumber,
        asmStatus: 'not_applicable',
        isPrimary: true,
      },
    ],
    occupantCount: 1,
    hasForeigner: g.guestCategory === 'foreigner',
    hasPendingAsm: false,
    hasStayPermitAlert: false,
    isReturningGuest: false,
    source: isOta ? 'ota' : 'walk_in',
    otaChannel: isOta ? OTA_CHANNELS[i % OTA_CHANNELS.length] : null,
    roomId: rm.id,
    roomNumber: rm.num,
    floor: rm.floor,
    roomTypeId: rm.rtId,
    roomTypeName: rm.rtName,
    dailyRates,
    grossRoomTotal,
    otaCommissionAmount: 0,
    netRoomTotal: grossRoomTotal,
    serviceTotal: 0,
    services: [],
    hourlySurcharge: 0,
    depositPaid: 0,
    guestPaid: paid,
    paidAmount: paid,
    balanceDue: 0,
    paymentMethod: isOta ? 'ota_debt' : i % 2 === 0 ? 'bank_transfer' : 'cash',
    otaSettlementStatus: isOta && !isCancelled ? 'settled' : 'not_applicable',
    status,
    createdAt: `${checkIn}T08:00:00.000Z`,
    updatedAt: `${checkOut}T12:00:00.000Z`,
    createdBy: 'load_test_seeder',
  };
  pendingWrites.push({ col: 'bookings', id, data: bDoc });

  // Create 1-2 transactions per non-cancelled booking until we reach 15,000+ transactions
  if (!isCancelled && txSeq <= 15000) {
    const splits = txSeq <= 14998 && i % 2 === 0 ? 2 : 1;
    const partAmt = splits === 2 ? Math.floor(paid / 2) : paid;
    for (let s = 0; s < splits; s++) {
      const txId = `load_tx_${String(txSeq++).padStart(5, '0')}`;
      const amt = s === 1 ? paid - partAmt : partAmt;
      pendingWrites.push({
        col: 'transactions',
        id: txId,
        data: {
          id: txId,
          bookingId: id,
          bookingCode,
          roomNumber: rm.num,
          groupId: null,
          type: 'payment',
          direction: 'in',
          category: 'Thanh toán tiền phòng',
          amount: amt,
          method: s === 0 ? 'bank_transfer' : 'cash',
          date: checkOut,
          status: 'active',
          createdAt: `${checkOut}T12:00:00.000Z`,
          createdByUid: 'load_test_seeder',
          createdByName: 'Load Seeder',
        },
      });
    }
  }
}

// Top up remaining transactions if < 15,000
while (txSeq <= 15000) {
  const txId = `load_tx_${String(txSeq++).padStart(5, '0')}`;
  pendingWrites.push({
    col: 'transactions',
    id: txId,
    data: {
      id: txId,
      bookingId: 'load_b_00001',
      bookingCode: 'LOADCM2406',
      roomNumber: '201',
      groupId: null,
      type: 'expense',
      direction: 'out',
      category: 'Chi phí vận hành',
      amount: 50000,
      method: 'cash',
      date: '2025-06-01',
      status: 'active',
      createdAt: '2025-06-01T10:00:00.000Z',
      createdByUid: 'load_test_seeder',
      createdByName: 'Load Seeder',
    },
  });
}

// +300 guest_documents with Base64
for (let i = 1; i <= 300; i++) {
  const gdId = `load_gd_${String(i).padStart(4, '0')}`;
  const bId = `load_b_${String(i).padStart(5, '0')}`;
  const g = guestRecords[i % guestRecords.length];
  pendingWrites.push({
    col: 'guest_documents',
    id: gdId,
    data: {
      id: gdId,
      guestId: g.id,
      bookingId: bId,
      occupantId: `occ_${bId}`,
      guestName: g.fullName,
      guestCategory: g.guestCategory,
      frontImageBase64: SAMPLE_JPEG_B64,
      backImageBase64: SAMPLE_JPEG_B64,
      entryStampImageBase64: null,
      totalSizeBytes: 1200,
      uploadedAt: '2025-06-01T10:00:00.000Z',
      uploadedBy: 'load_test_seeder',
      isCleaned: false,
    },
  });
}

// Temporarily open accountingLockDate on Emulator to allow seeding 2024-2026 historical transactions
const hcSnap = await fsMod.getDoc(fsMod.doc(db, 'hotel_config', 'main'));
const origLockDate = hcSnap.exists() ? hcSnap.data().accountingLockDate ?? null : null;
await fsMod.setDoc(fsMod.doc(db, 'hotel_config', 'main'), { accountingLockDate: null }, { merge: true });

console.log(`Writing ${pendingWrites.length} documents to Firestore Emulator in batches of 450...`);
for (let i = 0; i < pendingWrites.length; i += 450) {
  const chunk = pendingWrites.slice(i, i + 450);
  const batch = fsMod.writeBatch(db);
  for (const item of chunk) {
    batch.set(fsMod.doc(db, item.col, item.id), item.data);
  }
  await batch.commit();
  if ((i / 450) % 10 === 0) {
    console.log(`  Committed ${Math.min(i + 450, pendingWrites.length)} / ${pendingWrites.length} docs...`);
  }
}

// Restore original accountingLockDate
await fsMod.setDoc(fsMod.doc(db, 'hotel_config', 'main'), { accountingLockDate: origLockDate }, { merge: true });

const bSnap = await fsMod.getCountFromServer(fsMod.collection(db, 'bookings'));
const txSnap = await fsMod.getCountFromServer(fsMod.collection(db, 'transactions'));
const gSnap = await fsMod.getCountFromServer(fsMod.collection(db, 'guests'));
const gdSnap = await fsMod.getCountFromServer(fsMod.collection(db, 'guest_documents'));

console.log(
  'EMULATOR_LOAD_TEST_SEEDED:',
  JSON.stringify({
    elapsedMs: Date.now() - t0,
    bookings: bSnap.data().count,
    transactions: txSnap.data().count,
    guests: gSnap.data().count,
    guest_documents: gdSnap.data().count,
  })
);
process.exit(0);
