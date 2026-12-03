import * as XLSX from 'xlsx';
import { collection, doc, documentId, getDocs, limit, orderBy, query, startAfter, writeBatch, type DocumentData, type Query, type QueryDocumentSnapshot, type QuerySnapshot } from 'firebase/firestore';
import { db } from './firebase';
import type {
  AuditLog,
  Booking,
  BookingGroup,
  CustomerGroup,
  Guest,
  GuestDocument,
  HotelConfig,
  MonthlySummary,
  OtaAdjustment,
  OtaPayoutBatch,
  PostCheckoutAdjustment,
  Room,
  RoomMaintenance,
  RoomType,
  ShiftHandover,
  StaffUser,
  Transaction,
} from '../types/pms';
import { writeAuditLog, type ActorInfo } from './pmsActions';
import { recordSessionReads } from './readsTracker';
import { formatCountryBadge, resolveCountryForAsm } from './countries';
import { formatDateVN, getPaymentMethodLabel, todayISO } from './utils';

export interface FullBackupBundle {
  exportedAt: string;
  hotelConfig: HotelConfig;
  roomTypes: RoomType[];
  rooms: Room[];
  customerGroups?: CustomerGroup[];
  bookings: Booking[];
  groups: BookingGroup[];
  guests: Guest[];
  transactions: Transaction[];
  otaBatches: OtaPayoutBatch[];
  otaAdjustments?: OtaAdjustment[];
  postCheckoutAdjustments?: PostCheckoutAdjustment[];
  maintenances: RoomMaintenance[];
  shiftHandovers: ShiftHandover[];
  staffUsers: StaffUser[];
  auditLogs: AuditLog[];
  monthlySummaries?: MonthlySummary[];
  guestDocumentsMetadata?: Array<Omit<GuestDocument, 'frontImageBase64' | 'backImageBase64' | 'entryStampImageBase64'>>;
}

export interface CoreBackupManifest {
  schemaVersion: 'm4-core-v1';
  exportedAt: string;
  exportedBy: string;
  counts: Record<string, number>;
  sha256: string;
}

export interface CoreBackupFile {
  manifest: CoreBackupManifest;
  data: FullBackupBundle;
}

export interface MediaArchiveManifest {
  schemaVersion: 'm4-media-v1';
  backupBatchId: string;
  partIndex: number;
  totalParts: number;
  docCount: number;
  docIds: string[];
  totalSizeBytes: number;
  exportedAt: string;
  exportedBy: string;
  sha256: string;
}

export interface MediaArchiveFile {
  manifest: MediaArchiveManifest;
  documents: GuestDocument[];
}

