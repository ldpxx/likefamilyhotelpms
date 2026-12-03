# BÁO CÁO NGHIỆM THU MILESTONE 4 — STORAGE GOVERNANCE, BACKUP 2 LUỒNG & SAFE PRUNING (`Emulator-Only`)

- **Nhánh phát triển:** `feat/m4-governance-backup` (tách trực tiếp từ `feat/m3-monthly-summaries`)
- **Chế độ kiểm thử:** **100% Emulator-Only (`127.0.0.1:8080` & `127.0.0.1:9099`)** — **KHÔNG** merge `main`, **KHÔNG** xóa ảnh/backfill/deploy lên Production `likefamilypms`.
- **Trạng thái hiện tại:** **ALL_M4_TESTS_PASSED — READY FOR RELEASE GATE REVIEW.**

---

## 1. Kiến trúc Sao lưu 2 Luồng Độc Lập (`src/lib/backupExport.ts` — OPT-1.6)

1. **Luồng 1 — Core Data Backup (`CoreDataBackup_YYYY-MM-DD.json` & `.xlsx`):**
   - Đọc phân lô an toàn (`fetchCollectionChunked(..., 2000)` dùng `orderBy(documentId()) + startAfter + limit`) để tránh vượt ngưỡng 10.000 pending messages của Firestore WebChannel và chống tràn RAM trình duyệt / Android WebView.
   - Xuất đầy đủ dữ liệu lõi, bảng điều chỉnh (`ota_adjustments`, `post_checkout_adjustments`), `monthly_summaries`, và **chỉ xuất metadata của `guest_documents`** (`0` chuỗi Base64).
   - Đính kèm `manifest` (`schemaVersion: 'm4-core-v1'`, `counts`, `exportedAt`, `exportedBy`, `sha256` qua `crypto.subtle.digest`).

2. **Luồng 2 — Media Archive Export theo lô (`MediaArchive_<backupBatchId>_partX.json`):**
   - Chia `guest_documents` còn ảnh thành từng tệp **≤ 50 hồ sơ/tệp**, gắn `backupBatchId` (VD: `BACKUP-2026-12-060`), `docIds`, `totalSizeBytes`, và `sha256` riêng từng phần.

3. **Công cụ Khôi phục & Kiểm tra File Backup (`verifyAndRestoreBackupContents`):**
   - Hỗ trợ **Dry-Run kiểm tra toàn vẹn (0 ghi)** và **Khôi phục bản ghi thiếu** (kể cả khôi phục ảnh Base64 từ `MediaArchive` về `isPruned: false`), tự động kiểm tra SHA-256 trước khi ghi.

---

## 2. Quy trình Dọn Ảnh Thủ Công An Toàn (`Safe Pruning` — `src/lib/pmsActions.ts` & `SettingsAndAdminView.tsx`)

- **Tuyệt đối không có tác vụ tự động xóa theo lịch** — chỉ SuperAdmin gốc thao tác thủ công.
- **Thống kê & Xem trước (`scanGuestDocumentsGovernance`):** Tự động tra cứu `bookingId` lịch sử trực tiếp từ Firestore (tương thích Hot State), lọc theo ngày mốc và trạng thái (`checked_out` / `cancelled` / cả hai).
- **Cổng Xác Minh Bắt Buộc Trước Khi Xóa (`Pre-Prune Verification Gate`):**
  - Nút **"Xác nhận dọn ảnh"** bị khóa (`disabled`) mặc định.
  - SuperAdmin bắt buộc chọn lại tệp `MediaArchive_*.json` vừa tải để hệ thống kiểm tra JSON, khớp `backupBatchId`, đủ `100% docIds` và khớp `SHA-256`.
- **Bảo toàn Metadata (`executeSafePruneGuestDocuments`):** Xóa `frontImageBase64`, `backImageBase64`, `entryStampImageBase64` (`null`), giữ nguyên metadata lịch sử và gắn `isPruned: true`, `prunedAt`, `prunedBy`, `backupBatchId`, `backupChecksum`.

---

## 3. Kết quả kiểm thử trên Emulator (`scripts/qa_m4_governance_backup_emulator.mjs`)

- **Core Data Backup (`CoreDataBackup_2026-12-03.json`):**
  - `coreShaValid: true`, `coreHasAnyBase64: false`.
  - Khớp chính xác 100% số lượng bản ghi tải lớn: `bookings: 10,962`, `transactions: 15,850`, `guests: 5,580`, `guest_documents_metadata: 302`, `booking_groups: 91`, `ota_payout_batches: 4`, `audit_logs: 89`, `customer_groups: 5`, `rooms: 15`, `room_types: 4`.
- **Media Archive & Pre-Prune Verification Gate:**
  - Lọc 270 hồ sơ đủ điều kiện → xuất **`6` tệp** `MediaArchive_BACKUP-2026-12-*_part1..6.json` (`<= 50` hồ sơ/tệp, `allMediaPartsValid: true`).
  - Nút dọn ảnh bị khóa trước xác minh (`pruneDisabledBeforeGate: true`), tệp giả mạo sai SHA-256 bị từ chối (`tamperedRejected: true`), tệp thật mở khóa nút dọn (`pruneUnlockedAfterVerify: true`).
- **Safe Pruning & Full Restore (6/6 Parts):**
  - Dọn thành công 270 hồ sơ trên Emulator, giữ nguyên metadata (`prunedMetadataPreserved: true`).
  - Khôi phục đầy đủ **6/6 tệp Media Archive** (`270/270` hồ sơ khôi phục đủ Base64 `data:image/jpeg;base64,...`, SHA-256 khớp **100%** so với trước khi dọn: `full270Matched: 270`).
  - **Chống ghi đè dữ liệu mới hơn (`skippedNewerCount`):** Bản ghi có `updatedAt` mới hơn thời điểm backup (`2099-01-01`) không bị ghi đè ngược (`newerRecordProtected: true`).
  - **Chống tạo bản ghi trùng:** Chạy Restore lần 2 trên cả 6/6 tệp → tổng số `guest_documents` giữ nguyên `302` (`afterSecondRestoreCount: 302`, `0` bản ghi nhân bản).
- **Security Rules, RBAC & Audit Logs:**
  - Giao diện tài khoản `staff` ẩn toàn bộ nút Safe Pruning/Restore (`staffPruneButtonsCount: 0`, `staffRestrictedNoticeVisible: true`).
  - Kiểm thử trực tiếp Firestore Security Rules với token `staff`: sửa `isPruned` hoặc sửa `audit_logs` đều bị từ chối `PERMISSION_DENIED` (`staffPruneDenied: true`, `staffAuditTamperDenied: true`).
  - `audit_logs` ghi đủ 3 nhóm `BACKUP_EXPORT`, `SAFE_PRUNE_MEDIA`, `BACKUP_RESTORE` với đầy đủ `actorUid`, `actorName`, `timestamp`, `batchId`, `count`, `status` (`auditTrailComplete: true`).
- **Thẻ Giám sát Reads & Storage Governance (Trung thực):**
  - Hiển thị rõ nguồn dữ liệu, thời điểm đo, phạm vi tab trình duyệt và đánh dấu `NOT AVAILABLE` (`notAvailableCount: 2`) cho tổng Reads toàn dự án/ngày và tổng Storage hệ thống mà client Firebase Spark không thể đo trực tiếp.
- **Responsive & Build:** `mobileOverflowPx: 0`, `consoleErrorsCount: 0`, `pageErrorsCount: 0`, `npx tsc -b` & `npm run build` **0 lỗi**.
