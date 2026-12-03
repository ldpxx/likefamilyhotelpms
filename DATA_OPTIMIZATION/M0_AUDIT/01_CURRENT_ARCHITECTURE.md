# 01 — KIẾN TRÚC DỮ LIỆU HIỆN TẠI (CURRENT ARCHITECTURE)

- **Phiên bản hệ thống:** Like Family Hotel PMS `v2.2.2` (Production `likefamilypms`, `https://likefamilypms.web.app`)
- **Ngày kiểm toán:** `2026-12-03`
- **Trạng thái:** Chỉ đọc & Kiểm toán (Read-Only Audit — không thay đổi mã nguồn hay Production)

---

## 1. Ngăn Xếp Công Nghệ & Ràng Buộc Hạ Tầng (`0đ` Firebase Spark)

| Thành phần | Công nghệ / Cấu hình thực tế | Nhãn xác minh |
|---|---|---|
| Frontend | React `18.3.1`, TypeScript `~5.7.2`, Vite `6.1.0`, Tailwind CSS `v4.0.9`, `recharts`, `xlsx`, `html-to-image` (`package.json:11-29`) | `[Đã xác minh bằng mã nguồn]` |
| PWA & Offline UI | `vite-plugin-pwa` `0.21.1` (Workbox `autoUpdate`, `maximumFileSizeToCacheInBytes: 5 MiB`, `vite.config.ts:10-35`) | `[Đã xác minh bằng mã nguồn]` |
| Database & Auth | Firebase SDK `^11.1.0` (`firebase/app`, `firebase/auth`, `firebase/firestore` — `src/lib/firebase.ts:1-11`) | `[Đã xác minh bằng mã nguồn]` |
| Lưu trữ ảnh | Base64 nén JPEG (`< 150 KB/ảnh`) lưu trực tiếp trong Firestore `guest_documents` & `hotel_config/main.hotelLogoBase64`; **0 import** `firebase/storage` (`src/lib/firebase.ts:14`, `src/lib/imageCompression.ts:3-7`) | `[Đã xác minh bằng mã nguồn]` |
| Xác thực | Email/Password (`<username>@likefamilyhotel.com`) + Secondary App `StaffCreator` (`src/lib/firebase.ts:16-60`); **0** `GoogleAuthProvider`, **0** Cloud Functions | `[Đã xác minh bằng mã nguồn]` |
| Mobile Wrapper | Chưa có thư mục `android/` hoặc `capacitor.config.*` trong workspace hiện tại | `[Đã xác minh bằng mã nguồn]` |

---

## 2. Kiểm Kê Toàn Bộ Collections & Phân Loại Dữ Liệu

Tổng cộng hệ thống có **17 collections / sentinel** được quy định trong `firestore.rules` (`firestore.rules:76-258`) và `PmsContext.tsx` (`src/context/PmsContext.tsx:486-732`).

### 2.1. Bảng Phân Loại Dữ Liệu & Số Liệu Đo Thực Tế

