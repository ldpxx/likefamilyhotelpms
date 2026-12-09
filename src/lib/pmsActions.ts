import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  signOut as firebaseSignOut,
  updatePassword,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  query,
  runTransaction as fsRunTransaction,
  setDoc as fsSetDoc,
  updateDoc as fsUpdateDoc,
  where,
  writeBatch as fsWriteBatch,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type SetOptions,
  type Transaction as FirestoreTransaction,
  type UpdateData,
  type WriteBatch,
} from 'firebase/firestore';
import { auth, db, getStaffCreatorAuth, usernameToInternalEmail } from './firebase';
import {
  recordBookingTransactionEditToMonthlySummary,
  recordRoomRevenueDeltaToMonthlySummary,
  recordTransactionToMonthlySummary,
  applyExpenseAdjustmentToMonthlySummary,
} from './monthlySummaries';
import {
  applyDeltaOccupancyPlanInBatch,
  applyOccupancyPlanInTransaction,
  buildBookingOccupancyInterval,
  buildMaintenanceOccupancyInterval,
  DEFAULT_CLEANING_BUFFER_MINUTES,
  getAffectedOccupancyDates,
  prepareDeltaOccupancyPlan,
  prepareOccupancyPlanInTransaction,
  type OccupancyReservationRequest,
} from './occupancyService';
import { toVietnamISODate } from './revenueMetrics';
import { stripUndefinedDeep } from './utils';
import { normalizeCountryCode } from './countries';
import { DEFAULT_CUSTOMER_GROUPS, DEFAULT_HOTEL_CONFIG } from './seedData';
import {
  WALK_IN_DEFAULT_GUEST_ID,
  type AuditLog,
  type Booking,
  type BookingGroup,
  type BookingMode,
  type BookingServiceItem,
  type CustomerGroup,
  type DailyRate,
  type Guest,
  type GuestDocument,
  type HousekeepingStatus,
  type Occupant,
  OtaAdjustment,
  OtaPayoutBatch,
  PaymentMethod,
  Room,
  RoomMaintenance,
  type RoomType,
  StaffPermissions,
  StaffRole,
  StaffUser,
  Transaction,
  TransactionType,
} from '../types/pms';
import {
  buildDailyRates,
  computeOccupantFlags,
  getBookingFinancialSummary,
  diffDays,
  formatDateVN,
  generateCode,
  generateId,
  getDefaultPermissionsForRole,
  normalizePhone,
  normalizeVietnamese,
  sumDailyRates,
  todayISO,
} from './utils';
import { estimateBase64Bytes } from './imageCompression';
import { buildBookingSearchTokens, buildGuestSearchTokens } from './searchTokens';

export interface ActorInfo {
  uid: string;
  name: string;
}

/** Recursively removes `undefined` properties/items while preserving Firestore Timestamp/FieldValue sentinels. */
const stripUndefined = stripUndefinedDeep;

function setDoc<T extends DocumentData>(
  reference: DocumentReference<T>,
  data: T,
  options?: SetOptions
): Promise<void> {
  const clean = stripUndefinedDeep(data);
  return options ? fsSetDoc(reference, clean, options) : fsSetDoc(reference, clean);
}

function updateDoc<T extends DocumentData>(
  reference: DocumentReference<T>,
  data: UpdateData<T>
): Promise<void> {
  return fsUpdateDoc(reference, stripUndefinedDeep(data) as UpdateData<T>);
}

function writeBatch(firestore: Firestore): WriteBatch {
  const batch = fsWriteBatch(firestore);
  const origSet = batch.set.bind(batch);
  const origUpdate = batch.update.bind(batch);
  batch.set = ((ref: DocumentReference<DocumentData>, data: DocumentData, options?: SetOptions) => {
    const clean = stripUndefinedDeep(data);
    return options ? origSet(ref, clean, options) : origSet(ref, clean);
  }) as WriteBatch['set'];
  batch.update = ((ref: DocumentReference<DocumentData>, data: UpdateData<DocumentData>) =>
    origUpdate(ref, stripUndefinedDeep(data))) as WriteBatch['update'];
  return batch;
}

function runTransaction<T>(
  firestore: Firestore,
  updateFunction: (transaction: FirestoreTransaction) => Promise<T>
): Promise<T> {
  return fsRunTransaction(firestore, (tx) => {
    const origSet = tx.set.bind(tx);
    const origUpdate = tx.update.bind(tx);
    tx.set = ((ref: DocumentReference<DocumentData>, data: DocumentData, options?: SetOptions) => {
      const clean = stripUndefinedDeep(data);
      return options ? origSet(ref, clean, options) : origSet(ref, clean);
    }) as FirestoreTransaction['set'];
    tx.update = ((ref: DocumentReference<DocumentData>, data: UpdateData<DocumentData>) =>
      origUpdate(ref, stripUndefinedDeep(data))) as FirestoreTransaction['update'];
    return updateFunction(tx);
  });
}

export const SPARK_QUOTA_FRIENDLY_MESSAGE =
  'Hệ thống đã chạm giới hạn lượt đọc/ghi miễn phí trong ngày của Firebase Spark (tự động reset lúc 14:00 chiều). Vui lòng thử lại sau 14:00 hoặc kiểm tra Firebase Usage.';

export function isFirebaseQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '').toLowerCase();
  const msg = String((err as { message?: unknown }).message || '').toLowerCase();
  return (
    code.includes('resource-exhausted') ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota exceeded')
  );
}

export function formatFirestoreErrorMessage(err: unknown, fallback: string): string {
  if (isFirebaseQuotaError(err)) return SPARK_QUOTA_FRIENDLY_MESSAGE;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function buildAuditLogEntry(params: {
  actionType: string;
  targetId: string;
  targetLabel: string;
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  relatedTransactionIds?: string[];
  reason: string;
  actor: ActorInfo;
}): AuditLog {
  const id = generateId('log');
  return {
    id,
    actionType: params.actionType,
    targetId: params.targetId,
    targetLabel: params.targetLabel,
    previousState: params.previousState ?? null,
    newState: params.newState ?? null,
    before_snapshot: params.previousState ?? null,
    after_snapshot: params.newState ?? null,
    relatedTransactionIds: params.relatedTransactionIds || [],
    reason: params.reason,
    userId: params.actor.uid,
    userName: params.actor.name,
    performedByUid: params.actor.uid,
    performedByName: params.actor.name,
    timestamp: new Date().toISOString(),
  };
}

export async function writeAuditLog(params: {
  actionType: string;
  targetId: string;
  targetLabel: string;
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  relatedTransactionIds?: string[];
  reason: string;
  actor: ActorInfo;
}): Promise<void> {
  const log = buildAuditLogEntry(params);
  await setDoc(doc(db, 'audit_logs', log.id), log);
}

/**
 * 3-Layer Repeat Guest Auto-Matching:
 * 1. Exact ID / Passport / Visa Number
 * 2. Normalized Phone Number
 * 3. Normalized Vietnamese Full Name
 */
/**
 * Returns true if the guest payload represents an anonymous walk-in ("Khách lẻ" or blank name)
 * with NO phone number and NO ID/Passport/Visa number.
 * Per business rule, all such stays MUST consolidate into the single system profile WALK_IN_DEFAULT.
 */
export function isAnonymousWalkInGuest(input: {
  fullName?: string | null;
  phone?: string | null;
  idNumber?: string | null;
  visaNumber?: string | null;
}): boolean {
  const normName = normalizeVietnamese(input.fullName || '');
  const hasPhone = normalizePhone(input.phone || '').length > 0;
  const hasId = Boolean((input.idNumber || '').trim() || (input.visaNumber || '').trim());
  const isGenericWalkInName = !normName || normName === 'khach le';
  return isGenericWalkInName && !hasPhone && !hasId;
}

export function findMatchingGuests(
  guests: Guest[],
  queryParams: { idNumber?: string; phone?: string; fullName?: string }
): Guest[] {
  const cleanId = (queryParams.idNumber || '').trim().toLowerCase();
  const cleanPhone = normalizePhone(queryParams.phone);
  const cleanName = normalizeVietnamese(queryParams.fullName);

  if (!cleanId && !cleanPhone && cleanName.length < 2) return [];

  const scored: Array<{ guest: Guest; score: number }> = [];
  for (const g of guests) {
    // Never auto-suggest the system consolidated "Khách lẻ" profile as a returning guest match
    if (g.id === WALK_IN_DEFAULT_GUEST_ID || g.isSystemDefault || isAnonymousWalkInGuest(g)) {
      continue;
    }
    let score = 0;
    if (cleanId && cleanId.length >= 4) {
      if (g.idNumber && g.idNumber.toLowerCase().includes(cleanId)) {
        score += g.idNumber.toLowerCase() === cleanId ? 100 : 60;
      }
      if (g.visaNumber && g.visaNumber.toLowerCase().includes(cleanId)) {
        score += g.visaNumber.toLowerCase() === cleanId ? 90 : 50;
      }
    }
    if (cleanPhone && cleanPhone.length >= 4 && g.normalizedPhone) {
      if (g.normalizedPhone === cleanPhone) score += 85;
      else if (g.normalizedPhone.includes(cleanPhone)) score += 45;
    }
    if (cleanName && cleanName.length >= 2) {
      if (g.normalizedName === cleanName) score += 55;
      else if (g.normalizedName.includes(cleanName)) score += 25;
    }
    if (score > 0) scored.push({ guest: g, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.guest.totalStays || 0) - (a.guest.totalStays || 0));
  return scored.slice(0, 6).map((s) => s.guest);
}

export async function upsertGuestProfile(
  input: Partial<Guest> & { fullName: string },
  existingGuests?: Guest[],
  incrementStay = false
): Promise<{ guestId: string; isReturning: boolean; stayCount: number }> {
  const now = new Date().toISOString();

  // Rule 1: Anonymous "Khách lẻ" (blank or "Khách lẻ" + no phone + no ID/passport) -> ALWAYS consolidate into WALK_IN_DEFAULT
  if (isAnonymousWalkInGuest(input)) {
    const walkInRef = doc(db, 'guests', WALK_IN_DEFAULT_GUEST_ID);
    const cachedWalkIn = existingGuests?.find((g) => g.id === WALK_IN_DEFAULT_GUEST_ID);
    let existingWalkIn: Guest | undefined = cachedWalkIn;
    if (!existingWalkIn) {
      const snap = await getDoc(walkInRef).catch(() => null);
      if (snap && snap.exists()) existingWalkIn = snap.data() as Guest;
    }
    const prevStays = existingWalkIn?.totalStays || 0;
    const nextStays = incrementStay ? prevStays + 1 : Math.max(prevStays, 0);

    const walkInPayload: Guest = {
      id: WALK_IN_DEFAULT_GUEST_ID,
      guestCategory: 'vietnamese',
      fullName: 'Khách lẻ',
      normalizedName: 'khach le',
      phone: '',
      normalizedPhone: '',
      gender: '',
      dob: '',
      nationality: 'VN',
      idType: 'cccd',
      idNumber: '',
      visaNumber: '',
      idIssueDate: '',
      address: '',
      entryDate: '',
      stayPermitExpiryDate: '',
      latestDocumentId: null,
      preferences: existingWalkIn?.preferences || '',
      isSystemDefault: true,
      customerGroupId:
        input.customerGroupId !== undefined
          ? input.customerGroupId
          : existingWalkIn?.customerGroupId ?? null,
      totalStays: nextStays,
      totalSpent: existingWalkIn?.totalSpent || 0,
      lastVisitDate: todayISO(),
      createdAt: existingWalkIn?.createdAt || now,
      updatedAt: now,
    };
    await setDoc(walkInRef, walkInPayload, { merge: true });
    return {
      guestId: WALK_IN_DEFAULT_GUEST_ID,
      isReturning: false,
      stayCount: nextStays,
    };
  }

  const normName = normalizeVietnamese(input.fullName);
  const normPhone = normalizePhone(input.phone);

  let matched: Guest | undefined;
  if (input.id && input.id !== WALK_IN_DEFAULT_GUEST_ID) {
    matched = existingGuests?.find((g) => g.id === input.id);
  }
  if (!matched && existingGuests && existingGuests.length > 0) {
    const matches = findMatchingGuests(existingGuests, {
      idNumber: input.idNumber,
      phone: input.phone,
      fullName: input.fullName,
    });
    if (
      matches[0] &&
      ((input.idNumber &&
        matches[0].idNumber?.toLowerCase() === input.idNumber.trim().toLowerCase()) ||
        (normPhone.length >= 9 && matches[0].normalizedPhone === normPhone))
    ) {
      matched = matches[0];
    }
  }

  const guestId =
    matched?.id ||
    (input.id && input.id !== WALK_IN_DEFAULT_GUEST_ID ? input.id : generateId('guest'));
  const category = input.guestCategory || matched?.guestCategory || 'vietnamese';
  const prevStays = matched?.totalStays || 0;
  const nextStays = incrementStay ? prevStays + 1 : Math.max(prevStays, 0);

  const payload: Guest = {
    id: guestId,
    guestCategory: category,
    fullName: input.fullName.trim(),
    normalizedName: normName,
    phone: input.phone?.trim() || matched?.phone || '',
    normalizedPhone: normPhone || matched?.normalizedPhone || '',
    gender: input.gender || matched?.gender || '',
    dob: input.dob || matched?.dob || '',
    nationality:
      normalizeCountryCode(input.nationality || matched?.nationality) ||
      (category === 'vietnamese' ? 'VN' : ''),
    idType: input.idType || (category === 'vietnamese' ? 'cccd' : 'visa_passport'),
    idNumber: input.idNumber?.trim() || matched?.idNumber || '',
    visaNumber: input.visaNumber?.trim() || matched?.visaNumber || '',
    idIssueDate: input.idIssueDate || matched?.idIssueDate || '',
    address: input.address || matched?.address || '',
    entryDate: input.entryDate || matched?.entryDate || '',
    stayPermitExpiryDate: input.stayPermitExpiryDate || matched?.stayPermitExpiryDate || '',
    latestDocumentId: input.latestDocumentId ?? matched?.latestDocumentId ?? null,
    preferences: input.preferences ?? matched?.preferences ?? '',
    isSystemDefault: false,
    customerGroupId:
      input.customerGroupId !== undefined ? input.customerGroupId : matched?.customerGroupId ?? null,
    totalStays: nextStays,
    totalSpent: matched?.totalSpent || 0,
    lastVisitDate: matched?.lastVisitDate || todayISO(),
    searchTokens: buildGuestSearchTokens({
      fullName: input.fullName.trim(),
      phone: input.phone?.trim() || matched?.phone || '',
      idNumber: input.idNumber?.trim() || matched?.idNumber || '',
    }),
    createdAt: matched?.createdAt || now,
    updatedAt: now,
  };

  await setDoc(doc(db, 'guests', guestId), payload, { merge: true });
  return {
    guestId,
    isReturning: Boolean(matched),
    stayCount: matched ? prevStays + 1 : 1,
  };
}

/**
 * Consolidates all legacy duplicate anonymous "Khách lẻ" guest docs into WALK_IN_DEFAULT,
 * re-linking every booking (primaryGuestId & occupants[].guestId), recomputing totalStays & lastVisitDate,
 * and deleting the redundant duplicate docs.
 */
export async function mergeDuplicateWalkInGuests(
  guests: Guest[],
  bookings: Booking[],
  actor: ActorInfo
): Promise<{
  mergedGuestCount: number;
  updatedBookingCount: number;
  walkInTotalStays: number;
  walkInLastVisitDate: string;
}> {
  const now = new Date().toISOString();
  const duplicateGuests = guests.filter(
    (g) => g.id !== WALK_IN_DEFAULT_GUEST_ID && isAnonymousWalkInGuest(g)
  );
  const dupIdSet = new Set(duplicateGuests.map((g) => g.id));

  // Find bookings referencing any duplicate walk-in guest OR whose primary guest is anonymous walk-in not yet linked to WALK_IN_DEFAULT
  const bookingsToUpdate: Booking[] = [];
  for (const b of bookings) {
    const primaryIsDup = dupIdSet.has(b.primaryGuestId);
    const primaryIsAnonymous =
      b.primaryGuestId !== WALK_IN_DEFAULT_GUEST_ID &&
      isAnonymousWalkInGuest({
        fullName: b.primaryGuestName,
        phone: b.primaryGuestPhone,
        idNumber: b.primaryGuestIdNumber,
      });
    const hasDupOcc = (b.occupants || []).some((o) => dupIdSet.has(o.guestId));
    if (primaryIsDup || primaryIsAnonymous || hasDupOcc) {
      bookingsToUpdate.push(b);
    }
  }

  // Recompute totalStays & latest lastVisitDate across all bookings now linked to WALK_IN_DEFAULT
  const updatedBookingIdSet = new Set(bookingsToUpdate.map((b) => b.id));
  const walkInLinkedBookings = bookings.filter((b) => {
    const linked = b.primaryGuestId === WALK_IN_DEFAULT_GUEST_ID || updatedBookingIdSet.has(b.id);
    if (!linked) return false;
    return b.status !== 'cancelled' && b.status !== 'no_show' && !b.voidCheckedOutAt;
  });

  const existingWalkIn = guests.find((g) => g.id === WALK_IN_DEFAULT_GUEST_ID);
  const latestDates: string[] = [];
  if (existingWalkIn?.lastVisitDate) latestDates.push(existingWalkIn.lastVisitDate);
  for (const d of duplicateGuests) {
    if (d.lastVisitDate) latestDates.push(d.lastVisitDate);
  }
  for (const b of walkInLinkedBookings) {
    if (b.checkIn) latestDates.push(b.checkIn);
  }
  latestDates.sort();
  const walkInLastVisitDate = latestDates.length > 0 ? latestDates[latestDates.length - 1] : todayISO();
  const walkInTotalStays = walkInLinkedBookings.length;
  const walkInTotalSpent = walkInLinkedBookings.reduce(
    (sum, b) => sum + (b.grossRoomTotal || 0) + (b.serviceTotal || 0) + (b.hourlySurcharge || 0),
    0
  );

  // Batch write: upsert WALK_IN_DEFAULT + re-link bookings + delete duplicate docs
  type Op =
    | { kind: 'set'; col: string; id: string; data: Record<string, unknown>; merge?: boolean }
    | { kind: 'update'; col: string; id: string; data: UpdateData<DocumentData> }
    | { kind: 'delete'; col: string; id: string };

  const ops: Op[] = [
    {
      kind: 'set',
      col: 'guests',
      id: WALK_IN_DEFAULT_GUEST_ID,
      data: {
        id: WALK_IN_DEFAULT_GUEST_ID,
        guestCategory: 'vietnamese',
        fullName: 'Khách lẻ',
        normalizedName: 'khach le',
        phone: '',
        normalizedPhone: '',
        gender: '',
        dob: '',
        nationality: 'VN',
        idType: 'cccd',
        idNumber: '',
        visaNumber: '',
        idIssueDate: '',
        address: '',
        entryDate: '',
        stayPermitExpiryDate: '',
        latestDocumentId: null,
        preferences: existingWalkIn?.preferences || '',
        isSystemDefault: true,
        customerGroupId: existingWalkIn?.customerGroupId ?? null,
        totalStays: walkInTotalStays,
        totalSpent: walkInTotalSpent,
        lastVisitDate: walkInLastVisitDate,
        createdAt: existingWalkIn?.createdAt || now,
        updatedAt: now,
      },
      merge: true,
    },
  ];

  for (const b of bookingsToUpdate) {
    const shouldRelinkPrimary =
      dupIdSet.has(b.primaryGuestId) ||
      isAnonymousWalkInGuest({
        fullName: b.primaryGuestName,
        phone: b.primaryGuestPhone,
        idNumber: b.primaryGuestIdNumber,
      });
    const nextOccupants = (b.occupants || []).map((o) =>
      dupIdSet.has(o.guestId) || (shouldRelinkPrimary && o.isPrimary)
        ? { ...o, guestId: WALK_IN_DEFAULT_GUEST_ID, fullName: o.fullName?.trim() || 'Khách lẻ' }
        : o
    );
    ops.push({
      kind: 'update',
      col: 'bookings',
      id: b.id,
      data: {
        ...(shouldRelinkPrimary
          ? {
            primaryGuestId: WALK_IN_DEFAULT_GUEST_ID,
            primaryGuestName: 'Khách lẻ',
            primaryGuestNormalizedName: 'khach le',
          }
          : {}),
        occupants: nextOccupants,
        updatedAt: now,
      },
    });
  }

  for (const dup of duplicateGuests) {
    ops.push({ kind: 'delete', col: 'guests', id: dup.id });
  }

  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) {
      const ref = doc(db, op.col, op.id);
      if (op.kind === 'set') batch.set(ref, op.data, { merge: op.merge !== false });
      else if (op.kind === 'update') batch.update(ref, op.data);
      else batch.delete(ref);
    }
    await batch.commit();
  }

  await writeAuditLog({
    actionType: 'update_booking',
    targetId: WALK_IN_DEFAULT_GUEST_ID,
    targetLabel: `Gộp ${duplicateGuests.length} hồ sơ Khách lẻ trùng → WALK_IN_DEFAULT`,
    newState: {
      mergedGuestCount: duplicateGuests.length,
      updatedBookingCount: bookingsToUpdate.length,
      walkInTotalStays,
      walkInLastVisitDate,
    },
    reason: 'Dọn dẹp & gộp hồ sơ Khách lẻ vô danh trùng lặp thành 1 hồ sơ hệ thống duy nhất',
    actor,
  }).catch(() => { });

  return {
    mergedGuestCount: duplicateGuests.length,
    updatedBookingCount: bookingsToUpdate.length,
    walkInTotalStays,
    walkInLastVisitDate,
  };
}

