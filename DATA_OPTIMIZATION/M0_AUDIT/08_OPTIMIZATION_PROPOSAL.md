# 08 — ĐỀ XUẤT TỐI ƯU HÓA PHÂN LOẠI THEO 4 NHÓM NGÂN SÁCH (M1–M4)

Tất cả đề xuất dưới đây tuân thủ **Nguyên tắc 1.2** (phân loại rõ 4 nhóm ngân sách & hạ tầng) và chỉ triển khai sau khi Chủ dự án phê duyệt M0.

---

## Nhóm 1 — Tối ưu ngay trên Firebase Spark (`0đ`, Miễn phí, Triển khai ở M1–M4)

| Mã | Hạng mục tối ưu | Mục tiêu / Tệp liên quan | Tác động ước tính | Rủi ro & Biện pháp kiểm soát |
|---|---|---|---|---|
| **OPT-1.1** | **Tách Hot State trong `PmsContext.tsx` (M1)** | Chỉ lắng nghe `onSnapshot` cho `bookings` (`in_house`, `reserved`, `checked_out` trong 7 ngày gần nhất), `rooms`, `room_types`, `hotel_config`, `room_maintenances` đang mở | Giảm **80–95% Firestore Reads** khi mở app ở năm 2–5 | Màn hình báo cáo cũ & tra cứu cũ chuyển sang truy vấn theo nhu cầu; giữ nguyên `room_occupancy` |
| **OPT-1.2** | **Calendar Sliding Window + RAM Cache theo tháng (M1)** | `TimelineCalendarView.tsx`: query `checkOut >= windowStart` (lọc `checkIn <= windowEnd` trên client) + cache RAM `Map<YYYY-MM, Booking[]>` | Bảo đảm **100%** đơn dài hạn vắt tháng hiển thị đủ; 0 read lặp khi chuyển qua lại giữa các tháng đã xem | Invalidate cache tháng khi có tạo/sửa/hủy đơn |
| **OPT-1.3** | **Server-side Cursor Pagination + Composite Indexes (M2)** | `BookingsAndGroupsView`, `FinanceReportsView`, `OtaReconciliationView`, `StaffAndAuditView` + `firestore.indexes.json` | Tải `20–30` bản ghi/lần bằng `orderBy` + `limit` + `startAfter`, thay cho `slice` toàn bộ collection | Cập nhật `PaginationBar` hỗ trợ chế độ Cursor (`Trước / Sau / Tải thêm`) |
| **OPT-1.4** | **Chuẩn hóa `searchTokens` gọn nhẹ trên `bookings` & `guests` (M2)** | Tìm kiếm không dấu theo từ, mã đơn, SĐT chuẩn hóa qua `array-contains` | Tìm kiếm chính xác trong tập 10.000–50.000 bản ghi mà không tải toàn collection | Không sinh n-gram/substring gây phình doc; xem chi tiết tại `12_SEARCH_TOKEN_DESIGN.md` |
| **OPT-1.5** | **Bảng tổng hợp `monthly_summaries/{YYYY-MM}` (M3)** | `DashboardView`, `FinanceReportsView`, `revenueMetrics.ts` | Đọc P&L 12 tháng chỉ tốn **12 reads** thay vì 5.000–30.000 reads | Cập nhật nhanh + đối soát tái tạo từ `transactions` tháng qua `revenueMetrics.ts` |
| **OPT-1.6** | **Tách Core Backup & Media Archive + `isPruned` / `backupBatchId` (M4)** | `backupExport.ts`, `SettingsAndAdminView.tsx`, `guest_documents` | Chống tràn RAM WebView/Mobile, không mất ảnh trước khi dọn | Xác minh đọc được & checksum manifest trước khi cho phép gắn `isPruned: true` |
| **OPT-1.7** | **Gỡ `logoBase64` dư thừa (`270.4 KB`) trong `form_templates` (M1)** | `form_templates` (3 docs) — hiện đã dùng `hotel_config/main.hotelLogoBase64` | Giảm ~`270 KB` tải thừa mỗi lần mở app | Kiểm tra tương thích ngược `PrintableFormModal.tsx` trước khi dọn trường cũ |

---

## Nhóm 2 — Có thể triển khai nhưng cần kiểm chứng kỹ thuật

| Mã | Hạng mục | Nội dung cần kiểm chứng |
|---|---|---|
| **OPT-2.1** | **Tinh chỉnh `cacheSizeBytes` & dọn cache an toàn trên Capacitor Android WebView** | Cần đo thực tế trên thiết bị Android/Capacitor (xem báo cáo `14_ANDROID_WEBVIEW_CACHE_AUDIT.md`). Tuyệt đối không xóa IndexedDB khi còn `hasPendingWrites`. |
| **OPT-2.2** | **Đóng gói Media Archive thành nhiều file lô (chunked JSON/NDJSON theo tháng hoặc 50 hồ sơ/lô)** | Kiểm tra bộ nhớ đỉnh trên Android WebView tầm trung (RAM 3–4 GB) khi xuất 50–100 ảnh Base64 (~7.5–15 MB/lô) không dùng thư viện nặng ngoài. |

---

## Nhóm 3 — Chỉ triển khai khi nâng cấp hạ tầng (Blaze / Trả phí)

| Mã | Hạng mục | Ngưỡng kích hoạt (Trigger) | Ghi chú |
|---|---|---|---|
| **OPT-3.1** | **Chuyển ảnh `guest_documents` sang Firebase Cloud Storage / S3** | Khi dung lượng Firestore tiến sát **700–800 MB** (ngưỡng Spark 1 GiB) hoặc >5.000 ảnh giấy tờ hoạt động đồng thời | Vẫn giữ metadata & `isPruned` trong Firestore |
| **OPT-3.2** | **Cloud Functions tự động tính `monthly_summaries` & dọn ảnh định kỳ** | Khi bật gói Blaze và có nhiều thiết bị ghi đồng thời cao (>500 giao dịch/ngày) | Thay thế bước tái tạo thủ công từ client |
| **OPT-3.3** | **Search Engine chuyên dụng (Typesense / Meilisearch / Algolia)** | Khi lễ tân yêu cầu tìm kiếm mờ (fuzzy), gõ sai chính tả hoặc tìm substring giữa chuỗi trên >30.000 hồ sơ | Không phù hợp giai đoạn `0đ` hiện tại |

---

## Nhóm 4 — Chưa cần thiết ở quy mô hiện tại (Tránh Over-Engineering)

| Mã | Hạng mục | Lý do chưa cần thiết |
|---|---|---|
| **OPT-4.1** | **Sharding `room_occupancy` hoặc tách nhiều database** | Khách sạn có `15` phòng (`432`–`5.500` doc `room_occupancy`/năm), mỗi doc `< 500 B`, xa ngưỡng giới hạn |
| **OPT-4.2** | **N-gram / Suffix Search Tokens trong Firestore** | Làm phình document `bookings`/`guests` gấp 3–5 lần, tăng chi phí write index không cần thiết ở quy mô 15 phòng |
| **OPT-4.3** | **GraphQL / Backend API riêng (Node.js/PostgreSQL)** | Đánh mất lợi thế vận hành serverless `0đ` và offline cache sẵn có của Firebase SDK |
