# 13 — KIẾN TRÚC SAO LƯU & DỌN ẢNH AN TOÀN (H3: BACKUP & SAFE PRUNING)

- **Phạm vi:** `src/lib/backupExport.ts`, `src/lib/pmsActions.ts:3064-3130`, `src/components/SettingsAndAdminView.tsx:2040-2065`
- **Trạng thái:** `[Đã xác minh bằng mã nguồn]` & `[Đề xuất kiến trúc]`

---

## 1. Đánh Giá Rủi Ro Tràn RAM Khi Backup/Restore Quy Mô 2–3 Năm

- **Hiện trạng (`src/lib/backupExport.ts:194-218`):**
  - `exportFullBackupJson()` thực hiện `JSON.stringify(bundle, null, 2)` trên toàn bộ state trong RAM và tạo 1 `Blob` duy nhất.
  - Hiện tại `guest_documents` chưa nằm trong `FullBackupBundle` (`:20-34`). Nếu thêm 3.000–5.000 hồ sơ `guest_documents` (mỗi hồ sơ 200–450 KB Base64) vào chung 1 file JSON, file sẽ phình lên **600 MB – 2 GB**, chắc chắn gây **tràn RAM (`Out of Memory`)** trên trình duyệt di động và Capacitor Android WebView.
- **Phân nhóm ngân sách:** **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)** (tách luồng không cần thêm dịch vụ trả phí).

---

## 2. Kiến Trúc Tách 2 Luồng Độc Lập (Đề Xuất Cho M4)

### Luồng 1: Core Data Backup (`CoreDataBackup_YYYY-MM-DD.json`)
- Chứa toàn bộ dữ liệu nghiệp vụ, tài chính, cấu hình, quan hệ tham chiếu (`hotel_config`, `room_types`, `rooms`, `bookings`, `booking_groups`, `guests`, `customer_groups`, `transactions`, `ota_payout_batches`, `ota_adjustments`, `post_checkout_adjustments`, `room_maintenances`, `shift_handovers`, `staff_users`, `audit_logs`, `monthly_summaries`) và **chỉ chứa metadata** của `guest_documents` (không nhúng chuỗi Base64).
- **Dung lượng dự kiến sau 3 năm (~20.000 đơn):** chỉ khoảng **25–45 MB** JSON (xuất và khôi phục mượt mà trên cả Desktop và Mobile).

### Luồng 2: Media Archive Export (`MediaArchive_<backupBatchId>_partX.json`)
- Truy vấn trực tiếp `guest_documents` theo kỳ (ví dụ theo tháng/quý hoặc lô **50 hồ sơ / tệp** ~`10–22 MB/tệp`) có gắn mã lô `backupBatchId` (VD: `BACKUP-2026-11-001`) và tệp manifest kiểm tra (`checksum` SHA-256 + danh sách `docId` + số lượng ảnh).
- Xuất không cần thư viện nén `.zip` nặng ngoài nếu muốn giữ bundle nhẹ (`NDJSON` / chunked JSON), hoặc tùy chọn đóng gói theo lô nhỏ an toàn cho RAM WebView.

---

## 3. Quy Trình Dọn Ảnh Thủ Công An Toàn (`Safe Pruning` + Kiểm Tra Toàn Vẹn)

1. **Bước 1 — Xuất Media Archive & Tạo Manifest:** SuperAdmin chọn khoảng ngày cũ (ví dụ đơn đã `checked_out` > `90` ngày) để xuất lô `BACKUP-YYYY-MM-NNN`.
2. **Bước 2 — Kiểm tra tính toàn vẹn trước khi dọn (`Pre-Prune Verification Gate`):** `[Đề xuất kiến trúc]`
   - Yêu cầu SuperAdmin chọn lại tệp Media Archive vừa tải về để trình duyệt kiểm tra đọc được, đối chiếu đúng `backupBatchId`, đủ số lượng `docId` và khớp mã kiểm tra SHA-256 (`crypto.subtle.digest`) trước khi mở khóa nút **"Xác nhận dọn ảnh"**.
3. **Bước 3 — Cập nhật metadata `isPruned` (tuyệt đối không xóa trắng document):**
   ```json
   {
     "isCleaned": true,
     "isPruned": true,
     "backupBatchId": "BACKUP-2026-11-001",
     "prunedAt": "2026-12-03T10:00:00.000Z",
     "prunedBy": "superadmin_uid",
     "pruneReason": "Manual cleanup after verified archive",
     "frontImageBase64": null,
     "backImageBase64": null,
     "entryStampImageBase64": null,
     "totalSizeBytes": 0
   }
   ```
   - Bảo toàn 100% `guests`, `bookings`, `transactions`, `audit_logs` và bản thân metadata hồ sơ `guest_documents` để tra cứu lịch sử khi cần.
   - Không tự động xóa ảnh và không chạy migration trong M0.
