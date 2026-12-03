# 07 — KIỂM TOÁN LƯU TRỮ ẢNH & SAO LƯU HIỆN TẠI (STORAGE & BACKUP AUDIT)

- **Phạm vi:** `src/lib/imageCompression.ts`, `src/lib/backupExport.ts`, `src/lib/pmsActions.ts:586-660, 3064-3130`, `src/components/SettingsAndAdminView.tsx:2040-2065`
- **Trạng thái:** `[Đã xác minh bằng mã nguồn]` & `[Đã đo bằng dữ liệu thực tế]`

---

## 1. Kiến Trúc Lưu Trữ Ảnh Giấy Tờ (`guest_documents`) & Logo

1. **Ảnh giấy tờ khách (`guest_documents`):** `[Đã xác minh bằng mã nguồn]`
   - Mỗi document có tối đa 3 trường Base64: `frontImageBase64`, `backImageBase64`, `entryStampImageBase64` (`src/types/pms.ts:208-224`).
   - Bộ nén Canvas (`src/lib/imageCompression.ts:7, 56-88`): ép kích thước tối đa `1280px`, JPEG quality `0.78` và tự hạ bậc xuống `[640, 0.52]` để **bắt buộc `< 150 KB/ảnh`** (`MAX_DOCUMENT_STORAGE_BYTES = 153,600 B`).
   - **Điểm tốt:** Không nhúng Base64 vào `bookings` hay `guests`; chỉ `getDoc` từng hồ sơ khi nhân viên mở xem (`pmsActions.ts:638`).
   - **Dữ liệu đo thực tế:** Trong bản backup trước Go-Live `28/11/2026`, `guest_documents` có `0` bản ghi (chưa phát sinh ảnh QA lưu lại); số lượng ảnh thật phát sinh sau Go-Live trên Production `[Chưa thể xác minh]`.
2. **Logo khách sạn (`hotel_config/main` & `form_templates`):** `[Đã đo bằng dữ liệu thực tế]`
   - `hotel_config/main` sau Go-Live đã chuẩn hóa lưu `hotelLogoBase64 < 150 KB` (`validHotelLogo()` trong `firestore.rules:92-97`), đo thực tế **`32.3 KB`**.
   - **Phát hiện S-01 (Dư thừa dung lượng cũ):** Trong `backups/firestore_backup_pre_golive_2026-11-28.json`, collection `form_templates` (chỉ có 3 doc) có 1 doc nặng tới **`270.4 KB`** do còn lưu `logoBase64` cũ trước khi gom về `hotel_config/main` (`[Đã đo bằng dữ liệu thực tế]`). Vì `PmsContext.tsx:525` tải `form_templates` mỗi lần mở app, `270 KB` này đang bị tải thừa ở mỗi lần cold start.

---

## 2. Kiểm Toán Cơ Chế Sao Lưu & Phục Hồi Hiện Tại (`backupExport.ts`)

- **Hiện trạng (`src/lib/backupExport.ts:20-218`):** `[Đã xác minh bằng mã nguồn]`
  - `exportFullBackupExcel()` (`:36-192`) và `exportFullBackupJson()` (`:194-218`) nhận `FullBackupBundle` lấy trực tiếp từ state RAM của `PmsContext`:
    - `hotelConfig`, `roomTypes`, `rooms`, `bookings`, `groups`, `guests`, `transactions`, `otaBatches`, `maintenances`, `shiftHandovers`, `staffUsers`, `auditLogs`.
  - **Phát hiện B-01 (Thiếu `guest_documents` và `room_occupancy` trong Full Backup JSON/Excel):**
    - `FullBackupBundle` **không** bao gồm `guest_documents` (ảnh giấy tờ khách đã lưu), `customer_groups`, `ota_adjustments`, `post_checkout_adjustments`.
    - Do đó nếu xảy ra sự cố cần phục hồi toàn diện, file JSON xuất từ UI hiện tại **bị thiếu dữ liệu ảnh giấy tờ** và các bảng điều chỉnh phụ trợ (`[Đã xác minh bằng mã nguồn]`).
  - **Phát hiện B-02 (Rủi ro tràn RAM khi xuất `JSON.stringify(bundle, null, 2)` ở quy mô 2–3 năm):**
    - Hàm `exportFullBackupJson` dùng `JSON.stringify(bundle, null, 2)` (pretty-print thêm khoảng trắng làm phình ~30% chuỗi JSON) tạo 1 `Blob` đơn trong RAM. Nếu sau 2–3 năm có 15.000+ đơn + gộp thêm ảnh Base64 vào 1 file JSON duy nhất, chuỗi JSON có thể vượt **100–300 MB**, gây treo/văng tab trên trình duyệt điện thoại hoặc Android WebView.
  - **Phát hiện B-03 (Chưa có luồng Restore tự động trong UI & Thiếu cờ `isPruned` / `backupBatchId` khi dọn ảnh):**
    - `cleanupOldGuestDocumentPhotos` (`pmsActions.ts:3101-3130`) hiện mới đặt `isCleaned: true`, `cleanedAt`, `cleanedBy` sau khi quét đơn cũ `> retentionDays`, nhưng **chưa có cơ chế kiểm tra file backup hợp lệ trước khi xóa** và chưa có `backupBatchId` liên kết tới lô ảnh đã xuất.

- **Phân nhóm ngân sách:** **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)** (chi tiết kiến trúc tách Core Backup & Media Archive Export được trình bày đầy đủ tại báo cáo `13_BACKUP_MEDIA_ARCHITECTURE.md`).