export async function computeSha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function triggerJsonDownload(fileName: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportFullBackupExcel(
  bundle: FullBackupBundle,
  actor: ActorInfo
): Promise<string> {
  const wb = XLSX.utils.book_new();

  const appendSheet = (name: string, rows: Record<string, unknown>[]) => {
    const safeRows = rows.length > 0 ? rows : [{ thong_bao: 'Chưa có dữ liệu' }];
    const ws = XLSX.utils.json_to_sheet(safeRows);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  };

  appendSheet(
    'Phong',
    bundle.rooms.map((r) => ({
      SoPhong: r.roomNumber,
      Tang: r.floor,
      LoaiPhong: r.roomTypeName,
      TrangThaiSuDung: r.isActive === false ? 'Ngừng sử dụng' : 'Đang sử dụng',
      TrangThaiDon: r.hkStatus,
      GhiChu: r.note || '',
    }))
  );

  appendSheet(
    'DonDatPhong',
    bundle.bookings.map((b) => ({
      MaDon: b.bookingCode,
      HinhThuc: b.bookingMode === 'hourly' ? `Theo giờ (${b.hourlyHours || 1}h)` : 'Theo ngày/đêm',
      Phong: b.roomNumber,
      LoaiPhong: b.roomTypeName,
      KhachChinh: b.primaryGuestName,
      SoLanO: b.guestStayCount || 1,
      SDT: b.primaryGuestPhone,
      CheckIn: formatDateVN(b.checkIn),
      CheckOut: formatDateVN(b.checkOut),
      SoDem: b.bookingMode === 'hourly' ? 0 : b.nights,
      SoKhach: b.occupantCount,
      Nguon: b.source === 'ota' ? b.otaChannel : b.sourceLabel || b.source,
      TienPhongThucThu: b.grossRoomTotal,
      DichVu: b.serviceTotal,
      PhuThuGio: b.hourlySurcharge,
      DaCoc: b.depositPaid,
      KhachDaTra: b.guestPaid,
      HinhThucThanhToan: getPaymentMethodLabel(b.paymentMethod),
      TrangThai: b.status,
      TrangThaiCongNoOTA: b.otaSettlementStatus,
      Doan: b.groupName || '',
      GhiChu: b.note || '',
    }))
  );

  appendSheet(
    'KhachHang',
    bundle.guests.map((g) => ({
      HoTen: g.fullName,
      PhanLoai: g.guestCategory === 'foreigner' ? 'Nước ngoài' : 'Việt Nam',
      MaNhomKhach: g.customerGroupId || 'Chưa phân nhóm',
      SDT: g.phone,
      GioiTinh: g.gender,
      NgaySinh: formatDateVN(g.dob),
      QuocTich: formatCountryBadge(g.nationality) || g.nationality || '',
      SoGiayTo: g.idNumber,
      SoVisa: g.visaNumber || '',
      NgayCap: formatDateVN(g.idIssueDate),
      NgayNhapCanh: formatDateVN(g.entryDate),
      HanTamTru: formatDateVN(g.stayPermitExpiryDate),
      TongSoLanO: g.totalStays,
      GhiChu: g.preferences || '',
    }))
  );

  appendSheet(
    'ThuChi',
    bundle.transactions.map((t) => ({
      MaGD: t.id,
      Ngay: formatDateVN(t.date),
      MaDon: t.bookingCode || '',
      Phong: t.roomNumber || '',
      Loai: t.type,
      Chieu: t.direction === 'in' ? 'Thu' : 'Chi',
      HangMuc: t.category,
      SoTien: t.amount,
      HinhThuc: getPaymentMethodLabel(t.method),
      NguoiTao: t.createdByName,
      GhiChu: t.note || '',
    }))
  );

  appendSheet(
    'BaoCao12Thang',
    (bundle.monthlySummaries || []).map((m) => ({
      Thang: m.month,
      TienPhong: m.revenue.room,
      TongDoanhThu: m.revenue.total,
      TongChiPhi: m.expenses.total,
      SoDemBan: m.occupancy.soldNights,
      DongTienRong: m.cashFlow.netCashFlow,
      TrangThaiDoiSoat: m.reconciliation.status,
    }))
  );

  const fileName = `CoreDataBackup_${todayISO()}.xlsx`;
  XLSX.writeFile(wb, fileName);

  await writeAuditLog({
    actionType: 'full_backup_excel',
    targetId: fileName,
    targetLabel: `Sao lưu Excel (${bundle.bookings.length} đơn, ${bundle.guests.length} khách)`,
    reason: 'SuperAdmin xuất file sao lưu Core Data Excel',
    actor,
  });

  return fileName;
}

/**
 * M4 Stream 1: Core Data Backup (Zero Base64 strings).
 * Strips frontImageBase64 / backImageBase64 / entryStampImageBase64 from guest_documents
 * and embeds a SHA-256 manifest for integrity verification.
 */
async function fetchCollectionChunked<T>(colName: string, chunkSize = 2000): Promise<T[]> {
  const results: T[] = [];
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
  while (true) {
    const q: Query<DocumentData> = lastDoc
      ? query(collection(db, colName), orderBy(documentId()), startAfter(lastDoc), limit(chunkSize))
      : query(collection(db, colName), orderBy(documentId()), limit(chunkSize));
    const snap: QuerySnapshot<DocumentData> = await getDocs(q);
    recordSessionReads(snap.size);
    if (snap.empty) break;
    for (const d of snap.docs) {
      results.push(d.data() as T);
    }
    if (snap.docs.length < chunkSize) break;
    lastDoc = snap.docs[snap.docs.length - 1];
  }
  return results;
}

export async function exportCoreDataBackupJson(
  bundle: FullBackupBundle,
  actor: ActorInfo
): Promise<{ fileName: string; sha256: string; counts: Record<string, number> }> {
  const bookings = await fetchCollectionChunked<Booking>('bookings', 2000);
  const transactions = await fetchCollectionChunked<Transaction>('transactions', 2000);
  const guests = await fetchCollectionChunked<Guest>('guests', 2000);
  const [
    groups,
    otaBatches,
    auditLogs,
    rawGuestDocs,
    monthlySummaries,
    customerGroups,
    otaAdjustments,
    postCheckoutAdjustments,
  ] = await Promise.all([
    fetchCollectionChunked<BookingGroup>('booking_groups', 2000),
    fetchCollectionChunked<OtaPayoutBatch>('ota_payout_batches', 2000),
    fetchCollectionChunked<AuditLog>('audit_logs', 2000),
    fetchCollectionChunked<GuestDocument>('guest_documents', 500),
    fetchCollectionChunked<MonthlySummary>('monthly_summaries', 500),
    fetchCollectionChunked<CustomerGroup>('customer_groups', 500),
    fetchCollectionChunked<OtaAdjustment>('ota_adjustments', 500),
    fetchCollectionChunked<PostCheckoutAdjustment>('post_checkout_adjustments', 500),
  ]);

  const guestDocsMeta = rawGuestDocs.map((raw) => {
    const {
      frontImageBase64: _f,
      backImageBase64: _b,
      entryStampImageBase64: _e,
      ...metaOnly
    } = raw;
    return metaOnly;
  });

  const cleanData: FullBackupBundle = {
    ...bundle,
    bookings: bookings.length > 0 ? bookings : bundle.bookings,
    guests: guests.length > 0 ? guests : bundle.guests,
    groups: groups.length > 0 ? groups : bundle.groups,
    transactions: transactions.length > 0 ? transactions : bundle.transactions,
    otaBatches: otaBatches.length > 0 ? otaBatches : bundle.otaBatches,
    auditLogs: auditLogs.length > 0 ? auditLogs : bundle.auditLogs,
    customerGroups,
    otaAdjustments,
    postCheckoutAdjustments,
    monthlySummaries,
    guestDocumentsMetadata: guestDocsMeta,
  };

  const counts: Record<string, number> = {
    hotel_config: 1,
    room_types: cleanData.roomTypes.length,
    rooms: cleanData.rooms.length,
    customer_groups: customerGroups.length,
    bookings: cleanData.bookings.length,
    booking_groups: cleanData.groups.length,
    guests: cleanData.guests.length,
    transactions: cleanData.transactions.length,
    ota_payout_batches: cleanData.otaBatches.length,
    ota_adjustments: otaAdjustments.length,
    post_checkout_adjustments: postCheckoutAdjustments.length,
    room_maintenances: cleanData.maintenances.length,
    shift_handovers: cleanData.shiftHandovers.length,
    staff_users: cleanData.staffUsers.length,
    audit_logs: cleanData.auditLogs.length,
    monthly_summaries: monthlySummaries.length,
    guest_documents_metadata: guestDocsMeta.length,
  };

  const sha256 = await computeSha256Hex(JSON.stringify(cleanData));
  const payload: CoreBackupFile = {
    manifest: {
      schemaVersion: 'm4-core-v1',
      exportedAt: cleanData.exportedAt,
      exportedBy: actor.name,
      counts,
      sha256,
    },
    data: cleanData,
  };

  const fileName = `CoreDataBackup_${todayISO()}.json`;
  triggerJsonDownload(fileName, payload);

  const now = new Date().toISOString();
  await writeAuditLog({
    actionType: 'core_data_backup',
    targetId: fileName,
    targetLabel: `Core Backup (${cleanData.bookings.length} đơn, ${guestDocsMeta.length} metadata giấy tờ, 0 Base64)`,
    newState: {
      eventCategory: 'BACKUP_EXPORT',
      actorUid: actor.uid,
      actorName: actor.name,
      timestamp: now,
      batchId: fileName,
      count: cleanData.bookings.length + cleanData.transactions.length + cleanData.guests.length,
      status: 'success',
      sha256,
      counts,
    },
    reason: 'SuperAdmin xuất Core Data Backup tách biệt ảnh Base64 (M4)',
    actor,
  });

  return { fileName, sha256, counts };
}

export async function exportFullBackupJson(
  bundle: FullBackupBundle,
  actor: ActorInfo
): Promise<string> {
  const res = await exportCoreDataBackupJson(bundle, actor);
  return res.fileName;
}

/**
 * M4 Stream 2: Media Archive Export in safe chunks (<= 50 docs/file) with SHA-256 checksums.
 */
export async function exportMediaArchiveBatches(params: {
  docs: GuestDocument[];
  backupBatchId: string;
  batchSize?: number;
  actor: ActorInfo;
}): Promise<{
  backupBatchId: string;
  parts: Array<{
    fileName: string;
    sha256: string;
    docIds: string[];
    docCount: number;
    totalSizeBytes: number;
  }>;
}> {
  const batchSize = Math.min(50, Math.max(1, params.batchSize || 50));
  const totalParts = Math.max(1, Math.ceil(params.docs.length / batchSize));
  const exportedAt = new Date().toISOString();
  const parts: Array<{
    fileName: string;
    sha256: string;
    docIds: string[];
    docCount: number;
    totalSizeBytes: number;
  }> = [];

  for (let i = 0; i < params.docs.length; i += batchSize) {
    const partIndex = Math.floor(i / batchSize) + 1;
    const chunk = params.docs.slice(i, i + batchSize);
    const docIds = chunk.map((d) => d.id);
    const totalSizeBytes = chunk.reduce((s, d) => s + (d.totalSizeBytes || 0), 0);
    const sha256 = await computeSha256Hex(JSON.stringify(chunk));

    const archiveFile: MediaArchiveFile = {
      manifest: {
        schemaVersion: 'm4-media-v1',
        backupBatchId: params.backupBatchId,
        partIndex,
        totalParts,
        docCount: chunk.length,
        docIds,
        totalSizeBytes,
        exportedAt,
        exportedBy: params.actor.name,
        sha256,
      },
      documents: chunk,
    };

    const fileName = `MediaArchive_${params.backupBatchId}_part${partIndex}.json`;
    triggerJsonDownload(fileName, archiveFile);
    parts.push({ fileName, sha256, docIds, docCount: chunk.length, totalSizeBytes });
  }

  await writeAuditLog({
    actionType: 'media_archive_export',
    targetId: params.backupBatchId,
    targetLabel: `Xuất Media Archive ${params.backupBatchId} (${params.docs.length} hồ sơ / ${parts.length} tệp)`,
    newState: {
      eventCategory: 'BACKUP_EXPORT',
      actorUid: params.actor.uid,
      actorName: params.actor.name,
      timestamp: exportedAt,
      batchId: params.backupBatchId,
      count: params.docs.length,
      status: 'success',
      backupBatchId: params.backupBatchId,
      partsCount: parts.length,
      docCount: params.docs.length,
    },
    reason: 'SuperAdmin xuất lô Media Archive trước khi dọn ảnh thủ công',
    actor: params.actor,
  });

  return { backupBatchId: params.backupBatchId, parts };
}

/**
 * Pre-Prune Verification Gate: parses selected MediaArchive_*.json files,
 * verifies SHA-256 checksums, backupBatchId consistency, and 100% coverage of target docIds.
 */
export async function verifyMediaArchiveContents(
  rawFiles: Array<{ name: string; content: string }>,
  expectedDocIds: string[]
): Promise<{
  valid: boolean;
  backupBatchId: string;
  combinedChecksum: string;
  coveredDocIds: string[];
  errors: string[];
}> {
  const errors: string[] = [];
  const coveredSet = new Set<string>();
  const batchIds = new Set<string>();
  const partChecksums: string[] = [];

  if (rawFiles.length === 0) {
    return {
      valid: false,
      backupBatchId: '',
      combinedChecksum: '',
      coveredDocIds: [],
      errors: ['Chưa chọn tệp MediaArchive_*.json để xác minh.'],
    };
  }

  for (const f of rawFiles) {
    let parsed: MediaArchiveFile;
    try {
      parsed = JSON.parse(f.content) as MediaArchiveFile;
    } catch {
      errors.push(`Tệp "${f.name}" không phải JSON hợp lệ.`);
      continue;
    }

    if (parsed?.manifest?.schemaVersion !== 'm4-media-v1' || !Array.isArray(parsed.documents)) {
      errors.push(`Tệp "${f.name}" không đúng định dạng MediaArchive (m4-media-v1).`);
      continue;
    }

    const actualSha = await computeSha256Hex(JSON.stringify(parsed.documents));
    if (actualSha !== parsed.manifest.sha256) {
      errors.push(`Tệp "${f.name}" sai mã băm SHA-256 (dữ liệu có thể bị hỏng hoặc chỉnh sửa).`);
      continue;
    }

    if (!parsed.manifest.backupBatchId) {
      errors.push(`Tệp "${f.name}" thiếu backupBatchId.`);
      continue;
    }

    batchIds.add(parsed.manifest.backupBatchId);
    partChecksums.push(actualSha);
    for (const docItem of parsed.documents) {
      if (docItem?.id) coveredSet.add(docItem.id);
    }
  }

  if (batchIds.size > 1) {
    errors.push(`Các tệp được chọn thuộc nhiều backupBatchId khác nhau: ${Array.from(batchIds).join(', ')}.`);
  }

  const missingIds = expectedDocIds.filter((id) => !coveredSet.has(id));
  if (missingIds.length > 0) {
    errors.push(
      `Thiếu ${missingIds.length}/${expectedDocIds.length} hồ sơ trong tệp Media Archive (VD: ${missingIds.slice(0, 3).join(', ')}).`
    );
  }

  const combinedChecksum =
    partChecksums.length > 0 ? await computeSha256Hex(partChecksums.join('|')) : '';

  return {
    valid: errors.length === 0 && expectedDocIds.length > 0,
    backupBatchId: Array.from(batchIds)[0] || '',
    combinedChecksum,
    coveredDocIds: Array.from(coveredSet),
    errors,
  };
}

/**
 * Restore & Integrity Verification for CoreDataBackup or MediaArchive files.
 */
export async function verifyAndRestoreBackupContents(params: {
  rawFiles: Array<{ name: string; content: string }>;
  mode: 'dry_run' | 'restore_missing';
  actor: ActorInfo;
}): Promise<{
  mode: 'dry_run' | 'restore_missing';
  filesChecked: number;
  checksumValid: boolean;
  restoredCount: number;
  skippedExistingCount: number;
  skippedNewerCount: number;
  details: string[];
}> {
  const details: string[] = [];
  let checksumValid = true;
  let restoredCount = 0;
  let skippedExistingCount = 0;
  let skippedNewerCount = 0;
  let lastBatchId = `restore_${todayISO()}`;

  for (const f of params.rawFiles) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(f.content) as Record<string, unknown>;
    } catch {
      checksumValid = false;
      details.push(`${f.name}: Lỗi parse JSON.`);
      continue;
    }

    const manifest = parsed.manifest as Record<string, unknown> | undefined;
    if (manifest?.schemaVersion === 'm4-media-v1' && Array.isArray(parsed.documents)) {
      const docs = parsed.documents as GuestDocument[];
      const actualSha = await computeSha256Hex(JSON.stringify(docs));
      if (actualSha !== manifest.sha256) {
        checksumValid = false;
        details.push(`${f.name}: SHA-256 KHÔNG KHỚP (kỳ vọng ${manifest.sha256}, thực tế ${actualSha}).`);
        continue;
      }
      if (manifest.backupBatchId) {
        lastBatchId = String(manifest.backupBatchId);
      }
      const backupExportedAt = String(manifest.exportedAt || '');
      details.push(`${f.name}: MediaArchive hợp lệ (${docs.length} hồ sơ, SHA-256 OK).`);

      if (params.mode === 'restore_missing') {
        const existingDocs = await fetchCollectionChunked<GuestDocument & { updatedAt?: string }>('guest_documents', 500);
        const existingMap = new Map<string, GuestDocument & { updatedAt?: string }>();
        existingDocs.forEach((d) => existingMap.set(d.id, d));

        for (let i = 0; i < docs.length; i += 400) {
          const chunk = docs.slice(i, i + 400);
          const batch = writeBatch(db);
          let batchOps = 0;
          for (const gd of chunk) {
            const cur = existingMap.get(gd.id);
            const curUpdated = cur?.updatedAt || '';
            const isNewerUnpruned =
              Boolean(cur) &&
              Boolean(backupExportedAt) &&
              curUpdated > backupExportedAt &&
              !cur?.isPruned &&
              !cur?.isCleaned;
            if (isNewerUnpruned) {
              skippedNewerCount += 1;
              continue;
            }
            const needsImageRestore =
              !cur ||
              cur.isPruned ||
              cur.isCleaned ||
              (!cur.frontImageBase64 && Boolean(gd.frontImageBase64));
            if (needsImageRestore) {
              batch.set(
                doc(db, 'guest_documents', gd.id),
                {
                  ...gd,
                  isPruned: false,
                  isCleaned: false,
                  prunedAt: null,
                  prunedBy: null,
                  cleanedAt: null,
                  cleanedBy: null,
                },
                { merge: true }
              );
              batchOps += 1;
              restoredCount += 1;
            } else {
              skippedExistingCount += 1;
            }
          }
          if (batchOps > 0) await batch.commit();
        }
      }
    } else if (manifest?.schemaVersion === 'm4-core-v1' && parsed.data) {
      const data = parsed.data as FullBackupBundle;
      const actualSha = await computeSha256Hex(JSON.stringify(data));
      if (actualSha !== manifest.sha256) {
        checksumValid = false;
        details.push(`${f.name}: CoreDataBackup SHA-256 KHÔNG KHỚP.`);
        continue;
      }
      const backupExportedAt = String(manifest.exportedAt || '');
      details.push(`${f.name}: CoreDataBackup hợp lệ (${data.bookings.length} đơn, ${data.transactions.length} giao dịch, SHA-256 OK).`);

      if (params.mode === 'restore_missing') {
        const colEntries: Array<[string, Array<{ id: string; updatedAt?: string }>]> = [
          ['room_types', data.roomTypes || []],
          ['rooms', data.rooms || []],
          ['bookings', data.bookings || []],
          ['booking_groups', data.groups || []],
          ['guests', data.guests || []],
          ['transactions', data.transactions || []],
          ['ota_payout_batches', data.otaBatches || []],
          ['room_maintenances', data.maintenances || []],
          ['shift_handovers', data.shiftHandovers || []],
        ];
        for (const [colName, items] of colEntries) {
          if (items.length === 0) continue;
          const existingDocs = await fetchCollectionChunked<{ id: string; updatedAt?: string }>(colName, 2000);
          const existingMap = new Map(existingDocs.map((d) => [d.id, d]));
          for (let i = 0; i < items.length; i += 400) {
            const chunk = items.slice(i, i + 400);
            const batch = writeBatch(db);
            let ops = 0;
            for (const item of chunk) {
              const cur = existingMap.get(item.id);
              if (!cur) {
                batch.set(doc(db, colName, item.id), item, { merge: true });
                ops += 1;
                restoredCount += 1;
              } else if (backupExportedAt && cur.updatedAt && cur.updatedAt > backupExportedAt) {
                skippedNewerCount += 1;
              } else {
                skippedExistingCount += 1;
              }
            }
            if (ops > 0) await batch.commit();
          }
        }
      }
    } else {
      checksumValid = false;
      details.push(`${f.name}: Không nhận dạng được schema sao lưu M4.`);
    }
  }

  if (params.mode === 'restore_missing') {
    const now = new Date().toISOString();
    await writeAuditLog({
      actionType: 'backup_restore',
      targetId: lastBatchId,
      targetLabel: `Khôi phục ${restoredCount} bản ghi từ backup (bỏ qua ${skippedExistingCount} đã có, ${skippedNewerCount} mới hơn)`,
      newState: {
        eventCategory: 'BACKUP_RESTORE',
        actorUid: params.actor.uid,
        actorName: params.actor.name,
        timestamp: now,
        batchId: lastBatchId,
        count: restoredCount,
        status: checksumValid ? 'success' : restoredCount > 0 ? 'partial' : 'failed',
        restoredCount,
        skippedExistingCount,
        skippedNewerCount,
        filesChecked: params.rawFiles.length,
      },
      reason: 'SuperAdmin chạy khôi phục bản ghi thiếu có kiểm tra SHA-256 & chống ghi đè dữ liệu mới hơn',
      actor: params.actor,
    });
  }

  return {
    mode: params.mode,
    filesChecked: params.rawFiles.length,
    checksumValid,
    restoredCount,
    skippedExistingCount,
    skippedNewerCount,
    details,
  };
}

