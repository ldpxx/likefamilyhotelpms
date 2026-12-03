# 10 — BÁO CÁO TỔNG KẾT MILESTONE 0 (M0 FINAL REPORT)

- **Dự án:** Like Family Hotel PMS (`v2.2.2` — Production `likefamilypms`, `https://likefamilypms.web.app`)
- **Ngày hoàn thành kiểm toán M0:** `2026-12-03`
- **Trạng thái tuân thủ:** **100% Read-Only Audit** — Không sửa `src/`, không thay đổi `firestore.rules` / schema, không ghi/xóa Production, không deploy, không bật Blaze/Storage/Cloud Functions.

---

## 1. Tóm Tắt Hiện Trạng & Số Liệu Nền (Baseline)

| Chỉ số | Giá trị hiện tại | Trạng thái |
|---|---|---|
| Số phòng vận hành | **`15` phòng** (`P.201`–`P.503`, `4` loại phòng) | `[Đã đo bằng dữ liệu thực tế]` |
| Quy mô Production Go-Live (`28/11/2026`) | **`962` bookings**, **`91` booking_groups**, **`663` guests**, **`841` transactions**, **`432` room_occupancy**, **`38` audit_logs**, **`4` ota_payout_batches** | `[Đã đo bằng dữ liệu thực tế]` |
| Tổng dung lượng core data (ước tính từ backup `28/11`) | ~**`1.7 MB`** JSON (chưa tính ảnh `guest_documents` phát sinh sau Go-Live) | `[Đã đo bằng dữ liệu thực tế]` |
| Số lượng Realtime Listeners khởi tạo lúc đăng nhập | **`15` `onSnapshot`** (trong đó `bookings`, `guests`, `transactions`, `booking_groups` tải **100% collection**) | `[Đã xác minh bằng mã nguồn]` |
| Số composite indexes hiện có | **`2` indexes** (`bookings: status+checkIn`, `guest_documents: bookingId+uploadedAt`) | `[Đã xác minh bằng mã nguồn]` |
| Khóa phòng & P&L | `room_occupancy` + `runTransaction()` + đệm 5 phút; `revenueMetrics.ts` khớp `0đ` lệch năm 2026 (`878.261.389đ`) | `[Đã xác minh bằng mã nguồn]` & `[Đã đo bằng dữ liệu thực tế]` |

---

## 2. Top 5 Điểm Nghẽn Cần Xử Lý Theo Lộ Trình M1–M4 (`0đ` Firebase Spark)

1. **[P0 — M1] Tải toàn bộ `bookings` & `transactions` ở `PmsContext.tsx:580, 627`:** Sẽ vượt trần 50.000 Reads/ngày ở năm 2–3 → Tách **Hot State** (`in_house`, `reserved`, `checked_out` 7 ngày) + **Calendar Sliding Window** (`checkOut >= windowStart`).
2. **[P0 — M2] Phân trang hoàn toàn trên Client (`PaginationBar.tsx`):** Các bảng dài đang tải hết về RAM rồi mới `.slice()` → Chuyển sang **Server-side Cursor Pagination** (`orderBy`, `limit`, `startAfter`) + bổ sung Composite Indexes + `searchTokens`.
3. **[P0 — M3] Báo cáo P&L phụ thuộc dữ liệu thô trong RAM (`FinanceReportsView.tsx`, `DashboardView.tsx`):** → Tạo **`monthly_summaries/{YYYY-MM}`** cập nhật nhanh + đối soát tái tạo từ `transactions` tháng qua `revenueMetrics.ts`.
4. **[P1 — M4] Backup & Quản lý ảnh `guest_documents` (`backupExport.ts`):** Thiếu `guest_documents` trong Full Backup và có nguy cơ tràn RAM nếu gộp Base64 vào 1 JSON lớn → Tách **Core Data Backup** & **Media Archive Export theo lô**, gắn metadata `isPruned: true` + `backupBatchId` sau khi kiểm tra toàn vẹn.
5. **[P1 — M1] Dọn payload `270.4 KB` logo cũ trong `form_templates`:** Giảm ngay băng thông khởi động cho mọi phiên đăng nhập.

---

## 3. Khuyến Nghị Phê Duyệt Bước Tiếp Theo

Toàn bộ **15 báo cáo kiểm toán (`01` → `15`)** đã hoàn tất trong `DATA_OPTIMIZATION/M0_AUDIT/`. Hệ thống **dừng tại cổng phê duyệt M0** để Chủ dự án rà soát trước khi triển khai **Milestone 1 (M1 — Hot State & Calendar Sliding Window)** trên nhánh phát triển và kiểm chứng trên Firebase Local Emulator Suite.