/**
 * Ensures the 5 default manual Customer Groups exist in `customer_groups` (idempotent).
 */
export async function ensureDefaultCustomerGroups(): Promise<void> {
  const existing = await getDocs(collection(db, 'customer_groups'));
  if (!existing.empty) return;
  const now = new Date().toISOString();
  const batch = writeBatch(db);
  for (const grp of DEFAULT_CUSTOMER_GROUPS) {
    batch.set(doc(db, 'customer_groups', grp.id), { ...grp, createdAt: now, updatedAt: now }, { merge: true });
  }
  await batch.commit();
}

export async function saveCustomerGroup(
  input: { id?: string; name: string; color: string; sortOrder?: number },
  actor: ActorInfo
): Promise<CustomerGroup> {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error('Vui lòng nhập tên nhóm khách hàng');
  const now = new Date().toISOString();
  const id = input.id || generateId('cg');
  const payload: CustomerGroup = {
    id,
    name: cleanName,
    color: input.color || '#0F5132',
    sortOrder: input.sortOrder ?? Date.now(),
    createdAt: now,
    updatedAt: now,
  };
  await setDoc(doc(db, 'customer_groups', id), payload, { merge: true });
  await writeAuditLog({
    actionType: 'update_booking',
    targetId: id,
    targetLabel: `Nhóm khách: ${cleanName}`,
    newState: { name: cleanName, color: payload.color },
    reason: input.id ? 'Cập nhật nhóm khách hàng' : 'Thêm nhóm khách hàng mới',
    actor,
  }).catch(() => { });
  return payload;
}

export async function deleteCustomerGroup(
  groupId: string,
  guests: Guest[],
  actor: ActorInfo
): Promise<void> {
  const affected = guests.filter((g) => g.customerGroupId === groupId);
  const now = new Date().toISOString();
  const batch = writeBatch(db);
  batch.delete(doc(db, 'customer_groups', groupId));
  for (const g of affected) {
    batch.update(doc(db, 'guests', g.id), { customerGroupId: null, updatedAt: now });
  }
  await batch.commit();
  await writeAuditLog({
    actionType: 'update_booking',
    targetId: groupId,
    targetLabel: `Xóa nhóm khách (${groupId})`,
    newState: { clearedGuests: affected.length },
    reason: 'Xóa nhóm khách hàng khỏi danh mục',
    actor,
  }).catch(() => { });
}

export async function assignGuestCustomerGroup(
  guestId: string,
  customerGroupId: string | null
): Promise<void> {
  await updateDoc(doc(db, 'guests', guestId), {
    customerGroupId: customerGroupId || null,
    updatedAt: new Date().toISOString(),
  });
}

export async function updateBookingNote(
  booking: Booking,
  nextNote: string,
  actor: ActorInfo
): Promise<void> {
  const trimmed = nextNote.trim();
  const now = new Date().toISOString();
  await updateDoc(doc(db, 'bookings', booking.id), {
    note: trimmed,
    updatedAt: now,
  });
  await writeAuditLog({
    actionType: 'update_booking',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${booking.roomNumber})`,
    previousState: { note: booking.note || '' },
    newState: { note: trimmed },
    reason: 'Cập nhật ghi chú đặt phòng',
    actor,
  }).catch(() => { });
}

export async function saveGuestDocumentImages(params: {
  documentId?: string | null;
  guestId: string;
  bookingId: string;
  occupantId: string;
  guestName: string;
  guestCategory: 'vietnamese' | 'foreigner';
  frontImageBase64?: string | null;
  backImageBase64?: string | null;
  entryStampImageBase64?: string | null;
  actor: ActorInfo;
}): Promise<GuestDocument> {
  const id = params.documentId || generateId('gdoc');
  const totalSizeBytes =
    estimateBase64Bytes(params.frontImageBase64) +
    estimateBase64Bytes(params.backImageBase64) +
    estimateBase64Bytes(params.entryStampImageBase64);

  if (totalSizeBytes > 850 * 1024) {
    throw new Error(
      'Tổng dung lượng ảnh trong 1 hồ sơ vượt ngưỡng an toàn (850KB). Vui lòng tải lại ảnh đã nén.'
    );
  }

  const docPayload: GuestDocument = {
    id,
    guestId: params.guestId,
    bookingId: params.bookingId,
    occupantId: params.occupantId,
    guestName: params.guestName,
    guestCategory: params.guestCategory,
    frontImageBase64: params.frontImageBase64 ?? null,
    backImageBase64: params.backImageBase64 ?? null,
    entryStampImageBase64: params.entryStampImageBase64 ?? null,
    totalSizeBytes,
    uploadedAt: new Date().toISOString(),
    uploadedBy: params.actor.name,
    isCleaned: false,
    cleanedAt: null,
    cleanedBy: null,
  };

  await setDoc(doc(db, 'guest_documents', id), docPayload, { merge: true });
  await updateDoc(doc(db, 'guests', params.guestId), {
    latestDocumentId: id,
    updatedAt: new Date().toISOString(),
  }).catch(() => { });

  return docPayload;
}

export async function getGuestDocument(documentId: string): Promise<GuestDocument | null> {
  const snap = await getDoc(doc(db, 'guest_documents', documentId));
  return snap.exists() ? (snap.data() as GuestDocument) : null;
}

export interface CreateBookingPayload {
  room: Room;
  bookingMode: BookingMode;
  hourlyHours?: number;
  hourlyRoomTotal?: number;
  checkInTime?: string;
  checkOutTime?: string;
  checkIn: string;
  checkOut: string;
  guestName: string;
  guestPhone: string;
  guestCategory: 'vietnamese' | 'foreigner';
  guestIdNumber?: string;
  guestNationality?: string;
  guestGender?: string;
  guestAddress?: string;
  guestDob?: string;
  guestIdIssueDate?: string;
  existingGuestId?: string;
  source: Booking['source'];
  sourceLabel?: string;
  otaChannel?: string | null;
  otaBookingRef?: string | null;
  selectedPriceTierId?: string | null;
  dailyRates: DailyRate[];
  paymentMethod: PaymentMethod;
  depositPaid: number;
  depositMethod: PaymentMethod;
  note?: string;
  groupId?: string | null;
  groupName?: string | null;
  checkInImmediately?: boolean;
  accountingLockDate?: string | null;
}

export async function createBooking(
  payload: CreateBookingPayload,
  existingGuests: Guest[],
  actor: ActorInfo
): Promise<Booking> {
  const now = new Date().toISOString();
  const isWalkInAnon = isAnonymousWalkInGuest({
    fullName: payload.guestName,
    phone: payload.guestPhone,
    idNumber: payload.guestIdNumber,
  });
  const effectiveGuestName = isWalkInAnon ? 'Khách lẻ' : payload.guestName.trim();

  const { guestId, stayCount } = await upsertGuestProfile(
    {
      id: isWalkInAnon ? WALK_IN_DEFAULT_GUEST_ID : payload.existingGuestId,
      fullName: effectiveGuestName,
      phone: payload.guestPhone,
      guestCategory: payload.guestCategory,
      idNumber: payload.guestIdNumber,
      nationality: payload.guestNationality,
      gender: payload.guestGender,
      address: payload.guestAddress,
      dob: payload.guestDob,
      idIssueDate: payload.guestIdIssueDate,
    },
    existingGuests,
    isWalkInAnon
  );

  const isHourly = payload.bookingMode === 'hourly';
  const nights = isHourly ? 0 : Math.max(1, diffDays(payload.checkIn, payload.checkOut));
  const roomTotal = isHourly
    ? Math.max(0, Math.round(payload.hourlyRoomTotal || 0))
    : sumDailyRates(payload.dailyRates);

  // v1.1.0: Simplified OTA pricing — receptionist enters direct net receivable amount; no commission math
  const grossRoomTotal = roomTotal;
  const otaCommissionAmount = 0;
  const netRoomTotal = roomTotal;

  const primaryOccupant: Occupant = {
    occupantId: generateId('occ'),
    guestId,
    guestCategory: payload.guestCategory,
    fullName: payload.guestName.trim(),
    phone: payload.guestPhone.trim(),
    gender: payload.guestGender || '',
    dob: payload.guestDob || '',
    nationality:
      normalizeCountryCode(payload.guestNationality) ||
      (payload.guestCategory === 'vietnamese' ? 'VN' : ''),
    idType: payload.guestCategory === 'vietnamese' ? 'cccd' : 'visa_passport',
    idNumber: payload.guestIdNumber?.trim() || '',
    idIssueDate: payload.guestIdIssueDate || '',
    address: payload.guestAddress || '',
    asmStatus: payload.guestCategory === 'foreigner' ? 'pending_asm' : 'not_applicable',
    isPrimary: true,
  };

  const flags = computeOccupantFlags([primaryOccupant], payload.checkOut);
  const bookingId = generateId('bkg');
  const bookingCode = generateCode(isHourly ? 'HR' : 'LF');
  const initialStatus: Booking['status'] = payload.checkInImmediately ? 'in_house' : 'reserved';
  const isOtaDebt = payload.source === 'ota' || payload.paymentMethod === 'ota_debt';

  const booking: Booking = {
    id: bookingId,
    bookingCode,
    bookingMode: payload.bookingMode,
    hourlyHours: isHourly ? Math.max(1, payload.hourlyHours || 1) : undefined,
    checkInTime: isHourly ? payload.checkInTime || '14:00' : undefined,
    checkOutTime: isHourly ? payload.checkOutTime || '16:00' : undefined,
    bookingChainId: null,
    chainSequence: 1,
    mergedIntoBookingId: null,
    mergedFromBookingIds: [],
    groupId: payload.groupId || null,
    groupName: payload.groupName || null,
    checkIn: payload.checkIn,
    checkOut: isHourly ? payload.checkIn : payload.checkOut,
    actualCheckInAt: payload.checkInImmediately ? now : null,
    actualCheckOutAt: null,
    primaryGuestId: guestId,
    primaryGuestName: effectiveGuestName,
    primaryGuestNormalizedName: normalizeVietnamese(effectiveGuestName),
    primaryGuestPhone: payload.guestPhone.trim(),
    primaryGuestIdNumber: payload.guestIdNumber?.trim() || '',
    occupants: [primaryOccupant],
    ...flags,
    isReturningGuest: false,
    guestStayCount: stayCount,
    source: payload.source,
    sourceLabel: payload.sourceLabel || undefined,
    otaChannel: payload.source === 'ota' ? payload.otaChannel || payload.sourceLabel || 'OTA' : null,
    otaBookingRef: payload.source === 'ota' ? payload.otaBookingRef || '' : null,
    roomId: payload.room.id,
    roomNumber: payload.room.roomNumber,
    floor: payload.room.floor,
    roomTypeId: payload.room.roomTypeId,
    roomTypeName: payload.room.roomTypeName,
    selectedPriceTierId: payload.selectedPriceTierId || null,
    dailyRates: isHourly ? [{ date: payload.checkIn, rate: roomTotal }] : payload.dailyRates,
    nights,
    grossRoomTotal,
    otaCommissionAmount,
    netRoomTotal,
    serviceTotal: 0,
    services: [],
    hourlySurcharge: 0,
    hourlySurchargeNote: '',
    depositPaid: Math.max(0, Math.round(payload.depositPaid || 0)),
    guestPaid: 0,
    paymentMethod: payload.paymentMethod,
    otaSettlementStatus: isOtaDebt ? 'unsettled' : 'not_applicable',
    payoutBatchId: null,
    status: initialStatus,
    note: payload.note?.trim() || '',
    searchTokens: buildBookingSearchTokens({
      bookingCode,
      roomNumber: payload.room.roomNumber,
      primaryGuestName: effectiveGuestName,
      primaryGuestPhone: payload.guestPhone?.trim() || '',
      primaryGuestIdNumber: payload.guestIdNumber?.trim() || '',
      otaBookingRef: payload.source === 'ota' ? payload.otaBookingRef || '' : null,
      occupants: [primaryOccupant],
    }),
    lastActionSnapshot: null,
    createdAt: now,
    updatedAt: now,
    createdBy: actor.name,
  };

  if (booking.depositPaid > 0 && payload.depositMethod !== 'ota_debt') {
    assertPeriodOpen(todayISO(), payload.accountingLockDate);
  }

  // v2.2.2 BUG-02: Atomic room_occupancy reservation inside runTransaction() (Phương án A + 5-min cleaning buffer)
  const occInterval = buildBookingOccupancyInterval(
    booking,
    '14:00',
    '12:00',
    DEFAULT_CLEANING_BUFFER_MINUTES,
    now
  );

  await runTransaction(db, async (tx) => {
    const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
      reserve: [{ roomId: payload.room.id, roomNumber: payload.room.roomNumber, interval: occInterval }],
    });

    applyOccupancyPlanInTransaction(tx, db, occPlan);
    tx.set(doc(db, 'bookings', bookingId), stripUndefined(booking));

    if (payload.checkInImmediately) {
      tx.update(doc(db, 'rooms', payload.room.id), { currentBookingId: bookingId });
    }

    if (booking.depositPaid > 0 && payload.depositMethod !== 'ota_debt') {
      const depDate = todayISO();
      const txId = generateId('tx');
      const depTx: Transaction = {
        id: txId,
        bookingId,
        bookingCode,
        roomNumber: payload.room.roomNumber,
        groupId: payload.groupId || null,
        type: 'deposit',
        direction: 'in',
        category: 'Tiền đặt cọc phòng',
        amount: booking.depositPaid,
        method: payload.depositMethod,
        date: depDate,
        status: 'active',
        createdAt: now,
        createdByUid: actor.uid,
        createdByName: actor.name,
        note: `Đặt cọc đơn ${bookingCode} - P.${payload.room.roomNumber}`,
      };
      tx.set(doc(db, 'transactions', txId), depTx);
    }
  });
  await writeAuditLog({
    actionType: payload.checkInImmediately ? 'create_and_check_in' : 'create_booking',
    targetId: bookingId,
    targetLabel: `${bookingCode} (P.${payload.room.roomNumber}${isHourly ? ` - ${booking.hourlyHours}h` : ''})`,
    newState: {
      bookingMode: payload.bookingMode,
      status: initialStatus,
      grossRoomTotal,
      depositPaid: booking.depositPaid,
      paymentMethod: payload.paymentMethod,
    },
    reason: isHourly ? 'Tạo đặt phòng theo giờ' : 'Tạo đặt phòng mới',
    actor,
  });

  return booking;
}

export interface CreateGroupBookingPayload {
  groupName: string;
  leaderName: string;
  leaderPhone: string;
  guestCategory: 'vietnamese' | 'foreigner';
  source?: Booking['source'];
  sourceLabel?: string;
  otaChannel?: string | null;
  billingMode: 'master' | 'split';
  depositAmount: number;
  depositMethod: PaymentMethod;
  accountingLockDate?: string | null;
  note?: string;
  roomItems: Array<{
    room: Room;
    checkIn: string;
    checkOut: string;
    dailyRates: DailyRate[];
    selectedPriceTierId?: string | null;
  }>;
}

export async function createGroupBooking(
  payload: CreateGroupBookingPayload,
  existingGuests: Guest[],
  actor: ActorInfo
): Promise<{ group: BookingGroup; bookings: Booking[] }> {
  const now = new Date().toISOString();
  const { guestId } = await upsertGuestProfile(
    {
      fullName: payload.leaderName,
      phone: payload.leaderPhone,
      guestCategory: payload.guestCategory,
    },
    existingGuests,
    false
  );

  const groupId = generateId('grp');
  const groupCode = generateCode('GRP');
  const group: BookingGroup = {
    id: groupId,
    groupCode,
    groupName: payload.groupName.trim() || `Đoàn ${payload.leaderName.trim()}`,
    leaderGuestId: guestId,
    leaderName: payload.leaderName.trim(),
    leaderPhone: payload.leaderPhone.trim(),
    depositAmount: Math.max(0, Math.round(payload.depositAmount || 0)),
    billingMode: payload.billingMode,
    status: 'active',
    note: payload.note?.trim() || '',
    createdAt: now,
    createdBy: actor.name,
  };

  if (group.depositAmount > 0 && payload.depositMethod !== 'ota_debt') {
    assertPeriodOpen(todayISO(), payload.accountingLockDate);
  }

  // v2.2.2 BUG-02: Atomic all-or-nothing group reservation inside ONE runTransaction()
  const createdBookings: Booking[] = [];
  const reserveReqs: OccupancyReservationRequest[] = [];
  const isOtaDebt = payload.source === 'ota' || payload.depositMethod === 'ota_debt';

  for (let i = 0; i < payload.roomItems.length; i++) {
    const item = payload.roomItems[i];
    const roomDeposit = i === 0 ? group.depositAmount : 0;
    const bookingId = generateId('bkg');
    const bookingCode = generateCode('LF');
    const nights = Math.max(1, diffDays(item.checkIn, item.checkOut));
    const roomTotal = sumDailyRates(item.dailyRates);
    const primaryOccupant: Occupant = {
      occupantId: generateId('occ'),
      guestId,
      guestCategory: payload.guestCategory,
      fullName: payload.leaderName.trim(),
      phone: payload.leaderPhone.trim(),
      gender: '',
      dob: '',
      nationality: payload.guestCategory === 'vietnamese' ? 'VN' : '',
      idType: payload.guestCategory === 'vietnamese' ? 'cccd' : 'visa_passport',
      idNumber: '',
      idIssueDate: '',
      address: '',
      asmStatus: payload.guestCategory === 'foreigner' ? 'pending_asm' : 'not_applicable',
      isPrimary: true,
    };
    const flags = computeOccupantFlags([primaryOccupant], item.checkOut);
    const b: Booking = {
      id: bookingId,
      bookingCode,
      bookingMode: 'daily',
      bookingChainId: null,
      chainSequence: 1,
      mergedIntoBookingId: null,
      mergedFromBookingIds: [],
      groupId,
      groupName: group.groupName,
      checkIn: item.checkIn,
      checkOut: item.checkOut,
      actualCheckInAt: null,
      actualCheckOutAt: null,
      primaryGuestId: guestId,
      primaryGuestName: payload.leaderName.trim(),
      primaryGuestNormalizedName: normalizeVietnamese(payload.leaderName),
      primaryGuestPhone: payload.leaderPhone.trim(),
      primaryGuestIdNumber: '',
      occupants: [primaryOccupant],
      ...flags,
      isReturningGuest: false,
      guestStayCount: 1,
      source: payload.source || 'group',
      sourceLabel: payload.sourceLabel || 'Khách đoàn',
      otaChannel: payload.source === 'ota' ? payload.otaChannel || payload.sourceLabel || 'OTA' : null,
      otaBookingRef: payload.source === 'ota' ? '' : null,
      roomId: item.room.id,
      roomNumber: item.room.roomNumber,
      floor: item.room.floor,
      roomTypeId: item.room.roomTypeId,
      roomTypeName: item.room.roomTypeName,
      selectedPriceTierId: item.selectedPriceTierId || null,
      dailyRates: item.dailyRates,
      nights,
      grossRoomTotal: roomTotal,
      otaCommissionAmount: 0,
      netRoomTotal: roomTotal,
      serviceTotal: 0,
      services: [],
      hourlySurcharge: 0,
      hourlySurchargeNote: '',
      depositPaid: roomDeposit,
      guestPaid: 0,
      paymentMethod: payload.source === 'ota' ? 'ota_debt' : payload.depositMethod,
      otaSettlementStatus: isOtaDebt ? 'unsettled' : 'not_applicable',
      payoutBatchId: null,
      status: 'reserved',
      note: payload.note?.trim() || '',
      searchTokens: buildBookingSearchTokens({
        bookingCode: `${groupCode}-${item.room.roomNumber}`,
        roomNumber: item.room.roomNumber,
        primaryGuestName: payload.leaderName.trim(),
        primaryGuestPhone: payload.leaderPhone.trim(),
        primaryGuestIdNumber: '',
        groupName: payload.groupName.trim() || `Đoàn ${payload.leaderName.trim()}`,
        occupants: [primaryOccupant],
      }),
      lastActionSnapshot: null,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.name,
    };
    createdBookings.push(b);
    reserveReqs.push({
      roomId: item.room.id,
      roomNumber: item.room.roomNumber,
      interval: buildBookingOccupancyInterval(b, '14:00', '12:00', DEFAULT_CLEANING_BUFFER_MINUTES, now),
    });
  }

  await runTransaction(db, async (tx) => {
    const occPlan = await prepareOccupancyPlanInTransaction(tx, db, { reserve: reserveReqs });
    applyOccupancyPlanInTransaction(tx, db, occPlan);
    tx.set(doc(db, 'booking_groups', groupId), stripUndefined(group));
    for (const b of createdBookings) {
      tx.set(doc(db, 'bookings', b.id), stripUndefined(b));
      if (b.depositPaid > 0 && payload.depositMethod !== 'ota_debt') {
        const txId = generateId('tx');
        const depTx: Transaction = {
          id: txId,
          bookingId: b.id,
          bookingCode: b.bookingCode,
          roomNumber: b.roomNumber,
          groupId,
          type: 'deposit',
          direction: 'in',
          category: 'Tiền đặt cọc khách đoàn',
          amount: b.depositPaid,
          method: payload.depositMethod,
          date: todayISO(),
          status: 'active',
          createdAt: now,
          createdByUid: actor.uid,
          createdByName: actor.name,
          note: `Đặt cọc đoàn ${groupCode} - P.${b.roomNumber}`,
        };
        tx.set(doc(db, 'transactions', txId), depTx);
      }
    }
  });

  await writeAuditLog({
    actionType: 'create_group_booking',
    targetId: groupId,
    targetLabel: `${groupCode} — ${group.groupName} (${createdBookings.length} phòng)`,
    newState: { roomCount: createdBookings.length, depositAmount: group.depositAmount },
    reason: 'Tạo đặt phòng khách đoàn',
    actor,
  });

  return { group, bookings: createdBookings };
}

export async function checkInBooking(
  booking: Booking,
  actor: ActorInfo
): Promise<Record<string, unknown>> {
  const now = new Date().toISOString();
  const prevState = {
    status: booking.status,
    actualCheckInAt: booking.actualCheckInAt || null,
    roomId: booking.roomId,
  };

  const batch = writeBatch(db);
  batch.update(doc(db, 'bookings', booking.id), {
    status: 'in_house',
    actualCheckInAt: now,
    lastActionSnapshot: { action: 'check_in', prevState },
    updatedAt: now,
  });
  batch.update(doc(db, 'rooms', booking.roomId), {
    currentBookingId: booking.id,
  });
  await batch.commit();

  await writeAuditLog({
    actionType: 'check_in',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${booking.roomNumber})`,
    previousState: prevState,
    newState: { status: 'in_house', actualCheckInAt: now },
    reason: 'Nhận phòng (Check-in)',
    actor,
  });
  return prevState;
}