| STT | Collection | Phân loại tầng dữ liệu | Số doc Production (Go-Live 28/11/2026) | Avg / P95 / Max Size (đo từ Backup Pre-GoLive `28/11`) | Cơ chế tải hiện tại (`PmsContext.tsx`) | Nhãn xác minh |
|---:|---|---|---:|---|---|---|
| 1 | `hotel_config` (`main`) | Cấu hình hệ thống + Logo Base64 | `1` | `32.3 KB` (kèm logo) / `1.4 KB` (không logo) | `onSnapshot(doc)` 1 doc (`:487`) | `[Đã đo bằng dữ liệu thực tế]` |
| 2 | `form_templates` | Mẫu phiếu in + Logo nhúng cũ | `3` | Avg `90.6 KB` · Max `270.4 KB` | `onSnapshot(collection)` toàn bộ (`:525`) | `[Đã đo bằng dữ liệu thực tế]` |
| 3 | `room_types` | Hạng phòng & giá giờ 3 bậc | `4` | Avg `579 B` · Max `644 B` | `onSnapshot(collection)` toàn bộ (`:538`) | `[Đã đo bằng dữ liệu thực tế]` |
| 4 | `rooms` | **Hot State** — 15 phòng vận hành | `15` | Avg `206 B` · Max `212 B` | `onSnapshot(collection)` toàn bộ (`:562`) | `[Đã đo bằng dữ liệu thực tế]` |
| 5 | `bookings` | **Hỗn hợp Hot + Lịch sử** | `962` | Avg `1.94 KB` · P95 `2.16 KB` · Max `2.26 KB` | `onSnapshot(collection)` **TOÀN BỘ** (`:580`) | `[Đã đo bằng dữ liệu thực tế]` |
| 6 | `booking_groups` | Đơn khách đoàn | `91` | Avg `435 B` · Max `448 B` | `onSnapshot(collection)` **TOÀN BỘ** (`:599`) | `[Đã đo bằng dữ liệu thực tế]` |
| 7 | `guests` | **CRM** — Hồ sơ khách hàng | `663` | Avg `497 B` · P95 `531 B` · Max `544 B` | `onSnapshot(collection)` **TOÀN BỘ** (`:607`) | `[Đã đo bằng dữ liệu thực tế]` |
| 8 | `customer_groups` | Nhóm khách thủ công | `5` | ~`180 B` (ước lượng schema) | `onSnapshot(collection)` toàn bộ (`:615`) | `[Đã xác minh bằng mã nguồn]` |
| 9 | `transactions` | **Tài chính bất biến** (Ledger) | `841` | Avg `412 B` · P95 `441 B` · Max `506 B` | `onSnapshot(collection)` **TOÀN BỘ** (`:627`) | `[Đã đo bằng dữ liệu thực tế]` |
| 10 | `ota_payout_batches` | Lô đối soát OTA đã về tiền | `4` | Avg `628 B` · Max `911 B` | `onSnapshot(collection)` toàn bộ (`:640`) | `[Đã đo bằng dữ liệu thực tế]` |
| 11 | `ota_adjustments` | Điều chỉnh công nợ OTA | `0`–`4` | Avg `434 B` · Max `436 B` | `onSnapshot(collection)` toàn bộ (`:648`) | `[Đã đo bằng dữ liệu thực tế]` |
| 12 | `post_checkout_adjustments` | Điều chỉnh sau check-out | `0`–`8` | Avg `470 B` · Max `476 B` | `onSnapshot(collection)` toàn bộ (`:656`) | `[Đã đo bằng dữ liệu thực tế]` |
| 13 | `room_maintenances` | Bảo trì phòng | `0`–`14` | Avg `451 B` · Max `502 B` | `onSnapshot(collection)` toàn bộ (`:664`) | `[Đã đo bằng dữ liệu thực tế]` |
| 14 | `shift_handovers` | Biên bản giao ca | `0`–`10` | Avg `376 B` · Max `380 B` | `onSnapshot(collection)` toàn bộ (`:672`) | `[Đã đo bằng dữ liệu thực tế]` |
| 15 | `staff_users` | Tài khoản nhân viên | `2`–`3` | Avg `504 B` · Max `513 B` | `onSnapshot(collection)` (Admin) hoặc `doc` (`:686-723`) | `[Đã đo bằng dữ liệu thực tế]` |
| 16 | `audit_logs` | Nhật ký kiểm toán bất biến | `38` | Avg `722 B` · P95 `1.01 KB` · Max `1.05 KB` | `onSnapshot(limit(250))` (`:726`) | `[Đã đo bằng dữ liệu thực tế]` |
| 17 | `room_occupancy` | **Chỉ mục khóa phòng** (`{roomId}_{YYYY-MM-DD}`) | `432` | Avg `294 B` · P95 `416 B` · Max `416 B` | Không lắng nghe toàn cục; đọc trong `runTransaction` (`occupancyService.ts:177`) | `[Đã đo bằng dữ liệu thực tế]` |
| 18 | `guest_documents` | **Tài liệu & Ảnh Base64** | Chưa đo live | Tối đa lý thuyết ~`450 KB` Base64 (3 ảnh × `<150 KB`) | **Tách biệt tốt**: chỉ `getDoc(id)` khi mở hồ sơ (`pmsActions.ts:638`) | `[Đã xác minh bằng mã nguồn]` |

> **Lưu ý về dữ liệu đo thực tế:** Số lượng tài liệu Production được đối chiếu từ biên bản bàn giao Go-Live [`01_GOLIVE_HANDOVER_REPORT.md`](file:///g:/VibeCode/Hotel%20PMS/QA_REPORTS/GOHOST_MIGRATION_2026/01_GOLIVE_HANDOVER_REPORT.md#L25-L34); kích thước document Min/Avg/P95/Max được đo trực tiếp từ tệp sao lưu [`backups/firestore_backup_pre_golive_2026-11-28.json`](file:///g:/VibeCode/Hotel%20PMS/backups/firestore_backup_pre_golive_2026-11-28.json). Dung lượng thực tế của `guest_documents` phát sinh sau Go-Live `[Chưa thể xác minh]` do không đọc ghi trực tiếp Production trong M0.

---

## 3. Nhận Định Kiến Trúc Tổng Quan

- **Điểm mạnh đã đạt được (`v2.2.2`):** `[Đã xác minh bằng mã nguồn]`
  - Đã tách hoàn toàn ảnh Base64 sang `guest_documents` (chỉ đọc theo `documentId` qua `getDoc`), không nhúng vào `bookings` hay `guests`.
  - Đã xây dựng chỉ mục `room_occupancy/{roomId}_{YYYY-MM-DD}` kết hợp `runTransaction()` và đệm dọn phòng 5 phút (`occupancyService.ts:139-253`).
  - Đã giới hạn `audit_logs` bằng `limit(250)` (`PmsContext.tsx:727`) và khóa bất biến `transactions`, `post_checkout_adjustments`, `audit_logs` tại `firestore.rules:235-258`.
- **Nút thắt kiến trúc chính (P0/P1):** `[Đã xác minh bằng mã nguồn]`
  - `PmsContext.tsx` đang mở **15 `onSnapshot` toàn cục** ngay khi đăng nhập và tải **100% collection** không giới hạn cho `bookings` (`962` đơn), `guests` (`663`), `transactions` (`841`), `booking_groups` (`91`).
  - Toàn bộ phân trang (`PaginationBar` / `usePagination`) và lọc/tìm kiếm ở các màn hình danh sách dài hiện đang chạy **100% trên RAM client** sau khi đã tải toàn bộ collection.
  - Ngoài ra, `PmsContext.tsx:863-922` thực thi `paymentSyncCheckedRef` quét toàn bộ `bookings` + `transactions` trên client khi khởi động; và `form_templates` còn chứa 1 document nặng `270.4 KB` (nhúng logo cũ).