export function exportAsmForeignerCsv(bookings: Booking[]): void {
  const rows: Record<string, string>[] = [];
  for (const b of bookings) {
    if (b.status !== 'in_house' && b.status !== 'reserved') continue;
    for (const occ of b.occupants || []) {
      if (occ.guestCategory !== 'foreigner') continue;
      const country = resolveCountryForAsm(occ.nationality);
      rows.push({
        Phong: b.roomNumber,
        HoTen: occ.fullName,
        GioiTinh: occ.gender || '',
        NgaySinh: formatDateVN(occ.dob),
        MaQuocTich: country.code,
        MaQuocTichISO3: country.iso3,
        QuocTich: formatCountryBadge(occ.nationality) || country.nameVi || '',
        SoHoChieu: occ.idNumber || '',
        SoVisa: occ.visaNumber || '',
        NgayNhapCanh: formatDateVN(occ.entryDate),
        HanTamTruVN: formatDateVN(occ.stayPermitExpiryDate),
        NgayDenKS: formatDateVN(b.checkIn),
        NgayDuKienDi: formatDateVN(b.checkOut),
        TrangThaiASM: occ.asmStatus === 'declared_asm' ? 'Đã khai báo' : 'Chưa khai báo',
      });
    }
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    rows.length > 0 ? rows : [{ ThongBao: 'Không có khách nước ngoài đang lưu trú' }]
  );
  XLSX.utils.book_append_sheet(wb, ws, 'DanhSach_ASM');
  XLSX.writeFile(
    wb,
    `LikeFamily_KhaiBaoASM_${formatDateVN(todayISO()).replace(/\//g, '-')}.xlsx`
  );
}