export async function bulkCheckInGroup(bookings: Booking[], actor: ActorInfo): Promise<number> {
  const today = todayISO();
  const reservedList = bookings.filter((b) => b.status === 'reserved');
  const dueList = reservedList.filter((b) => !b.checkIn || b.checkIn <= today);
  const targets = dueList.length > 0 ? dueList : reservedList;
  let count = 0;
  for (const b of targets) {
    await checkInBooking(b, actor);
    count++;
  }
  return count;
}

export async function checkOutBooking(
  booking: Booking,
  actor: ActorInfo,
  opts?: { earlyCheckOut?: boolean; refundAmount?: number; refundMethod?: PaymentMethod }
): Promise<Record<string, unknown>> {
  const now = new Date().toISOString();
  const today = todayISO();

  const prevState = {
    status: booking.status,
    checkOut: booking.checkOut,
    dailyRates: booking.dailyRates ?? [],
    nights: booking.nights ?? 0,
    grossRoomTotal: booking.grossRoomTotal ?? 0,
    netRoomTotal: booking.netRoomTotal ?? booking.grossRoomTotal ?? 0,
    actualCheckOutAt: booking.actualCheckOutAt || null,
    roomId: booking.roomId,
  };

  let nextCheckOut = booking.checkOut;
  let nextDailyRates = booking.dailyRates;
  let nextNights = booking.nights;
  let nextGross = booking.grossRoomTotal;

  if (booking.bookingMode !== 'hourly' && opts?.earlyCheckOut && today < booking.checkOut) {
    nextCheckOut = today <= booking.checkIn ? booking.checkIn : today;
    const stayedNights = Math.max(1, diffDays(booking.checkIn, today));
    nextDailyRates = booking.dailyRates.slice(0, stayedNights);
    if (nextDailyRates.length === 0 && booking.dailyRates.length > 0) {
      nextDailyRates = [booking.dailyRates[0]];
    }
    nextNights = nextDailyRates.length;
    nextGross = sumDailyRates(nextDailyRates);
  }

  // v2.2.2 BUG-02: Release freed future occupancy dates when earlyCheckOut shortens stay
  const oldOccInterval = buildBookingOccupancyInterval(booking, '14:00', '12:00', DEFAULT_CLEANING_BUFFER_MINUTES, now);
  const oldOccDates = getAffectedOccupancyDates(oldOccInterval.startAt, oldOccInterval.endAt, oldOccInterval.bufferMinutes);

  await runTransaction(db, async (tx) => {
    const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
      release: [{ roomId: booking.roomId, id: booking.id, dates: oldOccDates }],
    });
    applyOccupancyPlanInTransaction(tx, db, occPlan);

    tx.update(doc(db, 'bookings', booking.id), {
      status: 'checked_out',
      checkOut: nextCheckOut,
      dailyRates: nextDailyRates,
      nights: nextNights,
      grossRoomTotal: nextGross,
      otaCommissionAmount: 0,
      netRoomTotal: nextGross,
      actualCheckOutAt: now,
      lastActionSnapshot: {
        action: opts?.earlyCheckOut ? 'early_checkout' : 'check_out',
        prevState,
      },
      updatedAt: now,
    });
    tx.update(doc(db, 'rooms', booking.roomId), {
      currentBookingId: null,
      hkStatus: 'dirty',
      housekeepingStatus: 'DIRTY',
      housekeepingNote: 'Khách vừa trả phòng',
      note: 'Khách vừa trả phòng',
      housekeepingUpdatedAt: now,
      housekeepingUpdatedBy: actor.name,
    });

    if (opts?.refundAmount && opts.refundAmount > 0) {
      const txId = generateId('tx');
      const refTx: Transaction = {
        id: txId,
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
        roomNumber: booking.roomNumber,
        groupId: booking.groupId || null,
        type: 'refund',
        direction: 'out',
        category: 'Hoàn tiền trả phòng sớm',
        amount: Math.round(opts.refundAmount),
        method: opts.refundMethod || 'cash',
        date: today,
        status: 'active',
        createdAt: now,
        createdByUid: actor.uid,
        createdByName: actor.name,
        note: `Hoàn tiền trả phòng sớm đơn ${booking.bookingCode}`,
      };
      tx.set(doc(db, 'transactions', txId), refTx);
    }
  });

  // Increment completed stay count for identified primary guest (WALK_IN_DEFAULT increments at booking creation)
  if (booking.primaryGuestId && booking.primaryGuestId !== WALK_IN_DEFAULT_GUEST_ID) {
    try {
      const gRef = doc(db, 'guests', booking.primaryGuestId);
      const gSnap = await getDoc(gRef);
      if (gSnap.exists()) {
        const g = gSnap.data() as Guest;
        const completedStays = (g.totalStays || 0) + 1;
        await updateDoc(gRef, {
          totalStays: completedStays,
          totalSpent: (g.totalSpent || 0) + nextGross + (booking.serviceTotal || 0),
          lastVisitDate: today,
          updatedAt: now,
        });
      }
    } catch {
      // non-fatal
    }
  }

  await writeAuditLog({
    actionType: opts?.earlyCheckOut ? 'early_checkout' : 'check_out',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${booking.roomNumber})`,
    previousState: prevState,
    newState: {
      status: 'checked_out',
      checkOut: nextCheckOut,
      grossRoomTotal: nextGross,
      refundAmount: opts?.refundAmount || 0,
    },
    reason: opts?.earlyCheckOut ? 'Chốt trả phòng sớm (Early Check-out)' : 'Trả phòng (Check-out)',
    actor,
  });

  return prevState;
}

export async function cancelBooking(
  booking: Booking,
  reason: string,
  actor: ActorInfo
): Promise<Record<string, unknown>> {
  const now = new Date().toISOString();
  const prevState = { status: booking.status, roomId: booking.roomId };
  const oldOcc = buildBookingOccupancyInterval(booking, '14:00', '12:00', DEFAULT_CLEANING_BUFFER_MINUTES, now);
  const oldDates = getAffectedOccupancyDates(oldOcc.startAt, oldOcc.endAt, oldOcc.bufferMinutes);

  await runTransaction(db, async (tx) => {
    const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
      release: [{ roomId: booking.roomId, id: booking.id, dates: oldDates }],
    });
    applyOccupancyPlanInTransaction(tx, db, occPlan);
    tx.update(doc(db, 'bookings', booking.id), {
      status: 'cancelled',
      lastActionSnapshot: { action: 'cancel_booking', prevState },
      updatedAt: now,
    });
    if (booking.status === 'in_house') {
      tx.update(doc(db, 'rooms', booking.roomId), { currentBookingId: null });
    }
  });

  await writeAuditLog({
    actionType: 'cancel_booking',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${booking.roomNumber})`,
    previousState: prevState,
    newState: { status: 'cancelled' },
    reason: reason || 'Hủy đặt phòng',
    actor,
  });
  return prevState;
}

export async function updateBookingPricing(
  booking: Booking,
  params: {
    dailyRates?: DailyRate[];
    hourlyHours?: number;
    hourlyRoomTotal?: number;
    selectedPriceTierId?: string | null;
    discountAmount?: number;
    checkIn?: string;
    checkOut?: string;
    reason?: string;
  },
  actor: ActorInfo
): Promise<void> {
  const now = new Date().toISOString();
  const isHourly = booking.bookingMode === 'hourly';
  const nextCheckIn = params.checkIn || booking.checkIn;
  const nextCheckOut = params.checkOut || booking.checkOut;
  const nextDiscount = Math.max(
    0,
    Math.round(params.discountAmount ?? booking.discountAmount ?? 0)
  );

  const nextDailyRates = isHourly
    ? [{ date: nextCheckIn, rate: Math.max(0, Math.round(params.hourlyRoomTotal ?? booking.grossRoomTotal)) }]
    : params.dailyRates || booking.dailyRates;

  const rawRoomTotal = isHourly
    ? Math.max(0, Math.round(params.hourlyRoomTotal ?? booking.grossRoomTotal))
    : sumDailyRates(nextDailyRates);
  const grossRoomTotal = Math.max(0, rawRoomTotal - nextDiscount);

  const prevState = {
    dailyRates: booking.dailyRates,
    discountAmount: booking.discountAmount || 0,
    grossRoomTotal: booking.grossRoomTotal,
    hourlyHours: booking.hourlyHours || null,
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
  };

  const nextHourlyHours = isHourly ? params.hourlyHours ?? booking.hourlyHours ?? 1 : undefined;
  const scheduleChanged =
    nextCheckIn !== booking.checkIn ||
    nextCheckOut !== booking.checkOut ||
    (isHourly && nextHourlyHours !== (booking.hourlyHours ?? 1));
  if (scheduleChanged && (booking.status === 'reserved' || booking.status === 'in_house')) {
    const oldIv = buildBookingOccupancyInterval(booking, '14:00', '12:00', DEFAULT_CLEANING_BUFFER_MINUTES, now);
    const oldDates = getAffectedOccupancyDates(oldIv.startAt, oldIv.endAt, oldIv.bufferMinutes);
    const newIv = buildBookingOccupancyInterval(
      { ...booking, checkIn: nextCheckIn, checkOut: nextCheckOut, hourlyHours: nextHourlyHours },
      '14:00',
      '12:00',
      DEFAULT_CLEANING_BUFFER_MINUTES,
      now
    );
    await runTransaction(db, async (tx) => {
      const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
        release: [{ roomId: booking.roomId, id: booking.id, dates: oldDates }],
        reserve: [{ roomId: booking.roomId, roomNumber: booking.roomNumber, interval: newIv }],
      });
      applyOccupancyPlanInTransaction(tx, db, occPlan);
      tx.update(doc(db, 'bookings', booking.id), {
        checkIn: nextCheckIn,
        checkOut: nextCheckOut,
        nights: isHourly ? 0 : nextDailyRates.length,
        hourlyHours: isHourly ? params.hourlyHours ?? booking.hourlyHours ?? 1 : null,
        dailyRates: nextDailyRates,
        discountAmount: nextDiscount,
        selectedPriceTierId: params.selectedPriceTierId ?? booking.selectedPriceTierId ?? null,
        grossRoomTotal,
        otaCommissionAmount: 0,
        netRoomTotal: grossRoomTotal,
        updatedAt: now,
      });
    });
  } else {
    await updateDoc(doc(db, 'bookings', booking.id), {
      checkIn: nextCheckIn,
      checkOut: nextCheckOut,
      nights: isHourly ? 0 : nextDailyRates.length,
      hourlyHours: isHourly ? params.hourlyHours ?? booking.hourlyHours ?? 1 : null,
      dailyRates: nextDailyRates,
      discountAmount: nextDiscount,
      selectedPriceTierId: params.selectedPriceTierId ?? booking.selectedPriceTierId ?? null,
      grossRoomTotal,
      otaCommissionAmount: 0,
      netRoomTotal: grossRoomTotal,
      updatedAt: now,
    });
  }

  await writeAuditLog({
    actionType: 'price_override',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${booking.roomNumber})`,
    previousState: prevState,
    newState: { grossRoomTotal, discountAmount: nextDiscount, checkIn: nextCheckIn, checkOut: nextCheckOut },
    reason: params.reason || 'Điều chỉnh giá phòng / thời gian lưu trú',
    actor,
  });
}

export async function updateBookingStaySchedule(params: {
  booking: Booking;
  checkIn: string;
  checkOut: string;
  checkInTime: string;
  checkOutTime: string;
  hourlyHours?: number;
  defaultNightRate?: number;
  pricingMode?:
  | 'auto_per_night'
  | 'keep_total_prorate'
  | 'custom_total_prorate'
  | 'custom_per_night';
  pricingModeLabel?: string;
  dailyRates?: DailyRate[];
  newRoomTotal?: number;
  autoRefundOverpaid?: boolean;
  overpaidRefundAmount?: number;
  refundMethod?: PaymentMethod;
  isAdmin?: boolean;
  accountingLockDate?: string | null;
  reason?: string;
  actor: ActorInfo;
}): Promise<void> {
  const {
    booking,
    checkIn,
    checkOut,
    checkInTime,
    checkOutTime,
    defaultNightRate,
    pricingMode = 'auto_per_night',
    pricingModeLabel,
    isAdmin,
    accountingLockDate,
    actor,
  } = params;

  if (!isAdmin) {
    assertPeriodOpen(checkIn, accountingLockDate);
  }
  const isHourly = booking.bookingMode === 'hourly';
  if (!isHourly && checkOut <= checkIn) {
    throw new Error('Ngày trả phòng phải sau ngày nhận phòng ít nhất 1 đêm.');
  }

  const now = new Date().toISOString();
  const today = todayISO();
  const nextHourlyHours = isHourly
    ? Math.max(1, Math.round(params.hourlyHours ?? booking.hourlyHours ?? 2))
    : undefined;

  const fallbackRate =
    booking.dailyRates?.[booking.dailyRates.length - 1]?.rate ||
    booking.dailyRates?.[0]?.rate ||
    defaultNightRate ||
    400000;

  const resolvedDailyRates =
    params.dailyRates && params.dailyRates.length > 0
      ? params.dailyRates.map((d) => ({
        date: d.date,
        rate: Math.max(0, Math.round(Number(d.rate) || 0)),
      }))
      : isHourly
        ? [{ date: checkIn, rate: booking.grossRoomTotal }]
        : buildDailyRates(checkIn, checkOut, fallbackRate, booking.dailyRates);

  const nextDiscount =
    pricingMode === 'auto_per_night'
      ? Math.max(0, Math.round(booking.discountAmount || 0))
      : 0;

  const grossRoomTotal =
    params.newRoomTotal !== undefined
      ? Math.max(0, Math.round(params.newRoomTotal))
      : isHourly
        ? booking.grossRoomTotal
        : Math.max(0, sumDailyRates(resolvedDailyRates) - nextDiscount);

  const serviceAndSurcharge =
    Math.max(0, Math.round(booking.serviceTotal || 0)) +
    Math.max(0, Math.round(booking.hourlySurcharge || 0)) +
    Math.max(0, Math.round(booking.transferredBalance || 0)) -
    Math.max(0, Math.round(booking.balanceTransferredOut || 0));

  const totalAmount = Math.max(0, grossRoomTotal + serviceAndSurcharge);

  const currentPaid = Math.max(
    0,
    Math.round(
      booking.paidAmount ??
      (booking.depositPaid || 0) + (booking.guestPaid || 0)
    )
  );

  const refundAmt =
    params.autoRefundOverpaid && (params.overpaidRefundAmount || 0) > 0
      ? Math.min(currentPaid, Math.round(params.overpaidRefundAmount || 0))
      : 0;

  const finalPaid = Math.max(0, currentPaid - refundAmt);
  const isOtaCollect =
    booking.source === 'ota' &&
    (booking.paymentMethod === 'ota_debt' ||
      booking.otaSettlementStatus === 'unsettled' ||
      booking.otaSettlementStatus === 'pending_ota' ||
      booking.otaSettlementStatus === 'settled');

  const excessDeskPaidTowardRoom = Math.max(
    0,
    finalPaid - Math.max(0, serviceAndSurcharge)
  );
  const otaReceivableAmount = isOtaCollect
    ? Math.max(0, grossRoomTotal - excessDeskPaidTowardRoom)
    : 0;
  const balanceDue = Math.max(
    0,
    totalAmount - otaReceivableAmount - finalPaid
  );
  const paymentStatus: Booking['paymentStatus'] =
    balanceDue <= 0 ? 'paid' : finalPaid > 0 ? 'partial' : 'unpaid';

  const nextDepositPaid = booking.status === 'reserved' ? finalPaid : 0;
  const nextGuestPaid = booking.status === 'reserved' ? 0 : finalPaid;

  const prevState = {
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    checkInTime: booking.checkInTime || '14:00',
    checkOutTime: booking.checkOutTime || '12:00',
    nights: booking.nights,
    hourlyHours: booking.hourlyHours || null,
    grossRoomTotal: booking.grossRoomTotal,
    dailyRates: (booking.dailyRates || []).map((r) => `${r.date}:${r.rate}`),
  };

  const bookingUpdates = {
    checkIn,
    checkOut: isHourly ? checkIn : checkOut,
    checkInTime,
    checkOutTime,
    nights: isHourly ? 0 : resolvedDailyRates.length,
    hourlyHours: isHourly ? nextHourlyHours : null,
    dailyRates: resolvedDailyRates,
    discountAmount: nextDiscount,
    grossRoomTotal,
    roomTotal: grossRoomTotal,
    otaCommissionAmount: 0,
    netRoomTotal: grossRoomTotal,
    totalAmount,
    depositPaid: nextDepositPaid,
    guestPaid: nextGuestPaid,
    paidAmount: finalPaid,
    otaReceivableAmount,
    balanceDue,
    paymentStatus,
    earlyCheckoutRefundPending: false,
    updatedAt: now,
  };

  const refundMethod: PaymentMethod =
    params.refundMethod === 'bank_transfer' ? 'bank_transfer' : 'cash';

  let refundTx: Transaction | null = null;
  if (refundAmt > 0) {
    const refundTxId = generateId('tx');
    refundTx = stripUndefined({
      id: refundTxId,
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      roomNumber: booking.roomNumber,
      groupId: booking.groupId || null,
      type: 'refund',
      direction: 'out',
      category: 'Hoàn tiền thừa do trả phòng sớm / giảm ngày lưu trú',
      amount: refundAmt,
      method: refundMethod,
      date: today,
      status: 'active',
      createdAt: now,
      createdByUid: actor.uid,
      createdByName: actor.name,
      note:
        params.reason ||
        `Hoàn tiền thừa P.${booking.roomNumber} (${booking.checkIn}→${booking.checkOut} đổi thành ${checkIn}→${checkOut})`,
    });
  }

  const auditLog = buildAuditLogEntry({
    actionType: 'update_stay_schedule',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${booking.roomNumber})`,
    previousState: prevState,
    newState: {
      checkIn,
      checkOut: isHourly ? checkIn : checkOut,
      checkInTime,
      checkOutTime,
      nights: isHourly ? 0 : resolvedDailyRates.length,
      pricingMode,
      pricingModeLabel: pricingModeLabel || pricingMode,
      grossRoomTotal,
      totalAmount,
      paidAmount: finalPaid,
      balanceDue,
      refundedOverpaidAmount: refundAmt,
      dailyRates: resolvedDailyRates.map((r) => `${r.date}:${r.rate}`),
    },
    relatedTransactionIds: refundTx ? [refundTx.id] : [],
    reason:
      params.reason ||
      `Điều chỉnh ngày/giờ (${booking.checkIn}→${booking.checkOut} sang ${checkIn}→${checkOut}) · ${pricingModeLabel || pricingMode
      }`,
    actor,
  });

  try {
    const batch = writeBatch(db);
    if (booking.status === 'reserved' || booking.status === 'in_house') {
      const oldIv = buildBookingOccupancyInterval(
        booking,
        booking.checkInTime || '14:00',
        booking.checkOutTime || '12:00',
        DEFAULT_CLEANING_BUFFER_MINUTES,
        now
      );
      const newIv = buildBookingOccupancyInterval(
        {
          ...booking,
          checkIn,
          checkOut: isHourly ? checkIn : checkOut,
          checkInTime,
          checkOutTime,
          hourlyHours: nextHourlyHours,
        },
        checkInTime || '14:00',
        checkOutTime || '12:00',
        DEFAULT_CLEANING_BUFFER_MINUTES,
        now
      );
      const occPlan = await prepareDeltaOccupancyPlan(db, {
        roomId: booking.roomId,
        roomNumber: booking.roomNumber,
        oldInterval: oldIv,
        newInterval: newIv,
      });
      applyDeltaOccupancyPlanInBatch(batch, db, occPlan);
    }

    batch.update(doc(db, 'bookings', booking.id), bookingUpdates);
    if (refundTx) {
      batch.set(doc(db, 'transactions', refundTx.id), refundTx);
    }
    batch.set(doc(db, 'audit_logs', auditLog.id), auditLog);
    await batch.commit();
  } catch (err) {
    if (isFirebaseQuotaError(err)) {
      throw new Error(SPARK_QUOTA_FRIENDLY_MESSAGE);
    }
    throw err;
  }

  // Incremental open-period monthly_summaries update (no collection scan)
  if (refundTx) {
    await recordTransactionToMonthlySummary({
      txRecord: refundTx,
      accountingLockDate,
    });
  }
  if (booking.status === 'in_house' || booking.status === 'checked_out') {
    await recordRoomRevenueDeltaToMonthlySummary({
      bookingId: booking.id,
      oldDailyRates: booking.dailyRates || [],
      newDailyRates: resolvedDailyRates,
      accountingLockDate,
      eventTag: now.replace(/[^0-9]/g, ''),
    });
  }
}

export async function updateBookingGeneralInfo(params: {
  booking: Booking;
  groupSiblings: Booking[];
  primaryGuestName: string;
  primaryGuestPhone: string;
  guestEmail?: string;
  source: Booking['source'];
  sourceLabel?: string;
  otaChannel?: string | null;
  otaBookingRef?: string | null;
  tags?: string[];
  note?: string;
  actor: ActorInfo;
}): Promise<void> {
  const {
    booking,
    groupSiblings,
    primaryGuestName,
    primaryGuestPhone,
    guestEmail,
    source,
    sourceLabel,
    otaChannel,
    otaBookingRef,
    tags,
    note,
    actor,
  } = params;

  const cleanName = primaryGuestName.trim() || 'Khách lẻ';
  const cleanPhone = primaryGuestPhone.trim();
  const normName = normalizeVietnamese(cleanName);
  const cleanEmail = (guestEmail || '').trim();
  const cleanNote = (note || '').trim();
  const cleanTags = (tags || []).map((t) => t.trim()).filter(Boolean);
  const now = new Date().toISOString();

  const targets = groupSiblings.length > 0 ? groupSiblings : [booking];
  const batch = writeBatch(db);

  for (const b of targets) {
    const nextOccupants = (b.occupants || []).map((o) =>
      o.isPrimary ? { ...o, fullName: cleanName, phone: cleanPhone } : o
    );
    batch.update(doc(db, 'bookings', b.id), {
      primaryGuestName: cleanName,
      primaryGuestNormalizedName: normName,
      primaryGuestPhone: cleanPhone,
      occupants: nextOccupants,
      source,
      sourceLabel: sourceLabel || null,
      otaChannel: source === 'ota' ? otaChannel || sourceLabel || 'OTA' : null,
      otaBookingRef: otaBookingRef?.trim() || null,
      tags: cleanTags,
      note: cleanNote,
      searchTokens: buildBookingSearchTokens({
        bookingCode: b.bookingCode,
        roomNumber: b.roomNumber,
        primaryGuestName: cleanName,
        primaryGuestPhone: cleanPhone,
        primaryGuestIdNumber: b.primaryGuestIdNumber,
        otaBookingRef: otaBookingRef?.trim() || null,
        groupName: b.groupName,
        occupants: nextOccupants,
      }),
      updatedAt: now,
    });
  }

  if (booking.groupId) {
    batch.update(doc(db, 'booking_groups', booking.groupId), {
      leaderName: cleanName,
      leaderPhone: cleanPhone,
      note: cleanNote,
    });
  }

  if (booking.primaryGuestId && booking.primaryGuestId !== WALK_IN_DEFAULT_GUEST_ID) {
    batch.set(
      doc(db, 'guests', booking.primaryGuestId),
      {
        fullName: cleanName,
        normalizedName: normName,
        phone: cleanPhone,
        normalizedPhone: normalizePhone(cleanPhone),
        ...(cleanEmail ? { email: cleanEmail } : {}),
        updatedAt: now,
      },
      { merge: true }
    );
  }

  await batch.commit();

  await writeAuditLog({
    actionType: 'update_booking_general_info',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${booking.roomNumber})`,
    previousState: {
      primaryGuestName: booking.primaryGuestName,
      primaryGuestPhone: booking.primaryGuestPhone,
      source: booking.source,
      otaChannel: booking.otaChannel || null,
      otaBookingRef: booking.otaBookingRef || null,
      tags: booking.tags || [],
      note: booking.note || '',
    },
    newState: {
      primaryGuestName: cleanName,
      primaryGuestPhone: cleanPhone,
      email: cleanEmail || null,
      source,
      otaChannel: source === 'ota' ? otaChannel || sourceLabel || 'OTA' : null,
      otaBookingRef: otaBookingRef?.trim() || null,
      tags: cleanTags,
      note: cleanNote,
    },
    reason: 'Chỉnh sửa thông tin chung đơn đặt phòng',
    actor,
  });
}

export async function updateBookingRoomAndCounts(params: {
  booking: Booking;
  targetRoom: Room;
  targetRoomType: RoomType;
  adultsCount: number;
  childrenCount: number;
  infantsCount: number;
  recalculateDefaultRate?: boolean;
  actor: ActorInfo;
}): Promise<void> {
  const {
    booking,
    targetRoom,
    targetRoomType,
    adultsCount,
    childrenCount,
    infantsCount,
    recalculateDefaultRate,
    actor,
  } = params;

  const now = new Date().toISOString();
  const cleanAdults = Math.max(1, Math.round(adultsCount || 1));
  const cleanChildren = Math.max(0, Math.round(childrenCount || 0));
  const cleanInfants = Math.max(0, Math.round(infantsCount || 0));
  const occupantCount = Math.max(booking.occupants?.length || 1, cleanAdults + cleanChildren);

  let nextDailyRates = booking.dailyRates;
  let grossRoomTotal = booking.grossRoomTotal;
  if (recalculateDefaultRate && booking.bookingMode !== 'hourly') {
    const defTier =
      targetRoomType.priceTiers.find((t) => t.isDefault) || targetRoomType.priceTiers[0];
    const rate = defTier?.price || 400000;
    nextDailyRates = booking.dailyRates.map((d) => ({ ...d, rate }));
    grossRoomTotal = Math.max(0, sumDailyRates(nextDailyRates) - (booking.discountAmount || 0));
  }

  const prevState = {
    roomId: booking.roomId,
    roomNumber: booking.roomNumber,
    roomTypeId: booking.roomTypeId,
    roomTypeName: booking.roomTypeName,
    occupantCount: booking.occupantCount,
    adultsCount: booking.adultsCount ?? booking.occupantCount,
    childrenCount: booking.childrenCount ?? 0,
    infantsCount: booking.infantsCount ?? 0,
    grossRoomTotal: booking.grossRoomTotal,
  };

  const roomChanged = targetRoom.id !== booking.roomId;
  if (roomChanged && (booking.status === 'reserved' || booking.status === 'in_house')) {
    const oldIv = buildBookingOccupancyInterval(
      booking,
      booking.checkInTime || '14:00',
      booking.checkOutTime || '12:00',
      DEFAULT_CLEANING_BUFFER_MINUTES,
      now
    );
    const oldDates = getAffectedOccupancyDates(oldIv.startAt, oldIv.endAt, oldIv.bufferMinutes);
    const newIv = buildBookingOccupancyInterval(
      booking,
      booking.checkInTime || '14:00',
      booking.checkOutTime || '12:00',
      DEFAULT_CLEANING_BUFFER_MINUTES,
      now
    );

    await runTransaction(db, async (tx) => {
      const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
        release: [{ roomId: booking.roomId, id: booking.id, dates: oldDates }],
        reserve: [
          { roomId: targetRoom.id, roomNumber: targetRoom.roomNumber, interval: newIv },
        ],
      });
      applyOccupancyPlanInTransaction(tx, db, occPlan);

      tx.update(doc(db, 'bookings', booking.id), {
        roomId: targetRoom.id,
        roomNumber: targetRoom.roomNumber,
        floor: targetRoom.floor,
        roomTypeId: targetRoomType.id,
        roomTypeName: targetRoomType.name,
        adultsCount: cleanAdults,
        childrenCount: cleanChildren,
        infantsCount: cleanInfants,
        occupantCount,
        dailyRates: nextDailyRates,
        grossRoomTotal,
        netRoomTotal: grossRoomTotal,
        updatedAt: now,
      });

      if (booking.status === 'in_house') {
        tx.update(doc(db, 'rooms', booking.roomId), { currentBookingId: null });
        tx.update(doc(db, 'rooms', targetRoom.id), { currentBookingId: booking.id });
      }
    });
  } else {
    await updateDoc(doc(db, 'bookings', booking.id), {
      roomId: targetRoom.id,
      roomNumber: targetRoom.roomNumber,
      floor: targetRoom.floor,
      roomTypeId: targetRoomType.id,
      roomTypeName: targetRoomType.name,
      adultsCount: cleanAdults,
      childrenCount: cleanChildren,
      infantsCount: cleanInfants,
      occupantCount,
      dailyRates: nextDailyRates,
      grossRoomTotal,
      netRoomTotal: grossRoomTotal,
      updatedAt: now,
    });
  }

  await writeAuditLog({
    actionType: 'update_room_and_guests_count',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${targetRoom.roomNumber})`,
    previousState: prevState,
    newState: {
      roomId: targetRoom.id,
      roomNumber: targetRoom.roomNumber,
      roomTypeName: targetRoomType.name,
      adultsCount: cleanAdults,
      childrenCount: cleanChildren,
      infantsCount: cleanInfants,
      grossRoomTotal,
    },
    reason: roomChanged
      ? `Đổi phòng P.${booking.roomNumber} → P.${targetRoom.roomNumber} & cập nhật số khách`
      : 'Cập nhật hạng phòng & số lượng khách lưu trú',
    actor,
  });
}

export async function updateBookingServiceItem(params: {
  booking: Booking;
  serviceId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  category?: string;
  isAdmin?: boolean;
  accountingLockDate?: string | null;
  actor: ActorInfo;
}): Promise<void> {
  const { booking, serviceId, name, quantity, unitPrice, category, isAdmin, accountingLockDate, actor } = params;
  const target = (booking.services || []).find((s) => s.id === serviceId);
  if (!target) throw new Error('Không tìm thấy dịch vụ cần sửa.');

  if (!isAdmin) {
    const itemDate = toVietnamISODate(target.businessDate || target.occurredAt || target.addedAt) || booking.checkIn;
    assertPeriodOpen(itemDate, accountingLockDate);
  }

  const cleanQty = Math.max(1, Math.round(quantity || 1));
  const cleanPrice = Math.max(0, Math.round(unitPrice || 0));
  const cleanTotal = cleanQty * cleanPrice;
  const now = new Date().toISOString();

  const nextServices = (booking.services || []).map((s) =>
    s.id === serviceId
      ? {
        ...s,
        name: name.trim(),
        quantity: cleanQty,
        unitPrice: cleanPrice,
        total: cleanTotal,
        category: category || s.category,
      }
      : s
  );
  const serviceTotal = nextServices
    .filter((i) => i.status !== 'voided')
    .reduce((sum, i) => sum + i.total, 0);

  await updateDoc(doc(db, 'bookings', booking.id), {
    services: nextServices,
    serviceTotal,
    updatedAt: now,
  });

  await writeAuditLog({
    actionType: 'update_booking_service',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${booking.roomNumber})`,
    previousState: { serviceId, name: target.name, quantity: target.quantity, unitPrice: target.unitPrice, total: target.total },
    newState: { serviceId, name: name.trim(), quantity: cleanQty, unitPrice: cleanPrice, total: cleanTotal, serviceTotal },
    reason: `Chỉnh sửa dịch vụ "${name.trim()}"`,
    actor,
  });
}

export async function addBookingService(
  booking: Booking,
  item: {
    name: string;
    quantity: number;
    unitPrice: number;
    catalogItemId?: string;
    businessDate?: string;
    category?: BookingServiceItem['category'];
    accountingLockDate?: string | null;
  },
  actor: ActorInfo
): Promise<void> {
  const now = new Date().toISOString();
  // v2.2.2 BUG-01: Persist immutable businessDate (YYYY-MM-DD, Asia/Ho_Chi_Minh) on every new service line
  const businessDate = toVietnamISODate(item.businessDate) || toVietnamISODate(now) || todayISO();
  assertPeriodOpen(businessDate, item.accountingLockDate);
  const newItem: BookingServiceItem = {
    id: generateId('srv'),
    ...(item.catalogItemId ? { catalogItemId: item.catalogItemId } : {}),
    name: item.name.trim(),
    quantity: Math.max(1, item.quantity),
    unitPrice: Math.max(0, Math.round(item.unitPrice)),
    total: Math.max(1, item.quantity) * Math.max(0, Math.round(item.unitPrice)),
    businessDate,
    category: item.category || 'service',
    occurredAt: now,
    status: 'active',
    addedAt: now,
    addedBy: actor.name,
  };
  const nextServices = [...(booking.services || []), newItem];
  const serviceTotal = nextServices
    .filter((i) => i.status !== 'voided')
    .reduce((s, i) => s + i.total, 0);
  await updateDoc(doc(db, 'bookings', booking.id), {
    services: nextServices,
    serviceTotal,
    updatedAt: now,
  });
}

export async function removeBookingService(
  booking: Booking,
  serviceId: string,
  accountingLockDate?: string | null
): Promise<void> {
  const target = (booking.services || []).find((s) => s.id === serviceId);
  if (target) {
    const itemDate = toVietnamISODate(target.businessDate || target.occurredAt || target.addedAt) || booking.checkIn;
    assertPeriodOpen(itemDate, accountingLockDate);
  }
  const nextServices = (booking.services || []).filter((s) => s.id !== serviceId);
  const serviceTotal = nextServices
    .filter((i) => i.status !== 'voided')
    .reduce((s, i) => s + i.total, 0);
  await updateDoc(doc(db, 'bookings', booking.id), {
    services: nextServices,
    serviceTotal,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * v2.2.2 Accounting-safe service voiding across periods & accountingLockDate:
 * - If target item's businessDate is in an OPEN period (`> accountingLockDate`): marks `status: 'voided'`.
 * - If target item's businessDate is in a LOCKED period (`<= accountingLockDate`):
 *   - Rejects any retroactive void dated `<= accountingLockDate` via `assertPeriodOpen()`.
 *   - When `voidDate > accountingLockDate`, keeps the locked-period line frozen and posts an immutable
 *     contra-reversal line (`total: -item.total`, `businessDate: voidDate`) in the open period so
 *     historical P&L remains intact and multi-period totals balance to 0đ variance.
 */
export async function voidBookingService(params: {
  booking: Booking;
  serviceId: string;
  voidDate?: string;
  reason: string;
  accountingLockDate?: string | null;
  actor: ActorInfo;
}): Promise<{ mode: 'marked_voided' | 'contra_open_period'; effectiveDate: string; delta: number }> {
  const { booking, serviceId, reason, accountingLockDate, actor } = params;
  if (!reason.trim()) throw new Error('Bắt buộc nhập lý do hủy dịch vụ.');
  const target = (booking.services || []).find((s) => s.id === serviceId);
  if (!target) throw new Error('Không tìm thấy dòng dịch vụ cần hủy.');
  if (target.status === 'voided') throw new Error('Dòng dịch vụ này đã được hủy trước đó.');

  const now = new Date().toISOString();
  const itemDate = toVietnamISODate(target.businessDate || target.occurredAt || target.addedAt) || booking.checkIn;
  const effectiveVoidDate = toVietnamISODate(params.voidDate) || toVietnamISODate(now) || todayISO();

  // Always enforce period lock on the effective void date
  assertPeriodOpen(effectiveVoidDate, accountingLockDate);

  const isOriginalLocked = Boolean(accountingLockDate && itemDate <= accountingLockDate);
  let nextServices: BookingServiceItem[];
  let mode: 'marked_voided' | 'contra_open_period';

  if (isOriginalLocked) {
    // Locked original period -> preserve historical line and post negative contra line in open period
    mode = 'contra_open_period';
    const contraLine: BookingServiceItem = {
      id: generateId('srvvoid'),
      name: `[Hủy dịch vụ kỳ trước ${formatDateVN(itemDate)}] ${target.name}`,
      quantity: target.quantity,
      unitPrice: -Math.abs(target.unitPrice),
      total: -Math.abs(target.total),
      businessDate: effectiveVoidDate,
      category: 'Hủy dịch vụ kỳ trước',
      occurredAt: now,
      status: 'active',
      addedAt: now,
      addedBy: actor.name,
    };
    nextServices = [...(booking.services || []), contraLine];
  } else {
    // Open period -> mark voided directly
    mode = 'marked_voided';
    nextServices = (booking.services || []).map((s) =>
      s.id === serviceId ? { ...s, status: 'voided' as const } : s
    );
  }

  const serviceTotal = nextServices
    .filter((i) => i.status !== 'voided')
    .reduce((s, i) => s + i.total, 0);

  await updateDoc(doc(db, 'bookings', booking.id), {
    services: nextServices,
    serviceTotal,
    updatedAt: now,
  });

  await writeAuditLog({
    actionType: 'void_booking_service',
    targetId: booking.id,
    targetLabel: `Hủy dịch vụ ${target.name} (${booking.bookingCode})`,
    previousState: { serviceId, itemDate, amount: target.total },
    newState: { mode, effectiveVoidDate, serviceTotal },
    reason: reason.trim(),
    actor,
  });

  return { mode, effectiveDate: effectiveVoidDate, delta: -Math.abs(target.total) };
}

export async function updateHourlySurcharge(
  booking: Booking,
  amount: number,
  note: string,
  actor: ActorInfo
): Promise<void> {
  const clean = Math.max(0, Math.round(amount));
  await updateDoc(doc(db, 'bookings', booking.id), {
    hourlySurcharge: clean,
    hourlySurchargeNote: note.trim(),
    updatedAt: new Date().toISOString(),
  });
  await writeAuditLog({
    actionType: 'hourly_surcharge',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${booking.roomNumber})`,
    previousState: { hourlySurcharge: booking.hourlySurcharge },
    newState: { hourlySurcharge: clean, note },
    reason: note || 'Cập nhật phụ thu nhận sớm / trả muộn',
    actor,
  });
}

export async function saveBookingOccupants(
  booking: Booking,
  occupants: Occupant[],
  actor: ActorInfo
): Promise<void> {
  const cleanOccupants = stripUndefinedDeep(occupants);
  const flags = computeOccupantFlags(cleanOccupants, booking.checkOut);
  const primary = cleanOccupants.find((o) => o.isPrimary) || cleanOccupants[0];
  await updateDoc(doc(db, 'bookings', booking.id), {
    occupants: cleanOccupants,
    primaryGuestName: primary?.fullName || booking.primaryGuestName || '',
    primaryGuestNormalizedName: normalizeVietnamese(primary?.fullName || booking.primaryGuestName || ''),
    primaryGuestPhone: primary?.phone || booking.primaryGuestPhone || '',
    primaryGuestIdNumber: primary?.idNumber || booking.primaryGuestIdNumber || '',
    ...flags,
    searchTokens: buildBookingSearchTokens({
      bookingCode: booking.bookingCode,
      roomNumber: booking.roomNumber,
      primaryGuestName: primary?.fullName || booking.primaryGuestName || '',
      primaryGuestPhone: primary?.phone || booking.primaryGuestPhone || '',
      primaryGuestIdNumber: primary?.idNumber || booking.primaryGuestIdNumber || '',
      otaBookingRef: booking.otaBookingRef || '',
      groupName: booking.groupName || '',
      occupants: cleanOccupants,
    }).filter((t): t is string => typeof t === 'string' && t.trim().length > 0),
    updatedAt: new Date().toISOString(),
  });

  await writeAuditLog({
    actionType: 'update_occupants',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} (P.${booking.roomNumber})`,
    newState: { occupantCount: flags.occupantCount, hasForeigner: flags.hasForeigner },
    reason: 'Cập nhật danh sách khách lưu trú / giấy tờ',
    actor,
  });
}

export async function markOccupantAsmDeclared(
  booking: Booking,
  occupantId: string,
  declared: boolean,
  actor: ActorInfo
): Promise<void> {
  const now = new Date().toISOString();
  const nextOccupants = booking.occupants.map((occ) => {
    if (occ.occupantId !== occupantId) return occ;
    return {
      ...occ,
      asmStatus: declared ? ('declared_asm' as const) : ('pending_asm' as const),
      asmDeclaredAt: declared ? now : null,
      asmDeclaredBy: declared ? actor.name : null,
    };
  });
  const flags = computeOccupantFlags(nextOccupants, booking.checkOut);
  await updateDoc(doc(db, 'bookings', booking.id), {
    occupants: nextOccupants,
    ...flags,
    updatedAt: now,
  });

  const occ = nextOccupants.find((o) => o.occupantId === occupantId);
  await writeAuditLog({
    actionType: 'declare_asm',
    targetId: booking.id,
    targetLabel: `${booking.bookingCode} — ${occ?.fullName || 'Khách nước ngoài'}`,
    newState: { asmStatus: declared ? 'declared_asm' : 'pending_asm' },
    reason: declared
      ? 'Đã khai báo tạm trú trên cổng ASM'
      : 'Chuyển lại trạng thái chờ khai báo ASM',
    actor,
  });
}

export async function transferBookingRoom(params: {
  booking: Booking;
  targetRoom: Room;
  transferDate: string;
  pricingMode: 'new_room_rate' | 'keep_old_rate' | 'custom_rate';
  targetRoomRate: number;
  actor: ActorInfo;
}): Promise<{ newBooking: Booking; prevState: Record<string, unknown> }> {
  const { booking, targetRoom, transferDate, targetRoomRate, actor } = params;
  const now = new Date().toISOString();
  const prevState = {
    oldBookingId: booking.id,
    oldStatus: booking.status,
    oldRoomId: booking.roomId,
    oldRoomNumber: booking.roomNumber,
    oldCheckOut: booking.checkOut,
    oldDailyRates: booking.dailyRates,
  };

  if (booking.status === 'reserved' || transferDate <= booking.checkIn || booking.bookingMode === 'hourly') {
    const newDailyRates =
      booking.bookingMode === 'hourly'
        ? [{ date: booking.checkIn, rate: targetRoomRate }]
        : buildDailyRates(booking.checkIn, booking.checkOut, targetRoomRate);
    const gross = sumDailyRates(newDailyRates);

    const updated: Booking = {
      ...booking,
      roomId: targetRoom.id,
      roomNumber: targetRoom.roomNumber,
      floor: targetRoom.floor,
      roomTypeId: targetRoom.roomTypeId,
      roomTypeName: targetRoom.roomTypeName,
      dailyRates: newDailyRates,
      grossRoomTotal: gross,
      otaCommissionAmount: 0,
      netRoomTotal: gross,
      updatedAt: now,
    };

    // v2.2.2 BUG-02: Reserve target room BEFORE releasing old room atomically inside runTransaction()
    const oldIv = buildBookingOccupancyInterval(booking, '14:00', '12:00', DEFAULT_CLEANING_BUFFER_MINUTES, now);
    const oldDates = getAffectedOccupancyDates(oldIv.startAt, oldIv.endAt, oldIv.bufferMinutes);
    const newIv = buildBookingOccupancyInterval(updated, '14:00', '12:00', DEFAULT_CLEANING_BUFFER_MINUTES, now);

    await runTransaction(db, async (tx) => {
      const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
        release: [{ roomId: booking.roomId, id: booking.id, dates: oldDates }],
        reserve: [{ roomId: targetRoom.id, roomNumber: targetRoom.roomNumber, interval: newIv }],
      });
      applyOccupancyPlanInTransaction(tx, db, occPlan);
      tx.update(doc(db, 'bookings', booking.id), {
        roomId: targetRoom.id,
        roomNumber: targetRoom.roomNumber,
        floor: targetRoom.floor,
        roomTypeId: targetRoom.roomTypeId,
        roomTypeName: targetRoom.roomTypeName,
        dailyRates: newDailyRates,
        grossRoomTotal: gross,
        otaCommissionAmount: 0,
        netRoomTotal: gross,
        lastActionSnapshot: { action: 'room_transfer_simple', prevState },
        updatedAt: now,
      });
      if (booking.status === 'in_house') {
        tx.update(doc(db, 'rooms', booking.roomId), { currentBookingId: null, hkStatus: 'dirty' });
        tx.update(doc(db, 'rooms', targetRoom.id), { currentBookingId: booking.id });
      }
    });

    await writeAuditLog({
      actionType: 'room_transfer',
      targetId: booking.id,
      targetLabel: `${booking.bookingCode}: P.${booking.roomNumber} -> P.${targetRoom.roomNumber}`,
      previousState: prevState,
      newState: { roomNumber: targetRoom.roomNumber, grossRoomTotal: gross },
      reason: `Đổi phòng (${params.pricingMode})`,
      actor,
    });

    return { newBooking: updated, prevState };
  }

  const chainId = booking.bookingChainId || generateId('chain');
  const stayedNights = Math.max(1, diffDays(booking.checkIn, transferDate));
  const oldLegRates = booking.dailyRates.slice(0, stayedNights);
  const oldLegGross = sumDailyRates(oldLegRates);

  const effectiveNewCheckOut =
    booking.checkOut > transferDate
      ? booking.checkOut
      : new Date(new Date(transferDate).getTime() + 86400000).toISOString().slice(0, 10);

  const newLegRates = buildDailyRates(transferDate, effectiveNewCheckOut, targetRoomRate);
  const newLegGross = sumDailyRates(newLegRates);

  const newBookingId = generateId('bkg');
  const newBooking: Booking = {
    ...booking,
    id: newBookingId,
    bookingCode: `${booking.bookingCode}-T${(booking.chainSequence || 1) + 1}`,
    bookingChainId: chainId,
    chainSequence: (booking.chainSequence || 1) + 1,
    checkIn: transferDate,
    checkOut: effectiveNewCheckOut,
    actualCheckInAt: now,
    actualCheckOutAt: null,
    roomId: targetRoom.id,
    roomNumber: targetRoom.roomNumber,
    floor: targetRoom.floor,
    roomTypeId: targetRoom.roomTypeId,
    roomTypeName: targetRoom.roomTypeName,
    dailyRates: newLegRates,
    nights: newLegRates.length,
    grossRoomTotal: newLegGross,
    otaCommissionAmount: 0,
    netRoomTotal: newLegGross,
    services: [],
    serviceTotal: 0,
    hourlySurcharge: 0,
    depositPaid: 0,
    guestPaid: 0,
    status: 'in_house',
    note: `Chuyển từ P.${booking.roomNumber} (${booking.bookingCode}). ${booking.note || ''}`.trim(),
    lastActionSnapshot: { action: 'room_transfer_split', prevState, newBookingId },
    createdAt: now,
    updatedAt: now,
  };

  // v2.2.2 BUG-02: Split-Stay atomic transaction — release old room future dates & reserve leg 2 on targetRoom
  const oldIv = buildBookingOccupancyInterval(booking, '14:00', '12:00', DEFAULT_CLEANING_BUFFER_MINUTES, now);
  const oldDates = getAffectedOccupancyDates(oldIv.startAt, oldIv.endAt, oldIv.bufferMinutes);
  const newLegIv = buildBookingOccupancyInterval(newBooking, '14:00', '12:00', DEFAULT_CLEANING_BUFFER_MINUTES, now);

  await runTransaction(db, async (tx) => {
    const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
      release: [{ roomId: booking.roomId, id: booking.id, dates: oldDates }],
      reserve: [{ roomId: targetRoom.id, roomNumber: targetRoom.roomNumber, interval: newLegIv }],
    });
    applyOccupancyPlanInTransaction(tx, db, occPlan);
    tx.update(doc(db, 'bookings', booking.id), {
      bookingChainId: chainId,
      checkOut: transferDate,
      dailyRates: oldLegRates,
      nights: oldLegRates.length,
      grossRoomTotal: oldLegGross,
      otaCommissionAmount: 0,
      netRoomTotal: oldLegGross,
      status: 'transferred',
      actualCheckOutAt: now,
      updatedAt: now,
    });
    tx.set(doc(db, 'bookings', newBookingId), stripUndefined(newBooking));
    tx.update(doc(db, 'rooms', booking.roomId), { currentBookingId: null, hkStatus: 'dirty' });
    tx.update(doc(db, 'rooms', targetRoom.id), { currentBookingId: newBookingId });
  });

  await writeAuditLog({
    actionType: 'room_transfer',
    targetId: newBookingId,
    targetLabel: `Split-Stay P.${booking.roomNumber} -> P.${targetRoom.roomNumber}`,
    previousState: prevState,
    newState: { chainId, newBookingId, newLegGross, oldLegGross },
    reason: `Chuyển phòng khác chặng (${params.pricingMode})`,
    actor,
  });

  return { newBooking, prevState };
}

export async function mergeBookingsIntoGroup(
  bookings: Booking[],
  groupName: string,
  actor: ActorInfo
): Promise<BookingGroup> {
  if (bookings.length < 2) throw new Error('Cần chọn ít nhất 2 phòng để ghép hóa đơn.');
  const now = new Date().toISOString();
  const leader = bookings[0];
  const groupId = generateId('grp');
  const groupCode = generateCode('MRG');
  const group: BookingGroup = {
    id: groupId,
    groupCode,
    groupName:
      groupName.trim() || `Nhóm ghép ${bookings.map((b) => `P.${b.roomNumber}`).join(' + ')}`,
    leaderGuestId: leader.primaryGuestId,
    leaderName: leader.primaryGuestName,
    leaderPhone: leader.primaryGuestPhone,
    depositAmount: bookings.reduce((s, b) => s + (b.depositPaid || 0), 0),
    billingMode: 'master',
    status: 'active',
    note: 'Gộp hóa đơn thanh toán chung',
    createdAt: now,
    createdBy: actor.name,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'booking_groups', groupId), group);
  for (const b of bookings) {
    batch.update(doc(db, 'bookings', b.id), {
      groupId,
      groupName: group.groupName,
      updatedAt: now,
    });
  }
  await batch.commit();

  await writeAuditLog({
    actionType: 'room_merge_billing',
    targetId: groupId,
    targetLabel: group.groupName,
    newState: { bookingIds: bookings.map((b) => b.id) },
    reason: 'Gộp hóa đơn thanh toán chung nhiều phòng',
    actor,
  });
  return group;
}

/**
 * Bug #11a: Enforce Accounting Period Lock across ALL money-writing paths (`src/lib/*`).
 * Compares ISO `YYYY-MM-DD` strings cleanly.
 */
export function assertPeriodOpen(
  transactionDateISO: string,
  accountingLockDate?: string | null,
  options?: { allowUnlockedOverride?: boolean }
): void {
  if (options?.allowUnlockedOverride) return;
  if (!accountingLockDate) return;
  if (transactionDateISO <= accountingLockDate) {
    throw new Error(
      `Kỳ kế toán đã khóa sổ đến hết ngày ${formatDateVN(
        accountingLockDate
      )}. Không thể ghi giao dịch cho ngày ${formatDateVN(transactionDateISO)}.`
    );
  }
}

/**
 * Bug #4 & #5: SINGLE SOURCE OF TRUTH for updating `depositPaid` and `guestPaid` on a Booking.
 * Guarantees refunds / early-checkout refunds / deposit transfers ALWAYS deduct cleanly
 * without ever going negative.
 */
export function applyPaymentDelta(
  booking: Pick<Booking, 'depositPaid' | 'guestPaid'>,
  type: 'deposit' | 'payment' | 'refund' | 'refund_deposit' | 'transfer_out' | 'transfer_in',
  rawAmount: number
): { depositPaid: number; guestPaid: number } {
  const amount = Math.max(0, Math.round(rawAmount));
  let depositPaid = Math.max(0, Math.round(booking.depositPaid || 0));
  let guestPaid = Math.max(0, Math.round(booking.guestPaid || 0));

  if (amount === 0) return { depositPaid, guestPaid };

  if (type === 'deposit' || type === 'transfer_in') {
    depositPaid += amount;
    return { depositPaid, guestPaid };
  }

  if (type === 'payment') {
    guestPaid += amount;
    return { depositPaid, guestPaid };
  }

  // Refund / transfer_out: validate total paid >= amount (no negative paid totals!)
  const totalPaid = depositPaid + guestPaid;
  if (amount > totalPaid) {
    throw new Error(
      `Số tiền hoàn / chuyển (${amount.toLocaleString('vi-VN')}đ) vượt quá tổng tiền khách đã trả (${totalPaid.toLocaleString('vi-VN')}đ).`
    );
  }

  if (type === 'refund_deposit') {
    const fromDep = Math.min(depositPaid, amount);
    depositPaid -= fromDep;
    guestPaid -= amount - fromDep;
  } else {
    // Default refund / transfer_out deducts guestPaid first, then remaining from depositPaid
    const fromGuest = Math.min(guestPaid, amount);
    guestPaid -= fromGuest;
    depositPaid -= amount - fromGuest;
  }

  return { depositPaid, guestPaid };
}

/**
 * Bug #2: Room Consolidation WITHOUT Double-Counting Revenue!
 * - Source Room A keeps its real stay revenue, sets `consolidatedInto` + `balanceTransferredOut` (guest balance -> 0đ).
 * - Target Room B adds `carriedBalance` to `transferredBalance` (payable by guest, EXCLUDED from P&L revenue!).
 */
export async function consolidateRoomIntoTarget(
  sourceBooking: Booking,
  targetBooking: Booking,
  actor: ActorInfo
): Promise<void> {
  const now = new Date().toISOString();
  const carriedBalance = Math.max(
    0,
    (sourceBooking.grossRoomTotal || 0) +
    (sourceBooking.serviceTotal || 0) +
    (sourceBooking.hourlySurcharge || 0) +
    (sourceBooking.transferredBalance || 0) -
    (sourceBooking.depositPaid || 0) -
    (sourceBooking.guestPaid || 0) -
    (sourceBooking.balanceTransferredOut || 0)
  );

  const mergedOccupants: Occupant[] = [
    ...targetBooking.occupants,
    ...sourceBooking.occupants.map((o) => ({ ...o, isPrimary: false })),
  ];
  const flags = computeOccupantFlags(mergedOccupants, targetBooking.checkOut);
  const nextTransferredBalance = (targetBooking.transferredBalance || 0) + carriedBalance;

  const srcOcc = buildBookingOccupancyInterval(sourceBooking, '14:00', '12:00', DEFAULT_CLEANING_BUFFER_MINUTES, now);
  const srcDates = getAffectedOccupancyDates(srcOcc.startAt, srcOcc.endAt, srcOcc.bufferMinutes);

  await runTransaction(db, async (tx) => {
    const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
      release: [{ roomId: sourceBooking.roomId, id: sourceBooking.id, dates: srcDates }],
    });
    applyOccupancyPlanInTransaction(tx, db, occPlan);
    tx.update(doc(db, 'bookings', sourceBooking.id), {
      status: 'checked_out',
      mergedIntoBookingId: targetBooking.id,
      consolidatedInto: targetBooking.id,
      balanceTransferredOut: (sourceBooking.balanceTransferredOut || 0) + carriedBalance,
      actualCheckOutAt: now,
      note: `Đã dồn khách & kết chuyển công nợ ${carriedBalance.toLocaleString('vi-VN')}đ sang P.${targetBooking.roomNumber} (${targetBooking.bookingCode}).`,
      updatedAt: now,
    });
    tx.update(doc(db, 'rooms', sourceBooking.roomId), {
      currentBookingId: null,
      hkStatus: 'dirty',
    });
    tx.update(doc(db, 'bookings', targetBooking.id), {
      occupants: mergedOccupants,
      ...flags,
      transferredBalance: nextTransferredBalance,
      mergedFromBookingIds: [...(targetBooking.mergedFromBookingIds || []), sourceBooking.id],
      note: `${targetBooking.note ? `${targetBooking.note} | ` : ''}Nhận kết chuyển công nợ ${carriedBalance.toLocaleString('vi-VN')}đ từ P.${sourceBooking.roomNumber} (${sourceBooking.bookingCode})`.trim(),
      updatedAt: now,
    });
  });

  await writeAuditLog({
    actionType: 'room_merge_consolidate',
    targetId: targetBooking.id,
    targetLabel: `Dồn P.${sourceBooking.roomNumber} -> P.${targetBooking.roomNumber} (Chuyển công nợ ${carriedBalance.toLocaleString('vi-VN')}đ, không tăng doanh thu ảo)`,
    previousState: {
      sourceBookingId: sourceBooking.id,
      sourceBalance: carriedBalance,
      targetTransferredBalance: targetBooking.transferredBalance || 0,
    },
    newState: {
      targetBookingId: targetBooking.id,
      targetTransferredBalance: nextTransferredBalance,
      occupantCount: flags.occupantCount,
    },
    reason: 'Ghép phòng dồn khách & kết chuyển công nợ sang trường transferredBalance riêng',
    actor,
  });
}

export async function recordTransaction(params: {
  booking?: Booking | null;
  groupId?: string | null;
  type: TransactionType;
  direction: 'in' | 'out';
  category: string;
  amount: number;
  method: PaymentMethod;
  date?: string;
  accountingLockDate?: string | null;
  allowUnlockedOverride?: boolean;
  postingStatus?: 'POSTED' | 'UNPOSTED';
  note?: string;
  actor: ActorInfo;
}): Promise<Transaction> {
  const now = new Date().toISOString();
  const txDate = params.date || todayISO();
  const postingStatus = params.postingStatus || 'POSTED';
  if (postingStatus !== 'UNPOSTED') {
    assertPeriodOpen(txDate, params.accountingLockDate, {
      allowUnlockedOverride: params.allowUnlockedOverride,
    });
  }

  const txId = generateId('tx');
  const amount = Math.max(0, Math.round(params.amount));
  const tx: Transaction = {
    id: txId,
    bookingId: params.booking?.id || null,
    bookingCode: params.booking?.bookingCode || null,
    roomNumber: params.booking?.roomNumber || null,
    groupId: params.groupId || params.booking?.groupId || null,
    type: params.type,
    direction: params.direction,
    category: params.category,
    amount,
    method: params.method,
    date: txDate,
    status: 'active',
    ...(params.type === 'expense' ? { postingStatus } : {}),
    createdAt: now,
    createdByUid: params.actor.uid,
    createdByName: params.actor.name,
    note: params.note?.trim() || '',
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'transactions', txId), tx);

  if (params.booking) {
    if (params.method === 'ota_debt') {
      batch.update(doc(db, 'bookings', params.booking.id), {
        paymentMethod: 'ota_debt',
        otaSettlementStatus: 'unsettled',
        updatedAt: now,
      });
    } else if (params.type === 'deposit' || params.type === 'payment' || params.type === 'refund') {
      const nextPaid = applyPaymentDelta(params.booking, params.type, amount);
      batch.update(doc(db, 'bookings', params.booking.id), {
        depositPaid: nextPaid.depositPaid,
        guestPaid: nextPaid.guestPaid,
        paidAmount: nextPaid.depositPaid + nextPaid.guestPaid,
        updatedAt: now,
      });
    }
  }
  await batch.commit();
  if (postingStatus !== 'UNPOSTED') {
    await recordTransactionToMonthlySummary({
      txRecord: tx,
      accountingLockDate: params.accountingLockDate,
      allowUnlockedOverride: params.allowUnlockedOverride,
    });
  }

  await writeAuditLog({
    actionType: `tx_${params.type}`,
    targetId: txId,
    targetLabel: `${params.category} — ${amount.toLocaleString('vi-VN')}đ`,
    newState: { amount, method: params.method, date: txDate, bookingCode: params.booking?.bookingCode || null },
    relatedTransactionIds: [txId],
    reason: params.note || params.category,
    actor: params.actor,
  });

  return tx;
}

export async function updateExpenseTransaction(params: {
  tx: Transaction;
  category: string;
  amount: number;
  method: PaymentMethod;
  date: string;
  note?: string;
  actor: ActorInfo;
  accountingLockDate?: string | null;
  allowUnlockedOverrideOld?: boolean;
  allowUnlockedOverrideNew?: boolean;
}): Promise<void> {
  const {
    tx,
    category,
    amount,
    method,
    date,
    note,
    actor,
    accountingLockDate,
    allowUnlockedOverrideOld,
    allowUnlockedOverrideNew,
  } = params;
  const cleanAmt = Math.max(0, Math.round(amount));
  const isPosted = tx.postingStatus !== 'UNPOSTED';
  if (isPosted) {
    assertPeriodOpen(tx.date, accountingLockDate, {
      allowUnlockedOverride: allowUnlockedOverrideOld,
    });
    assertPeriodOpen(date, accountingLockDate, {
      allowUnlockedOverride: allowUnlockedOverrideNew,
    });
  }

  await updateDoc(doc(db, 'transactions', tx.id), {
    category,
    amount: cleanAmt,
    method,
    date,
    note: note?.trim() || '',
  });

  if (isPosted) {
    const oldMonth = tx.date.slice(0, 7);
    const newMonth = date.slice(0, 7);
    const ts = Date.now();
    if (
      oldMonth === newMonth &&
      tx.category === category &&
      tx.method === method
    ) {
      const netDelta = cleanAmt - Math.round(tx.amount || 0);
      if (netDelta !== 0) {
        await applyExpenseAdjustmentToMonthlySummary({
          eventKey: `exp_edit_${tx.id}_${ts}`,
          eventType: 'expense_updated',
          businessDate: date,
          category,
          method,
          signedAmountDelta: netDelta,
          accountingLockDate,
          allowUnlockedOverride: allowUnlockedOverrideNew,
        });
      }
    } else {
      await applyExpenseAdjustmentToMonthlySummary({
        eventKey: `exp_edit_sub_${tx.id}_${ts}`,
        eventType: 'expense_updated_subtract_old',
        businessDate: tx.date,
        category: tx.category,
        method: tx.method,
        signedAmountDelta: -Math.round(tx.amount || 0),
        accountingLockDate,
        allowUnlockedOverride: allowUnlockedOverrideOld,
      });
      await applyExpenseAdjustmentToMonthlySummary({
        eventKey: `exp_edit_add_${tx.id}_${ts}`,
        eventType: 'expense_updated_add_new',
        businessDate: date,
        category,
        method,
        signedAmountDelta: cleanAmt,
        accountingLockDate,
        allowUnlockedOverride: allowUnlockedOverrideNew,
      });
    }
  }

  await writeAuditLog({
    actionType: 'expense_updated',
    targetId: tx.id,
    targetLabel: `${category} — ${cleanAmt.toLocaleString('vi-VN')}đ`,
    previousState: {
      category: tx.category,
      amount: tx.amount,
      method: tx.method,
      date: tx.date,
      note: tx.note || '',
      postingStatus: tx.postingStatus || 'POSTED',
    },
    newState: { category, amount: cleanAmt, method, date, note: note?.trim() || '' },
    relatedTransactionIds: [tx.id],
    reason: note?.trim() || 'Chỉnh sửa phiếu chi',
    actor,
  });
}

export async function deleteExpenseTransaction(params: {
  tx: Transaction;
  actor: ActorInfo;
  accountingLockDate?: string | null;
  allowUnlockedOverride?: boolean;
}): Promise<void> {
  const { tx, actor, accountingLockDate, allowUnlockedOverride } = params;
  const isPosted = tx.postingStatus !== 'UNPOSTED';
  if (isPosted) {
    assertPeriodOpen(tx.date, accountingLockDate, { allowUnlockedOverride });
  }

  await deleteDoc(doc(db, 'transactions', tx.id));

  if (isPosted) {
    await applyExpenseAdjustmentToMonthlySummary({
      eventKey: `exp_del_${tx.id}_${Date.now()}`,
      eventType: 'expense_deleted',
      businessDate: tx.date,
      category: tx.category,
      method: tx.method,
      signedAmountDelta: -Math.round(tx.amount || 0),
      accountingLockDate,
      allowUnlockedOverride,
    });
  }

  await writeAuditLog({
    actionType: 'expense_deleted',
    targetId: tx.id,
    targetLabel: `${tx.category} — ${Math.round(tx.amount || 0).toLocaleString('vi-VN')}đ`,
    previousState: {
      category: tx.category,
      amount: tx.amount,
      method: tx.method,
      date: tx.date,
      postingStatus: tx.postingStatus || 'POSTED',
    },
    relatedTransactionIds: [tx.id],
    reason: 'Xóa phiếu chi vận hành',
    actor,
  });
}

export async function postUnpostedExpenseTransactions(params: {
  txs: Transaction[];
  actor: ActorInfo;
  accountingLockDate?: string | null;
  allowUnlockedOverride?: boolean;
}): Promise<number> {
  const { txs, actor, accountingLockDate, allowUnlockedOverride } = params;
  let postedCount = 0;
  for (const tx of txs) {
    if (tx.postingStatus !== 'UNPOSTED') continue;
    assertPeriodOpen(tx.date, accountingLockDate, { allowUnlockedOverride });
    await updateDoc(doc(db, 'transactions', tx.id), {
      postingStatus: 'POSTED',
    });
    await recordTransactionToMonthlySummary({
      txRecord: { ...tx, postingStatus: 'POSTED' },
      accountingLockDate,
      allowUnlockedOverride,
    });
    postedCount += 1;
  }
  if (postedCount > 0) {
    await writeAuditLog({
      actionType: 'expense_posted',
      targetId: txs.map((t) => t.id).join(','),
      targetLabel: `Ghi sổ ${postedCount} phiếu chi`,
      relatedTransactionIds: txs.map((t) => t.id),
      reason: 'Ghi sổ phiếu chi treo sau khi mở khóa kỳ',
      actor,
    });
  }
  return postedCount;
}

interface GroupRoomBalanceState {
  booking: Booking;
  depositPaid: number;
  guestPaid: number;
  rawBalance: number; // > 0 means deficit, < 0 means surplus
}

function buildGroupRoomStates(
  bookings: Booking[],
  transactions: Transaction[]
): GroupRoomBalanceState[] {
  const active = bookings
    .filter((b) => b.status !== 'cancelled' && b.status !== 'no_show')
    .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }));

  return active.map((b) => {
    const bTxs = transactions.filter((t) => t.bookingId === b.id);
    const fin = getBookingFinancialSummary(b, bTxs);
    return {
      booking: b,
      depositPaid: fin.depositPaid,
      guestPaid: fin.guestPaid,
      rawBalance: fin.rawGuestBalanceAtHotel,
    };
  });
}

/**
 * Rebalances overpaid rooms against underpaid rooms within the same group using
 * internal_transfer_out / internal_transfer_in pairs.
 * NEVER creates refund transactions or virtual cash flows.
 */
export async function rebalanceGroupPayments(params: {
  bookings: Booking[];
  transactions: Transaction[];
  groupId?: string | null;
  groupCode?: string | null;
  date?: string;
  accountingLockDate?: string | null;
  actor: ActorInfo;
}): Promise<{
  transferredTotal: number;
  transfers: Array<{ fromRoom: string; toRoom: string; amount: number }>;
  updatedBookingIds: string[];
}> {
  const now = new Date().toISOString();
  const txDate = params.date || todayISO();
  assertPeriodOpen(txDate, params.accountingLockDate);

  const states = buildGroupRoomStates(params.bookings, params.transactions);
  const surplusRooms = states.filter((s) => s.rawBalance < 0);
  const deficitRooms = states.filter((s) => s.rawBalance > 0);

  if (surplusRooms.length === 0 || deficitRooms.length === 0) {
    return { transferredTotal: 0, transfers: [], updatedBookingIds: [] };
  }

  const batch = writeBatch(db);
  const transfers: Array<{ fromRoom: string; toRoom: string; amount: number }> = [];
  const relatedTxIds: string[] = [];
  const touchedIds = new Set<string>();
  let transferredTotal = 0;

  let sIdx = 0;
  let dIdx = 0;
  while (sIdx < surplusRooms.length && dIdx < deficitRooms.length) {
    const src = surplusRooms[sIdx];
    const dst = deficitRooms[dIdx];
    const avail = Math.max(0, -src.rawBalance);
    const need = Math.max(0, dst.rawBalance);
    const amt = Math.min(avail, need);

    if (amt <= 0) {
      if (avail <= 0) sIdx++;
      if (need <= 0) dIdx++;
      continue;
    }

    const outId = generateId('tx');
    const inId = generateId('tx');
    const txOut: Transaction = {
      id: outId,
      bookingId: src.booking.id,
      bookingCode: src.booking.bookingCode,
      roomNumber: src.booking.roomNumber,
      groupId: params.groupId || src.booking.groupId || null,
      type: 'internal_transfer_out',
      direction: 'out',
      category: `Kết chuyển nội bộ sang P.${dst.booking.roomNumber}`,
      amount: amt,
      method: 'bank_transfer',
      date: txDate,
      status: 'active',
      createdAt: now,
      createdByUid: params.actor.uid,
      createdByName: params.actor.name,
      note: `Điều chuyển nội bộ đoàn ${params.groupCode || ''} từ P.${src.booking.roomNumber} sang P.${dst.booking.roomNumber} (không sinh hoàn tiền)`.trim(),
    };
    const txIn: Transaction = {
      id: inId,
      bookingId: dst.booking.id,
      bookingCode: dst.booking.bookingCode,
      roomNumber: dst.booking.roomNumber,
      groupId: params.groupId || dst.booking.groupId || null,
      type: 'internal_transfer_in',
      direction: 'in',
      category: `Nhận kết chuyển nội bộ từ P.${src.booking.roomNumber}`,
      amount: amt,
      method: 'bank_transfer',
      date: txDate,
      status: 'active',
      createdAt: now,
      createdByUid: params.actor.uid,
      createdByName: params.actor.name,
      note: `Nhận điều chuyển nội bộ đoàn ${params.groupCode || ''} từ P.${src.booking.roomNumber} (không sinh hoàn tiền)`.trim(),
    };

    batch.set(doc(db, 'transactions', outId), txOut);
    batch.set(doc(db, 'transactions', inId), txIn);
    relatedTxIds.push(outId, inId);

    const nextSrcPaid = applyPaymentDelta(
      { depositPaid: src.depositPaid, guestPaid: src.guestPaid },
      'transfer_out',
      amt
    );
    src.depositPaid = nextSrcPaid.depositPaid;
    src.guestPaid = nextSrcPaid.guestPaid;
    src.rawBalance += amt;

    dst.guestPaid += amt;
    dst.rawBalance -= amt;

    touchedIds.add(src.booking.id);
    touchedIds.add(dst.booking.id);
    transfers.push({
      fromRoom: src.booking.roomNumber,
      toRoom: dst.booking.roomNumber,
      amount: amt,
    });
    transferredTotal += amt;

    if (src.rawBalance >= 0) sIdx++;
    if (dst.rawBalance <= 0) dIdx++;
  }

  if (transferredTotal === 0) {
    return { transferredTotal: 0, transfers: [], updatedBookingIds: [] };
  }

  for (const st of states) {
    if (!touchedIds.has(st.booking.id)) continue;
    batch.update(doc(db, 'bookings', st.booking.id), {
      depositPaid: st.depositPaid,
      guestPaid: st.guestPaid,
      paidAmount: st.depositPaid + st.guestPaid,
      updatedAt: now,
    });
  }

  await batch.commit();

  await writeAuditLog({
    actionType: 'group_internal_transfer',
    targetId: params.groupId || states[0]?.booking.id || 'group',
    targetLabel: `Phân bổ nội bộ đoàn ${params.groupCode || ''} — ${transferredTotal.toLocaleString('vi-VN')}đ (0đ hoàn tiền)`.trim(),
    newState: { transferredTotal, transfers },
    relatedTransactionIds: relatedTxIds,
    reason: 'Cân đối khoản đã thu giữa các phòng trong đoàn bằng bút toán chuyển nội bộ',
    actor: params.actor,
  });

  return {
    transferredTotal,
    transfers,
    updatedBookingIds: Array.from(touchedIds),
  };
}

/**
 * Records a single group-level payment/deposit collection.
 * Automatically offsets any internal room surplus against deficit rooms first via
 * internal_transfer_out / internal_transfer_in (0đ refund), then records ONLY the
 * newly collected cash/bank/card/ota_debt onto the remaining deficit rooms.
 */
export async function updateBookingTransaction(params: {
  tx: Transaction;
  scopeBookings: Booking[];
  scopeTransactions: Transaction[];
  amount: number;
  date: string;
  method: PaymentMethod;
  targetBookingId: string;
  note?: string;
  actor: ActorInfo;
  isOwnerOrAdmin?: boolean;
  accountingLockDate?: string | null;
  allowUnlockedOverrideOld?: boolean;
  allowUnlockedOverrideNew?: boolean;
}): Promise<Transaction> {
  const {
    tx,
    scopeBookings,
    scopeTransactions,
    amount,
    date,
    method,
    targetBookingId,
    note,
    actor,
    isOwnerOrAdmin,
    accountingLockDate,
    allowUnlockedOverrideOld,
    allowUnlockedOverrideNew,
  } = params;

  if (tx.status !== 'active') {
    throw new Error('Không thể chỉnh sửa giao dịch đã hủy/đảo.');
  }
  if (tx.type !== 'payment' && tx.type !== 'deposit' && tx.type !== 'refund') {
    throw new Error('Chỉ hỗ trợ chỉnh sửa phiếu Thu thanh toán, Tiền cọc hoặc Hoàn tiền.');
  }

  const cleanAmount = Math.round(Number(amount) || 0);
  if (cleanAmount <= 0) {
    throw new Error('Số tiền thanh toán phải lớn hơn 0.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Ngày thanh toán không hợp lệ (YYYY-MM-DD).');
  }

  const targetBooking = scopeBookings.find((b) => b.id === targetBookingId);
  if (!targetBooking) {
    throw new Error('Không tìm thấy phòng áp dụng hợp lệ trong đơn/đoàn.');
  }
  const sourceBooking = tx.bookingId
    ? scopeBookings.find((b) => b.id === tx.bookingId)
    : undefined;

  // Rule 1 & 2: Checked-out bookings require either Reopened billing mode OR Owner/Admin role
  const checkBookingEditable = (b: Booking | undefined) => {
    if (!b) return;
    if (b.status === 'checked_out' && !b.isBillingReopened && !isOwnerOrAdmin) {
      throw new Error(
        `Đơn P.${b.roomNumber} đã trả phòng. Vui lòng bấm "Mở lại đơn đã trả phòng" hoặc dùng tài khoản Chủ khách sạn để chỉnh sửa phiếu thanh toán.`
      );
    }
  };
  checkBookingEditable(sourceBooking);
  if (targetBooking.id !== sourceBooking?.id) {
    checkBookingEditable(targetBooking);
  }

  // Rule 3: Accounting Period Lock on BOTH oldMonth and newMonth
  assertPeriodOpen(tx.date, accountingLockDate, {
    allowUnlockedOverride: allowUnlockedOverrideOld,
  });
  assertPeriodOpen(date, accountingLockDate, {
    allowUnlockedOverride: allowUnlockedOverrideNew,
  });

  const now = new Date().toISOString();
  const cleanNote = note?.trim() || '';
  const editEntry = {
    editedAt: now,
    editedByUid: actor.uid,
    editedByName: actor.name,
    oldAmount: tx.amount,
    newAmount: cleanAmount,
    oldDate: tx.date,
    newDate: date,
    oldMethod: tx.method,
    newMethod: method,
    oldBookingId: tx.bookingId || null,
    newBookingId: targetBooking.id,
    oldRoomNumber: tx.roomNumber || null,
    newRoomNumber: targetBooking.roomNumber,
    oldNote: tx.note || '',
    newNote: cleanNote,
  };

  const updatedTx: Transaction = {
    ...tx,
    amount: cleanAmount,
    date,
    method,
    bookingId: targetBooking.id,
    bookingCode: targetBooking.bookingCode,
    roomNumber: targetBooking.roomNumber,
    note: cleanNote,
    updatedAt: now,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    editHistory: [...(tx.editHistory || []), editEntry],
  };

  const batch = writeBatch(db);
  batch.update(doc(db, 'transactions', tx.id), {
    amount: cleanAmount,
    date,
    method,
    bookingId: targetBooking.id,
    bookingCode: targetBooking.bookingCode,
    roomNumber: targetBooking.roomNumber,
    note: cleanNote,
    updatedAt: now,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    editHistory: updatedTx.editHistory,
  });

  // Recompute depositPaid / guestPaid / paidAmount from active deduplicated transactions for affected bookings
  const affectedIds = new Set<string>(
    [sourceBooking?.id, targetBooking.id].filter((id): id is string => Boolean(id))
  );
  const replacedTxs = scopeTransactions.map((item) => (item.id === tx.id ? updatedTx : item));
  if (!replacedTxs.some((item) => item.id === tx.id)) {
    replacedTxs.push(updatedTx);
  }

  for (const bId of affectedIds) {
    let depositPaid = 0;
    let guestPaid = 0;
    for (const item of replacedTxs) {
      if (item.status !== 'active' || item.bookingId !== bId) continue;
      if (item.method === 'ota_debt') continue;
      if (item.type === 'deposit') {
        depositPaid += Math.round(item.amount || 0);
      } else if (item.type === 'payment') {
        guestPaid += Math.round(item.amount || 0);
      } else if (item.type === 'refund') {
        guestPaid -= Math.round(item.amount || 0);
      } else if (item.type === 'internal_transfer_in' || item.type === 'deposit_transfer_in') {
        guestPaid += Math.round(item.amount || 0);
      } else if (item.type === 'internal_transfer_out' || item.type === 'deposit_transfer_out') {
        guestPaid -= Math.round(item.amount || 0);
      }
    }
    const bookingUpdate: Partial<Booking> = {
      depositPaid,
      guestPaid,
      paidAmount: depositPaid + guestPaid,
      updatedAt: now,
    };
    if (bId === targetBooking.id && method === 'ota_debt') {
      bookingUpdate.paymentMethod = 'ota_debt';
      bookingUpdate.otaSettlementStatus = 'unsettled';
    }
    batch.update(doc(db, 'bookings', bId), bookingUpdate);
  }

  await batch.commit();

  await recordBookingTransactionEditToMonthlySummary({
    oldTx: tx,
    newTx: updatedTx,
    accountingLockDate,
    allowUnlockedOverrideOld,
    allowUnlockedOverrideNew,
  });

  await writeAuditLog({
    actionType: 'edit_payment_transaction',
    targetId: tx.id,
    targetLabel: `${tx.category} (P.${targetBooking.roomNumber}) — ${tx.amount.toLocaleString('vi-VN')}đ → ${cleanAmount.toLocaleString('vi-VN')}đ`,
    previousState: {
      amount: tx.amount,
      date: tx.date,
      method: tx.method,
      bookingId: tx.bookingId || null,
      roomNumber: tx.roomNumber || null,
      note: tx.note || '',
    },
    newState: {
      amount: cleanAmount,
      date,
      method,
      bookingId: targetBooking.id,
      roomNumber: targetBooking.roomNumber,
      note: cleanNote,
    },
    relatedTransactionIds: [tx.id],
    reason: cleanNote || 'Chỉnh sửa phiếu thanh toán đơn đặt phòng',
    actor,
  });

  return updatedTx;
}

export async function recordGroupTransaction(params: {
  bookings: Booking[];
  transactions: Transaction[];
  groupId?: string | null;
  groupCode?: string | null;
  type: 'payment' | 'deposit';
  amount: number;
  method: PaymentMethod;
  date?: string;
  accountingLockDate?: string | null;
  allowUnlockedOverride?: boolean;
  note?: string;
  actor: ActorInfo;
}): Promise<{
  createdTransactions: Transaction[];
  internalTransferTotal: number;
  updatedBookingIds: string[];
}> {
  const now = new Date().toISOString();
  const txDate = params.date || todayISO();
  assertPeriodOpen(txDate, params.accountingLockDate, {
    allowUnlockedOverride: params.allowUnlockedOverride,
  });

  const totalInputAmount = Math.max(0, Math.round(params.amount));
  if (totalInputAmount <= 0) {
    throw new Error('Vui lòng nhập số tiền lớn hơn 0');
  }

  const states = buildGroupRoomStates(params.bookings, params.transactions);
  if (states.length === 0) {
    throw new Error('Không tìm thấy phòng hợp lệ trong đoàn để ghi nhận thanh toán');
  }

  const batch = writeBatch(db);
  const touchedIds = new Set<string>();
  const internalTxIds: string[] = [];
  let internalTransferTotal = 0;

  // Step 1: Offset any internal surplus against deficit rooms first (zero refund!)
  const surplusRooms = states.filter((s) => s.rawBalance < 0);
  const deficitRooms = states.filter((s) => s.rawBalance > 0);
  let sIdx = 0;
  let dIdx = 0;
  while (sIdx < surplusRooms.length && dIdx < deficitRooms.length) {
    const src = surplusRooms[sIdx];
    const dst = deficitRooms[dIdx];
    const avail = Math.max(0, -src.rawBalance);
    const need = Math.max(0, dst.rawBalance);
    const amt = Math.min(avail, need);

    if (amt <= 0) {
      if (avail <= 0) sIdx++;
      if (need <= 0) dIdx++;
      continue;
    }

    const outId = generateId('tx');
    const inId = generateId('tx');
    batch.set(doc(db, 'transactions', outId), {
      id: outId,
      bookingId: src.booking.id,
      bookingCode: src.booking.bookingCode,
      roomNumber: src.booking.roomNumber,
      groupId: params.groupId || src.booking.groupId || null,
      type: 'internal_transfer_out',
      direction: 'out',
      category: `Kết chuyển nội bộ sang P.${dst.booking.roomNumber}`,
      amount: amt,
      method: 'bank_transfer',
      date: txDate,
      status: 'active',
      createdAt: now,
      createdByUid: params.actor.uid,
      createdByName: params.actor.name,
      note: `Bù trừ nội bộ đoàn ${params.groupCode || ''} khi thu cả đoàn`.trim(),
    } satisfies Transaction);
    batch.set(doc(db, 'transactions', inId), {
      id: inId,
      bookingId: dst.booking.id,
      bookingCode: dst.booking.bookingCode,
      roomNumber: dst.booking.roomNumber,
      groupId: params.groupId || dst.booking.groupId || null,
      type: 'internal_transfer_in',
      direction: 'in',
      category: `Nhận kết chuyển nội bộ từ P.${src.booking.roomNumber}`,
      amount: amt,
      method: 'bank_transfer',
      date: txDate,
      status: 'active',
      createdAt: now,
      createdByUid: params.actor.uid,
      createdByName: params.actor.name,
      note: `Bù trừ nội bộ đoàn ${params.groupCode || ''} khi thu cả đoàn`.trim(),
    } satisfies Transaction);

    internalTxIds.push(outId, inId);
    const nextSrcPaid = applyPaymentDelta(
      { depositPaid: src.depositPaid, guestPaid: src.guestPaid },
      'transfer_out',
      amt
    );
    src.depositPaid = nextSrcPaid.depositPaid;
    src.guestPaid = nextSrcPaid.guestPaid;
    src.rawBalance += amt;

    dst.guestPaid += amt;
    dst.rawBalance -= amt;

    touchedIds.add(src.booking.id);
    touchedIds.add(dst.booking.id);
    internalTransferTotal += amt;

    if (src.rawBalance >= 0) sIdx++;
    if (dst.rawBalance <= 0) dIdx++;
  }

  // Step 2: Allocate ONLY the newly collected amount onto remaining deficit rooms
  const createdTransactions: Transaction[] = [];
  let remainingToAllocate = totalInputAmount;
  const remainingDeficitRooms = states.filter((s) => s.rawBalance > 0);
  const category = params.type === 'deposit' ? 'Tiền cọc đoàn' : 'Thanh toán tiền phòng đoàn';

  const allocateToRoom = (target: GroupRoomBalanceState, alloc: number) => {
    const txId = generateId('tx');
    const tx: Transaction = {
      id: txId,
      bookingId: target.booking.id,
      bookingCode: target.booking.bookingCode,
      roomNumber: target.booking.roomNumber,
      groupId: params.groupId || target.booking.groupId || null,
      type: params.type,
      direction: 'in',
      category,
      amount: alloc,
      method: params.method,
      date: txDate,
      status: 'active',
      createdAt: now,
      createdByUid: params.actor.uid,
      createdByName: params.actor.name,
      note: params.note?.trim() || `Thu cả đoàn ${params.groupCode || ''}`.trim(),
    };
    batch.set(doc(db, 'transactions', txId), tx);
    createdTransactions.push(tx);
    touchedIds.add(target.booking.id);

    if (params.method !== 'ota_debt') {
      const nextPaid = applyPaymentDelta(
        { depositPaid: target.depositPaid, guestPaid: target.guestPaid },
        params.type,
        alloc
      );
      target.depositPaid = nextPaid.depositPaid;
      target.guestPaid = nextPaid.guestPaid;
      target.rawBalance -= alloc;
    }
  };

  for (const target of remainingDeficitRooms) {
    if (remainingToAllocate <= 0) break;
    const alloc = Math.min(remainingToAllocate, target.rawBalance);
    if (alloc > 0) {
      allocateToRoom(target, alloc);
      remainingToAllocate -= alloc;
    }
  }

  // If collected amount exceeds total group deficit (or group already balanced), attach remainder to first room
  if (remainingToAllocate > 0) {
    allocateToRoom(states[0], remainingToAllocate);
    remainingToAllocate = 0;
  }

  for (const st of states) {
    if (!touchedIds.has(st.booking.id)) continue;
    if (params.method === 'ota_debt') {
      batch.update(doc(db, 'bookings', st.booking.id), {
        paymentMethod: 'ota_debt',
        otaSettlementStatus: 'unsettled',
        updatedAt: now,
      });
    } else {
      batch.update(doc(db, 'bookings', st.booking.id), {
        depositPaid: st.depositPaid,
        guestPaid: st.guestPaid,
        paidAmount: st.depositPaid + st.guestPaid,
        updatedAt: now,
      });
    }
  }

  await batch.commit();

  // Update monthly_summaries ONLY for newly collected transactions (never internal transfers!)
  for (const tx of createdTransactions) {
    await recordTransactionToMonthlySummary({
      txRecord: tx,
      accountingLockDate: params.accountingLockDate,
      allowUnlockedOverride: params.allowUnlockedOverride,
    });
  }

  await writeAuditLog({
    actionType: `group_tx_${params.type}`,
    targetId: params.groupId || states[0].booking.id,
    targetLabel: `${category} (${params.groupCode || `${states.length} phòng`}) — ${totalInputAmount.toLocaleString('vi-VN')}đ`,
    newState: {
      amount: totalInputAmount,
      method: params.method,
      date: txDate,
      internalTransferTotal,
      allocatedRooms: createdTransactions.map((t) => ({ room: t.roomNumber, amount: t.amount })),
    },
    relatedTransactionIds: [...internalTxIds, ...createdTransactions.map((t) => t.id)],
    reason: params.note || category,
    actor: params.actor,
  });

  return {
    createdTransactions,
    internalTransferTotal,
    updatedBookingIds: Array.from(touchedIds),
  };
}

export async function undoBookingAction(params: {
  booking: Booking;
  reason: string;
  actor: ActorInfo;
  overridePrevState?: Record<string, unknown>;
}): Promise<void> {
  // Bug #6: Permanently block quick-undo bypass for check_in / check_out / early_checkout
  const snapAction = (params.booking.lastActionSnapshot as { action?: string } | null)?.action;
  if (snapAction === 'check_in' || snapAction === 'check_out' || snapAction === 'early_checkout') {
    throw new Error(
      'Không được hoàn tác nhanh Nhận/Trả phòng. Vui lòng dùng đúng luồng "Đảo Check-in nhầm" (chọn phòng Sạch/Bẩn) hoặc "Mở lại đơn đã Check-out" (quyền Chủ KS/Quản lý).'
    );
  }
  const snapshot =
    params.overridePrevState ||
    ((params.booking.lastActionSnapshot as { prevState?: Record<string, unknown> } | null)
      ?.prevState as Record<string, unknown> | undefined);

  if (!snapshot) {
    throw new Error('Không tìm thấy trạng thái trước đó để hoàn tác.');
  }

  const now = new Date().toISOString();
  const prevStatus = (snapshot.status || snapshot.oldStatus) as Booking['status'] | undefined;
  if (
    (params.booking.status === 'in_house' && prevStatus === 'reserved') ||
    (params.booking.status === 'checked_out' && prevStatus === 'in_house')
  ) {
    throw new Error(
      'Thao tác Đảo Check-in hoặc Mở lại đơn Đã trả phòng bắt buộc thực hiện qua quy trình kiểm soát kế toán.'
    );
  }
  const updatePayload: Record<string, unknown> = {
    updatedAt: now,
    lastActionSnapshot: null,
  };
  if (prevStatus) updatePayload.status = prevStatus;
  if ('checkOut' in snapshot) updatePayload.checkOut = snapshot.checkOut;
  if ('dailyRates' in snapshot) updatePayload.dailyRates = snapshot.dailyRates;
  if ('nights' in snapshot) updatePayload.nights = snapshot.nights;
  if ('grossRoomTotal' in snapshot) updatePayload.grossRoomTotal = snapshot.grossRoomTotal;
  if ('netRoomTotal' in snapshot) updatePayload.netRoomTotal = snapshot.netRoomTotal;
  if ('actualCheckInAt' in snapshot) updatePayload.actualCheckInAt = snapshot.actualCheckInAt;
  if ('actualCheckOutAt' in snapshot) updatePayload.actualCheckOutAt = snapshot.actualCheckOutAt;
  if ('oldRoomId' in snapshot && snapshot.oldRoomId) {
    updatePayload.roomId = snapshot.oldRoomId;
    updatePayload.roomNumber = snapshot.oldRoomNumber;
  }

  // v2.2.2 BUG-02: Seal undoBookingAction through atomic runTransaction() + room_occupancy
  const targetRoomId = String(updatePayload.roomId || params.booking.roomId);
  const targetRoomNumber = String(updatePayload.roomNumber || params.booking.roomNumber);
  const nextStatus = (prevStatus || params.booking.status) as Booking['status'];
  const nextCheckOut = String(updatePayload.checkOut || params.booking.checkOut);
  const curBlocking = params.booking.status === 'reserved' || params.booking.status === 'in_house';
  const nextBlocking = nextStatus === 'reserved' || nextStatus === 'in_house';

  const curIv = buildBookingOccupancyInterval(params.booking, '14:00', '12:00', DEFAULT_CLEANING_BUFFER_MINUTES, now);
  const curDates = getAffectedOccupancyDates(curIv.startAt, curIv.endAt, curIv.bufferMinutes);
  const nextIv = buildBookingOccupancyInterval(
    {
      id: params.booking.id,
      bookingMode: params.booking.bookingMode,
      checkIn: params.booking.checkIn,
      checkOut: nextCheckOut,
      checkInTime: params.booking.checkInTime,
      checkOutTime: params.booking.checkOutTime,
      hourlyHours: params.booking.hourlyHours,
    },
    '14:00',
    '12:00',
    DEFAULT_CLEANING_BUFFER_MINUTES,
    now
  );

  await runTransaction(db, async (tx) => {
    const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
      release: curBlocking ? [{ roomId: params.booking.roomId, id: params.booking.id, dates: curDates }] : [],
      reserve: nextBlocking ? [{ roomId: targetRoomId, roomNumber: targetRoomNumber, interval: nextIv }] : [],
    });
    applyOccupancyPlanInTransaction(tx, db, occPlan);

    tx.update(
      doc(db, 'bookings', params.booking.id),
      updatePayload as UpdateData<DocumentData>
    );

    if (prevStatus === 'in_house') {
      tx.update(doc(db, 'rooms', targetRoomId), {
        currentBookingId: params.booking.id,
        hkStatus: 'clean',
      });
    } else if (prevStatus === 'reserved') {
      tx.update(doc(db, 'rooms', targetRoomId), {
        currentBookingId: null,
      });
    }
  });

  await writeAuditLog({
    actionType: 'undo_action',
    targetId: params.booking.id,
    targetLabel: `Hoàn tác ${params.booking.bookingCode} (P.${params.booking.roomNumber})`,
    previousState: { status: params.booking.status },
    newState: snapshot,
    reason: params.reason.trim() || 'Hoàn tác thao tác lễ tân',
    actor: params.actor,
  });
}

/**
 * Immutable Accounting Reversal (v2.0.0):
 * Original transaction documents are NEVER edited or deleted (enforced by firestore.rules).
 * Instead, creates a brand-new offsetting reversal transaction with opposite direction
 * and updates booking paid totals + writes `audit_logs`.
 */
export async function voidTransactionWithUndo(params: {
  tx: Transaction;
  booking?: Booking | null;
  reason: string;
  actor: ActorInfo;
}): Promise<void> {
  if (params.tx.type === 'reversal') {
    throw new Error('Không thể đảo ngược một bút toán đối ứng.');
  }
  const now = new Date().toISOString();
  const revId = generateId('txrev');
  const reversalTx: Transaction = {
    id: revId,
    bookingId: params.tx.bookingId || null,
    bookingCode: params.tx.bookingCode || null,
    roomNumber: params.tx.roomNumber || null,
    groupId: params.tx.groupId || null,
    payoutBatchId: params.tx.payoutBatchId || null,
    roomMaintenanceId: params.tx.roomMaintenanceId || null,
    reversalOfTxId: params.tx.id,
    type: 'reversal',
    direction: params.tx.direction === 'in' ? 'out' : 'in',
    category: `Bút toán đối ứng (Hủy: ${params.tx.category})`,
    amount: params.tx.amount,
    method: params.tx.method,
    date: todayISO(),
    status: 'active',
    voidReason: params.reason.trim() || 'Hoàn tác giao dịch bằng bút toán đối ứng',
    createdAt: now,
    createdByUid: params.actor.uid,
    createdByName: params.actor.name,
    note: `Đối ứng giao dịch #${params.tx.id.slice(-6)} — Lý do: ${params.reason.trim()}`,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'transactions', revId), reversalTx);

  if (params.booking && params.tx.method !== 'ota_debt') {
    if (params.tx.type === 'deposit') {
      batch.update(doc(db, 'bookings', params.booking.id), {
        depositPaid: Math.max(0, (params.booking.depositPaid || 0) - params.tx.amount),
        updatedAt: now,
      });
    } else if (params.tx.type === 'payment') {
      batch.update(doc(db, 'bookings', params.booking.id), {
        guestPaid: Math.max(0, (params.booking.guestPaid || 0) - params.tx.amount),
        updatedAt: now,
      });
    }
  }

  await batch.commit();

  await writeAuditLog({
    actionType: 'void_transaction',
    targetId: params.tx.id,
    targetLabel: `Bút toán đối ứng ${params.tx.category} (${params.tx.amount.toLocaleString('vi-VN')}đ)`,
    previousState: { originalTxId: params.tx.id, amount: params.tx.amount, direction: params.tx.direction },
    newState: { reversalTxId: revId, direction: reversalTx.direction },
    reason: params.reason.trim() || 'Lập bút toán đối ứng hoàn tác giao dịch',
    actor: params.actor,
  });
}

export async function createOtaPayoutBatch(params: {
  otaChannel: string;
  payoutDate: string;
  bookings: Booking[];
  appliedAdjustments?: OtaAdjustment[];
  actualReceivedAmount: number;
  accountingLockDate?: string | null;
  note?: string;
  actor: ActorInfo;
}): Promise<OtaPayoutBatch> {
  if (params.bookings.length === 0) throw new Error('Chưa chọn đơn OTA nào để gạch nợ.');
  assertPeriodOpen(params.payoutDate, params.accountingLockDate);

  const now = new Date().toISOString();
  const batchId = generateId('otabatch');
  const batchCode = generateCode('OTA');
  const rawBookingsTotal = params.bookings.reduce((s, b) => s + (b.grossRoomTotal || 0), 0);
  const adjustments = params.appliedAdjustments || [];
  const adjTotal = adjustments.reduce((s, a) => s + (a.adjustmentAmount || 0), 0);
  const expectedNetTotal = Math.max(0, rawBookingsTotal + adjTotal);
  const actual = Math.max(0, Math.round(params.actualReceivedAmount));
  const bankFeeDiff = expectedNetTotal - actual;

  const payoutBatch: OtaPayoutBatch = {
    id: batchId,
    batchCode,
    otaChannel: params.otaChannel,
    payoutDate: params.payoutDate,
    bookingIds: params.bookings.map((b) => b.id),
    bookingCodes: params.bookings.map((b) => b.bookingCode),
    expectedNetTotal,
    actualReceivedAmount: actual,
    bankFeeDiff,
    note: params.note?.trim() || '',
    createdAt: now,
    createdBy: params.actor.name,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'ota_payout_batches', batchId), payoutBatch);
  for (const b of params.bookings) {
    batch.update(doc(db, 'bookings', b.id), {
      otaSettlementStatus: 'settled',
      payoutBatchId: batchId,
      updatedAt: now,
    });
  }
  // Bug #11b: Atomically settle all selected pending OTA adjustments in the SAME writeBatch
  for (const adj of adjustments) {
    batch.update(doc(db, 'ota_adjustments', adj.id), {
      status: 'settled',
      appliedBatchId: batchCode,
    });
  }

  const txId = generateId('tx');
  const tx: Transaction = {
    id: txId,
    payoutBatchId: batchId,
    type: 'ota_payout',
    direction: 'in',
    category: `OTA thanh toán công nợ (${params.otaChannel})`,
    amount: actual,
    method: 'bank_transfer',
    date: params.payoutDate,
    status: 'active',
    createdAt: now,
    createdByUid: params.actor.uid,
    createdByName: params.actor.name,
    note: `Lô ${batchCode} (${params.bookings.length} đơn${adjustments.length > 0 ? `, cấn trừ ${adjustments.length} điều chỉnh ${adjTotal.toLocaleString('vi-VN')}đ` : ''
      })${bankFeeDiff !== 0 ? ` — Chênh lệch: ${bankFeeDiff.toLocaleString('vi-VN')}đ` : ''}`,
  };
  batch.set(doc(db, 'transactions', txId), tx);

  await batch.commit();
  await recordTransactionToMonthlySummary({
    txRecord: tx,
  });

  await writeAuditLog({
    actionType: 'ota_payout_batch',
    targetId: batchId,
    targetLabel: `${batchCode} — ${params.otaChannel} (${params.bookings.length} đơn)`,
    newState: {
      expectedNetTotal,
      appliedAdjustmentIds: adjustments.map((a) => a.id),
      adjTotal,
      actualReceivedAmount: actual,
      bankFeeDiff,
    },
    relatedTransactionIds: [txId],
    reason: 'Gạch nợ đối soát chuyển khoản OTA theo lô',
    actor: params.actor,
  });

  return payoutBatch;
}

export async function updateRoomHkStatus(
  room: Room,
  hkStatus: HousekeepingStatus,
  actor: ActorInfo,
  note?: string
): Promise<void> {
  const now = new Date().toISOString();
  await updateDoc(doc(db, 'rooms', room.id), {
    hkStatus,
    housekeepingStatus: hkStatus.toUpperCase() as 'CLEAN' | 'DIRTY' | 'CLEANING' | 'MAINTENANCE',
    housekeepingUpdatedAt: now,
    housekeepingUpdatedBy: actor.name,
    ...(note !== undefined ? { note, housekeepingNote: note } : {}),
  });
  await writeAuditLog({
    actionType: 'housekeeping_update',
    targetId: room.id,
    targetLabel: `P.${room.roomNumber} -> ${hkStatus}`,
    previousState: { hkStatus: room.hkStatus },
    newState: { hkStatus },
    reason: note || 'Cập nhật trạng thái buồng phòng',
    actor,
  });
}

export async function markRoomDailyCleaned(
  room: Room,
  dateISO: string,
  actor: ActorInfo
): Promise<void> {
  const now = new Date().toISOString();
  await updateDoc(doc(db, 'rooms', room.id), {
    dailyCleanedDate: dateISO,
    housekeepingUpdatedAt: now,
    housekeepingUpdatedBy: actor.name,
  });
  await writeAuditLog({
    actionType: 'housekeeping_daily_clean',
    targetId: room.id,
    targetLabel: `P.${room.roomNumber} đã dọn lưu trú (${dateISO})`,
    newState: { dailyCleanedDate: dateISO },
    reason: 'Đánh dấu đã dọn vệ sinh lưu trú trong ngày',
    actor,
  });
}

export async function createRoomMaintenance(params: {
  room: Room;
  issueTitle: string;
  description: string;
  cost: number;
  maintenanceFrom?: string;
  maintenanceTo?: string;
  markRoomAsMaintenance: boolean;
  isCompletedNow: boolean;
  paymentMethod: PaymentMethod;
  accountingLockDate?: string | null;
  actor: ActorInfo;
}): Promise<RoomMaintenance> {
  const now = new Date().toISOString();
  const today = todayISO();
  const id = generateId('mnt');
  const cleanCost = Math.max(0, Math.round(params.cost || 0));
  const mFrom = params.maintenanceFrom || today;
  const mTo = params.maintenanceTo && params.maintenanceTo >= mFrom ? params.maintenanceTo : mFrom;
  let txId: string | null = null;

  if (cleanCost > 0) {
    assertPeriodOpen(today, params.accountingLockDate);
  }

  const maint: RoomMaintenance = {
    id,
    roomId: params.room.id,
    roomNumber: params.room.roomNumber,
    issueTitle: params.issueTitle.trim(),
    description: params.description.trim(),
    cost: cleanCost,
    transactionId: txId,
    status: params.isCompletedNow ? 'completed' : 'pending',
    maintenanceFrom: mFrom,
    maintenanceTo: mTo,
    reportedAt: now,
    completedAt: params.isCompletedNow ? now : null,
    performedBy: params.actor.name,
  };

  if (cleanCost > 0) {
    txId = generateId('tx');
    maint.transactionId = txId;
  }

  // v2.2.2 BUG-02: Reserve room_occupancy atomically when maintenance is active (!isCompletedNow)
  let expTx: Transaction | null = null;
  await runTransaction(db, async (tx) => {
    if (!params.isCompletedNow) {
      const mIv = buildMaintenanceOccupancyInterval(maint, now);
      const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
        reserve: [{ roomId: params.room.id, roomNumber: params.room.roomNumber, interval: mIv }],
      });
      applyOccupancyPlanInTransaction(tx, db, occPlan);
    }

    if (cleanCost > 0 && txId) {
      expTx = {
        id: txId,
        roomNumber: params.room.roomNumber,
        roomMaintenanceId: id,
        type: 'expense',
        direction: 'out',
        category: 'Sửa chữa & Bảo trì',
        amount: cleanCost,
        method: params.paymentMethod,
        date: today,
        status: 'active',
        createdAt: now,
        createdByUid: params.actor.uid,
        createdByName: params.actor.name,
        note: `Bảo trì P.${params.room.roomNumber}: ${params.issueTitle}`,
      };
      tx.set(doc(db, 'transactions', txId), expTx);
    }

    tx.set(doc(db, 'room_maintenances', id), stripUndefined(maint));

    if (params.markRoomAsMaintenance && !params.isCompletedNow) {
      tx.update(doc(db, 'rooms', params.room.id), { hkStatus: 'maintenance' });
    } else if (params.isCompletedNow && params.room.hkStatus === 'maintenance') {
      tx.update(doc(db, 'rooms', params.room.id), { hkStatus: 'clean' });
    }
  });

  if (expTx) {
    await recordTransactionToMonthlySummary({
      txRecord: expTx,
      accountingLockDate: params.accountingLockDate,
    });
  }

  await writeAuditLog({
    actionType: 'room_maintenance',
    targetId: id,
    targetLabel: `Bảo trì P.${params.room.roomNumber}: ${params.issueTitle}`,
    newState: { cost: cleanCost, status: maint.status },
    reason: params.description || params.issueTitle,
    actor: params.actor,
  });

  return maint;
}

export async function completeRoomMaintenance(
  maint: RoomMaintenance,
  room: Room | undefined,
  actor: ActorInfo
): Promise<void> {
  const now = new Date().toISOString();
  const mIv = buildMaintenanceOccupancyInterval(maint, now);
  const mDates = getAffectedOccupancyDates(mIv.startAt, mIv.endAt, 0);

  await runTransaction(db, async (tx) => {
    const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
      release: [{ roomId: maint.roomId, id: maint.id, dates: mDates }],
    });
    applyOccupancyPlanInTransaction(tx, db, occPlan);
    tx.update(doc(db, 'room_maintenances', maint.id), {
      status: 'completed',
      completedAt: now,
    });
    if (room && room.hkStatus === 'maintenance') {
      tx.update(doc(db, 'rooms', room.id), { hkStatus: 'clean' });
    }
  });

  await writeAuditLog({
    actionType: 'complete_maintenance',
    targetId: maint.id,
    targetLabel: `Hoàn tất bảo trì P.${maint.roomNumber}`,
    newState: { status: 'completed' },
    reason: maint.issueTitle,
    actor,
  });
}

export interface GuestDocumentGovernanceScan {
  totalDocs: number;
  activeDocsCount: number;
  prunedDocsCount: number;
  totalActiveBytes: number;
  docs: GuestDocument[];
  totalBytes: number;
  imageCount: number;
}

export async function scanGuestDocumentsGovernance(
  bookings: Booking[],
  cutoffDateISO: string,
  statusFilter: 'checked_out' | 'cancelled' | 'both' = 'checked_out'
): Promise<GuestDocumentGovernanceScan> {
  const allowedStatuses =
    statusFilter === 'both'
      ? new Set(['checked_out', 'cancelled'])
      : new Set([statusFilter]);

  const bookingById = new Map<string, Booking>();
  for (const b of bookings) {
    bookingById.set(b.id, b);
  }

  const snap = await getDocs(collection(db, 'guest_documents'));
  let totalDocs = 0;
  let activeDocsCount = 0;
  let prunedDocsCount = 0;
  let totalActiveBytes = 0;
  const activeDocs: Array<{ data: GuestDocument; count: number }> = [];
  const missingBookingIds = new Set<string>();

  snap.forEach((d) => {
    totalDocs += 1;
    const data = d.data() as GuestDocument;
    const count =
      (data.frontImageBase64 ? 1 : 0) +
      (data.backImageBase64 ? 1 : 0) +
      (data.entryStampImageBase64 ? 1 : 0);

    if (data.isPruned || data.isCleaned || count === 0) {
      prunedDocsCount += 1;
      return;
    }

    activeDocsCount += 1;
    totalActiveBytes += data.totalSizeBytes || 0;
    activeDocs.push({ data, count });
    if (data.bookingId && !bookingById.has(data.bookingId)) {
      missingBookingIds.add(data.bookingId);
    }
  });

  // Fetch missing historical bookings directly from Firestore in chunks of 30 (Hot State safe)
  const missingArr = Array.from(missingBookingIds);
  for (let i = 0; i < missingArr.length; i += 30) {
    const chunk = missingArr.slice(i, i + 30);
    const bSnap = await getDocs(
      query(collection(db, 'bookings'), where(documentId(), 'in', chunk))
    );
    bSnap.forEach((bd) => {
      bookingById.set(bd.id, bd.data() as Booking);
    });
  }

  const docs: GuestDocument[] = [];
  let totalBytes = 0;
  let imageCount = 0;

  for (const { data, count } of activeDocs) {
    const b = bookingById.get(data.bookingId);
    if (!b || !allowedStatuses.has(b.status)) continue;
    const refDate =
      b.status === 'cancelled'
        ? (b.cancelledAt || b.checkOut || '').slice(0, 10)
        : b.checkOut;
    if (refDate <= cutoffDateISO) {
      docs.push(data);
      totalBytes += data.totalSizeBytes || 0;
      imageCount += count;
    }
  }

  return {
    totalDocs,
    activeDocsCount,
    prunedDocsCount,
    totalActiveBytes,
    docs,
    totalBytes,
    imageCount,
  };
}

export async function scanOldGuestDocumentPhotos(
  bookings: Booking[],
  cutoffDateISO: string
): Promise<{ docs: GuestDocument[]; totalBytes: number; imageCount: number }> {
  const res = await scanGuestDocumentsGovernance(bookings, cutoffDateISO, 'checked_out');
  return { docs: res.docs, totalBytes: res.totalBytes, imageCount: res.imageCount };
}

export async function executeSafePruneGuestDocuments(params: {
  docsToClean: GuestDocument[];
  cutoffDateISO: string;
  backupBatchId: string;
  backupChecksum: string;
  actor: ActorInfo;
}): Promise<{ cleanedDocs: number; freedBytes: number }> {
  const { docsToClean, cutoffDateISO, backupBatchId, backupChecksum, actor } = params;
  if (!backupBatchId.trim() || !backupChecksum.trim()) {
    throw new Error('Bắt buộc xác minh tệp Media Archive (backupBatchId & SHA-256) trước khi dọn ảnh.');
  }

  const now = new Date().toISOString();
  let freedBytes = 0;

  for (let i = 0; i < docsToClean.length; i += 400) {
    const chunk = docsToClean.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const gd of chunk) {
      freedBytes += gd.totalSizeBytes || 0;
      batch.update(doc(db, 'guest_documents', gd.id), {
        frontImageBase64: null,
        backImageBase64: null,
        entryStampImageBase64: null,
        totalSizeBytes: 0,
        isPruned: true,
        prunedAt: now,
        prunedBy: actor.name,
        backupBatchId,
        backupChecksum,
        isCleaned: true,
        cleanedAt: now,
        cleanedBy: actor.name,
      });
    }
    await batch.commit();
  }

  await writeAuditLog({
    actionType: 'safe_prune_guest_documents',
    targetId: backupBatchId,
    targetLabel: `Dọn an toàn ${docsToClean.length} hồ sơ ảnh (Lô ${backupBatchId})`,
    newState: {
      eventCategory: 'SAFE_PRUNE_MEDIA',
      actorUid: actor.uid,
      actorName: actor.name,
      timestamp: now,
      batchId: backupBatchId,
      count: docsToClean.length,
      status: 'success',
      cleanedDocs: docsToClean.length,
      freedBytes,
      backupBatchId,
      backupChecksum,
      cutoffDateISO,
    },
    reason: `SuperAdmin dọn ảnh thủ công sau khi xác minh Media Archive ${backupBatchId}`,
    actor,
  });

  return { cleanedDocs: docsToClean.length, freedBytes };
}

export async function cleanupOldGuestDocumentPhotos(
  docsToClean: GuestDocument[],
  cutoffDateISO: string,
  actor: ActorInfo,
  backupBatchId = 'MANUAL_LEGACY',
  backupChecksum = 'MANUAL_LEGACY'
): Promise<{ cleanedDocs: number; freedBytes: number }> {
  return executeSafePruneGuestDocuments({
    docsToClean,
    cutoffDateISO,
    backupBatchId,
    backupChecksum,
    actor,
  });
}

// ==========================================
// Bug #8: Staff CRUD via Firebase Auth Email/Password + Secondary App (0 VND, ZERO passwordHash)
// ==========================================

export async function createStaffAccount(params: {
  username: string;
  password: string;
  fullName: string;
  phone: string;
  role: Exclude<StaffRole, 'superadmin'>;
  permissions?: StaffPermissions;
  actor: ActorInfo;
}): Promise<StaffUser> {
  const cleanUser = params.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (cleanUser.length < 3) {
    throw new Error('Tên đăng nhập cần tối thiểu 3 ký tự (chữ thường, số, không dấu/khoảng trắng).');
  }
  if (params.password.length < 6) {
    throw new Error('Mật khẩu Firebase Auth cần tối thiểu 6 ký tự.');
  }

  const dup = await getDocs(
    query(collection(db, 'staff_users'), where('username', '==', cleanUser))
  );
  if (!dup.empty) {
    throw new Error(`Tên đăng nhập "${cleanUser}" đã tồn tại.`);
  }

  const internalEmail = usernameToInternalEmail(cleanUser);
  const secondaryAuth = getStaffCreatorAuth();
  let newUid: string;
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, internalEmail, params.password);
    newUid = cred.user.uid;
    await firebaseSignOut(secondaryAuth);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/email-already-in-use') {
      throw new Error(
        `Tên đăng nhập "${cleanUser}" đã được đăng ký trong Firebase Auth. Vui lòng chọn tên đăng nhập khác (VD: ${cleanUser}2).`
      );
    }
    if (code === 'auth/weak-password') {
      throw new Error('Mật khẩu quá yếu (tối thiểu 6 ký tự).');
    }
    throw err;
  }

  const now = new Date().toISOString();
  const staff: StaffUser = {
    uid: newUid,
    username: cleanUser,
    fullName: params.fullName.trim(),
    phone: params.phone.trim(),
    email: internalEmail,
    role: params.role,
    authSource: 'firebase_staff',
    mustChangePassword: true,
    permissions: params.permissions || getDefaultPermissionsForRole(params.role),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  await setDoc(doc(db, 'staff_users', newUid), staff);
  await writeAuditLog({
    actionType: 'create_staff',
    targetId: newUid,
    targetLabel: `Tạo tài khoản ${staff.fullName} (@${staff.username} — ${staff.role})`,
    reason: 'Quản lý tạo mới tài khoản nhân viên Firebase Auth (bắt buộc đổi MK lần đầu)',
    actor: params.actor,
  });
  return staff;
}

export async function updateStaffMember(staff: StaffUser, actor: ActorInfo): Promise<void> {
  const { ...cleanStaff } = staff;
  // Never persist passwordHash field
  delete (cleanStaff as Record<string, unknown>).passwordHash;
  await setDoc(
    doc(db, 'staff_users', staff.uid),
    { ...cleanStaff, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  await writeAuditLog({
    actionType: 'manage_staff',
    targetId: staff.uid,
    targetLabel: `${staff.fullName} (@${staff.username}, ${staff.role}, ${staff.isActive ? 'Đang hoạt động' : 'Đã khóa'
      })`,
    newState: { role: staff.role, isActive: staff.isActive, permissions: staff.permissions },
    reason: 'Cập nhật hồ sơ & phân quyền nhân viên',
    actor,
  });
}

/**
 * Bug #8 (0 VND Zero-Cloud-Function replacement for forgotten password):
 * Locks the old staff account (`isActive: false`) and creates a fresh Firebase Auth account
 * with `mustChangePassword: true` via Secondary App in 5 seconds.
 */
export async function replaceForgottenStaffAccount(params: {
  oldStaff: StaffUser;
  newUsername: string;
  tempPassword: string;
  actor: ActorInfo;
}): Promise<StaffUser> {
  const { oldStaff, newUsername, tempPassword, actor } = params;
  if (oldStaff.role === 'superadmin' || oldStaff.authSource === 'firebase_superadmin') {
    throw new Error('Không áp dụng cho SuperAdmin gốc.');
  }
  const created = await createStaffAccount({
    username: newUsername,
    password: tempPassword,
    fullName: oldStaff.fullName,
    phone: oldStaff.phone,
    role: oldStaff.role,
    permissions: oldStaff.permissions,
    actor,
  });
  await updateDoc(doc(db, 'staff_users', oldStaff.uid), {
    isActive: false,
    updatedAt: new Date().toISOString(),
  });
  await writeAuditLog({
    actionType: 'replace_staff_account',
    targetId: oldStaff.uid,
    targetLabel: `Khóa @${oldStaff.username} & cấp mới @${created.username} (${oldStaff.fullName})`,
    reason: 'Cấp lại tài khoản mới do nhân viên quên mật khẩu',
    actor,
  });
  return created;
}

export async function deleteStaffAccount(staff: StaffUser, actor: ActorInfo): Promise<void> {
  if (staff.role === 'superadmin' || staff.authSource === 'firebase_superadmin') {
    throw new Error('Không thể xóa tài khoản SuperAdmin gốc.');
  }
  await deleteDoc(doc(db, 'staff_users', staff.uid));
  await writeAuditLog({
    actionType: 'delete_staff',
    targetId: staff.uid,
    targetLabel: `Xóa tài khoản ${staff.fullName} (@${staff.username})`,
    reason: 'Quản lý xóa tài khoản nhân viên',
    actor,
  });
}

export async function updateOwnProfileAndPassword(params: {
  staff: StaffUser;
  fullName: string;
  phone: string;
  currentPassword?: string;
  newPassword?: string;
  actor: ActorInfo;
}): Promise<void> {
  const updates: Record<string, unknown> = {
    fullName: params.fullName.trim() || params.staff.fullName,
    phone: params.phone.trim(),
    updatedAt: new Date().toISOString(),
  };

  if (params.newPassword && params.newPassword.length > 0) {
    if (params.newPassword.length < 6) {
      throw new Error('Mật khẩu mới cần tối thiểu 6 ký tự.');
    }
    if (!auth.currentUser || !auth.currentUser.email) {
      throw new Error('Phiên đăng nhập Firebase Auth không hợp lệ.');
    }
    if (!params.currentPassword) {
      throw new Error('Vui lòng nhập mật khẩu hiện tại để xác nhận đổi mật khẩu.');
    }
    const cred = EmailAuthProvider.credential(auth.currentUser.email, params.currentPassword);
    await reauthenticateWithCredential(auth.currentUser, cred);
    await updatePassword(auth.currentUser, params.newPassword);
    updates.mustChangePassword = false;
  }

  await updateDoc(
    doc(db, 'staff_users', params.staff.uid),
    updates as UpdateData<DocumentData>
  );
  await writeAuditLog({
    actionType: 'self_update_profile',
    targetId: params.staff.uid,
    targetLabel: `${params.staff.fullName} tự cập nhật thông tin cá nhân`,
    reason: params.newPassword ? 'Cập nhật hồ sơ & đổi mật khẩu cá nhân (Firebase Auth)' : 'Cập nhật hồ sơ cá nhân',
    actor: params.actor,
  });
}

/**
 * v2.2.2 BUG-02 (Flow #15): Update maintenance date window atomically in `room_occupancy`.
 */
export async function updateRoomMaintenanceSchedule(params: {
  maint: RoomMaintenance;
  nextFrom: string;
  nextTo: string;
  actor: ActorInfo;
}): Promise<void> {
  const { maint, nextFrom, nextTo, actor } = params;
  const safeTo = nextTo >= nextFrom ? nextTo : nextFrom;
  const now = new Date().toISOString();
  const oldIv = buildMaintenanceOccupancyInterval(maint, now);
  const oldDates = getAffectedOccupancyDates(oldIv.startAt, oldIv.endAt, 0);
  const newIv = buildMaintenanceOccupancyInterval(
    { ...maint, maintenanceFrom: nextFrom, maintenanceTo: safeTo },
    now
  );

  await runTransaction(db, async (tx) => {
    const isCompleted = maint.status === 'completed' || maint.status === 'done';
    const occPlan = await prepareOccupancyPlanInTransaction(tx, db, {
      release: [{ roomId: maint.roomId, id: maint.id, dates: oldDates }],
      reserve: isCompleted
        ? []
        : [{ roomId: maint.roomId, roomNumber: maint.roomNumber, interval: newIv }],
    });
    applyOccupancyPlanInTransaction(tx, db, occPlan);
    tx.update(doc(db, 'room_maintenances', maint.id), {
      maintenanceFrom: nextFrom,
      maintenanceTo: safeTo,
    });
  });

  await writeAuditLog({
    actionType: 'room_maintenance_update',
    targetId: maint.id,
    targetLabel: `Cập nhật lịch bảo trì P.${maint.roomNumber} (${nextFrom} -> ${safeTo})`,
    reason: 'Cập nhật ngày bảo trì đồng bộ room_occupancy',
    actor,
  });
}

/**
 * v2.2.2 BUG-03: Idempotent migration for `hotel_config/main.bookingSources`.
 * - Reads `hotel_config/main` inside `runTransaction()`.
 * - If `bookingSources` already exists and is a non-empty array -> NO WRITE (idempotent!).
 * - If missing/empty -> persists default direct + existing `otaChannels` (preserving custom OTA channels
 *   and NEVER overwriting `otaChannels` or any other field) with `configMigrationVersion: 1`.
 */
export async function ensureBookingSourcesConfig(actor?: ActorInfo): Promise<{
  migrated: boolean;
  reason: 'already_present' | 'migrated_defaults' | 'config_missing';
  sourceCount: number;
}> {
  const cfgRef = doc(db, 'hotel_config', 'main');
  const now = new Date().toISOString();
  const result = await runTransaction(db, async (tx) => {
    const snap = await tx.get(cfgRef);
    if (!snap.exists()) {
      return { migrated: false, reason: 'config_missing' as const, sourceCount: 0 };
    }
    const data = snap.data() as {
      bookingSources?: unknown;
      otaChannels?: Array<{ id: string; name: string; color?: string; isActive?: boolean }>;
      configMigrationVersion?: number;
    };
    if (Array.isArray(data.bookingSources) && data.bookingSources.length > 0) {
      return {
        migrated: false,
        reason: 'already_present' as const,
        sourceCount: data.bookingSources.length,
      };
    }

    const directs = DEFAULT_HOTEL_CONFIG.bookingSources
      .filter((s) => s.kind === 'direct')
      .map((s, idx) => ({ ...s, order: idx + 1 }));
    const existingOtas =
      Array.isArray(data.otaChannels) && data.otaChannels.length > 0
        ? data.otaChannels.map((c, idx) => ({
          id: c.id,
          name: c.name,
          kind: 'ota' as const,
          color: c.color,
          isActive: c.isActive !== false,
          order: directs.length + idx + 1,
        }))
        : DEFAULT_HOTEL_CONFIG.bookingSources
          .filter((s) => s.kind === 'ota')
          .map((s, idx) => ({ ...s, order: directs.length + idx + 1 }));

    const mergedSources = [...directs, ...existingOtas];
    tx.update(cfgRef, {
      bookingSources: mergedSources,
      configMigrationVersion: Math.max(1, data.configMigrationVersion || 0),
      updatedAt: now,
    });
    return {
      migrated: true,
      reason: 'migrated_defaults' as const,
      sourceCount: mergedSources.length,
    };
  });

  if (result.migrated && actor) {
    await writeAuditLog({
      actionType: 'config_migration_booking_sources',
      targetId: 'hotel_config/main',
      targetLabel: `Khởi tạo danh mục bookingSources (${result.sourceCount} nguồn)`,
      newState: { configMigrationVersion: 1, sourceCount: result.sourceCount },
      reason: 'Migration idempotent bổ sung trường bookingSources chuẩn v2.2.2',
      actor,
    });
  }
  return result;
}

/**
 * v2.2.2 BUG-03: Merge-only restore for standard booking sources.
 * Appends missing standard `DEFAULT_HOTEL_CONFIG.bookingSources` by `id` WITHOUT deleting
 * or overwriting custom hotel sources or changing inactive flags on existing sources.
 */
export async function restoreMissingDefaultBookingSources(actor: ActorInfo): Promise<{
  addedCount: number;
  totalCount: number;
}> {
  const cfgRef = doc(db, 'hotel_config', 'main');
  const now = new Date().toISOString();
  const res = await runTransaction(db, async (tx) => {
    const snap = await tx.get(cfgRef);
    const data = snap.exists()
      ? (snap.data() as { bookingSources?: Array<{ id: string; name: string; kind: 'direct' | 'ota'; color?: string; isActive: boolean; order?: number }>; configMigrationVersion?: number })
      : {};
    const existing = Array.isArray(data.bookingSources) ? [...data.bookingSources] : [];
    const existingIds = new Set(existing.map((s) => s.id));
    let addedCount = 0;
    for (const def of DEFAULT_HOTEL_CONFIG.bookingSources) {
      if (!existingIds.has(def.id)) {
        existing.push({ ...def, isActive: true, order: existing.length + 1 });
        addedCount++;
      }
    }
    if (addedCount > 0 || !Array.isArray(data.bookingSources)) {
      tx.update(cfgRef, {
        bookingSources: existing,
        configMigrationVersion: Math.max(1, data.configMigrationVersion || 0),
        updatedAt: now,
      });
    }
    return { addedCount, totalCount: existing.length };
  });

  if (res.addedCount > 0) {
    await writeAuditLog({
      actionType: 'restore_default_booking_sources',
      targetId: 'hotel_config/main',
      targetLabel: `Bổ sung ${res.addedCount} nguồn mặc định còn thiếu (tổng ${res.totalCount})`,
      reason: 'Khôi phục danh mục nguồn mặc định (không xóa nguồn tùy chỉnh)',
      actor,
    });
  }
  return res;
}

/**
 * Idempotently initializes `hotel_config/main.serviceCatalog` with standard hotel items
 * ONLY when the field is missing (never overwrites existing configured service prices).
 */
export async function ensureServiceCatalogConfig(actor?: ActorInfo): Promise<{
  migrated: boolean;
  itemCount: number;
}> {
  const cfgRef = doc(db, 'hotel_config', 'main');
  const now = new Date().toISOString();
  const res = await runTransaction(db, async (tx) => {
    const snap = await tx.get(cfgRef);
    if (!snap.exists()) {
      return { migrated: false, itemCount: 0 };
    }
    const data = snap.data() as { serviceCatalog?: unknown };
    if (Array.isArray(data.serviceCatalog)) {
      return { migrated: false, itemCount: data.serviceCatalog.length };
    }
    const defaults = DEFAULT_HOTEL_CONFIG.serviceCatalog || [];
    tx.update(cfgRef, {
      serviceCatalog: defaults,
      updatedAt: now,
    });
    return { migrated: true, itemCount: defaults.length };
  });

  if (res.migrated && actor) {
    await writeAuditLog({
      actionType: 'init_default_service_catalog',
      targetId: 'hotel_config/main',
      targetLabel: `Khởi tạo danh mục dịch vụ & bảng giá mặc định (${res.itemCount} mục)`,
      reason: 'Tự động khởi tạo serviceCatalog mặc định (idempotent)',
      actor,
    }).catch(() => { });
  }
  return res;
}
