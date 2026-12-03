# 02 — KIỂM TOÁN TRUY VẤN FIRESTORE (FIRESTORE QUERY AUDIT)

- **Phạm vi:** Toàn bộ lời gọi `getDoc`, `getDocs`, `onSnapshot`, `writeBatch`, `runTransaction` trong `src/`
- **Trạng thái:** `[Đã xác minh bằng mã nguồn]`

---

## 1. Bảng Kiểm Kê Toàn Bộ Truy Vấn Đọc (`getDoc` / `getDocs` / `onSnapshot`)

| STT | Tệp & Dòng | Hàm / Collection | Loại truy vấn | Điều kiện lọc / `limit` | Đánh giá rủi ro Reads |
|---:|---|---|---|---|---|
| 1 | `src/context/PmsContext.tsx:204,221` | `system_meta/bootstrap` | `getDoc` | 1 doc cố định | Thấp (`1` read/phiên) |
| 2 | `src/context/PmsContext.tsx:265,306,315,370,375` | `staff_users/{uid}` | `getDoc` | 1 doc theo UID | Thấp (`1-2` reads/đăng nhập) |
| 3 | `src/context/PmsContext.tsx:487-522` | `hotel_config/main` | `onSnapshot(doc)` | 1 doc | Thấp |
| 4 | `src/context/PmsContext.tsx:525-535` | `form_templates` | `onSnapshot(collection)` | Không filter (3 docs) | Thấp về số doc, nhưng payload `265.5 KB` |
| 5 | `src/context/PmsContext.tsx:538-559` | `room_types` | `onSnapshot(collection)` | Không filter (4 docs) | Thấp |
| 6 | `src/context/PmsContext.tsx:562-577` | `rooms` | `onSnapshot(collection)` | Không filter (15 docs) | Thấp |
| 7 | `src/context/PmsContext.tsx:580-596` | `bookings` | `onSnapshot(collection)` | **Không `where`, không `limit`** | **CAO (P0)** — tải 962 docs mỗi lần cold start / cache miss; sau 3 năm ~18.000–22.000 docs |
| 8 | `src/context/PmsContext.tsx:599-604` | `booking_groups` | `onSnapshot(collection)` | **Không `where`, không `limit`** | **TRUNG BÌNH (P1)** — 91 docs, tăng tuyến tính theo đoàn |
| 9 | `src/context/PmsContext.tsx:607-612` | `guests` | `onSnapshot(collection)` | **Không `where`, không `limit`** | **CAO (P1)** — 663 docs, tăng ~300–500 khách/tháng |
| 10 | `src/context/PmsContext.tsx:615-624` | `customer_groups` | `onSnapshot(collection)` | Không filter (5 docs) | Thấp |
| 11 | `src/context/PmsContext.tsx:627-637` | `transactions` | `onSnapshot(collection)` | **Không `where`, không `limit`** | **CAO (P0)** — 841 docs, tăng ~600–900 giao dịch/tháng |
| 12 | `src/context/PmsContext.tsx:640-677` | `ota_payout_batches`, `ota_adjustments`, `post_checkout_adjustments`, `room_maintenances`, `shift_handovers` | `onSnapshot(collection)` | Không `where`, không `limit` | Trung bình — nhỏ ở năm 1, tăng dần theo năm (`shift_handovers` 365–730 doc/năm) |
| 13 | `src/context/PmsContext.tsx:688-723` | `staff_users` | `onSnapshot` | Admin: full collection; Staff: 1 doc | Thấp |
| 14 | `src/context/PmsContext.tsx:726-732` | `audit_logs` | `onSnapshot(query)` | `orderBy('timestamp', 'desc'), limit(250)` | Tốt (đã có `limit(250)`) |
| 15 | `src/lib/geminiOcr.ts:163` & `SettingsAndAdminView.tsx:334` | `system_config/global_settings` | `getDoc` | 1 doc | Thấp (không tải lặp vô hạn) |
| 16 | `src/lib/pmsActions.ts:203` | `guests/WALK_IN_DEFAULT` | `getDoc` | 1 doc khi tạo đơn khách lẻ | Thấp |
| 17 | `src/lib/pmsActions.ts:638` | `guest_documents/{id}` | `getDoc` | 1 doc khi mở xem ảnh | Rất tốt (Lazy load) |
| 18 | `src/lib/pmsActions.ts:1202` | `booking_groups/{groupId}` | `getDoc` | 1 doc khi check-out | Thấp |
| 19 | `src/lib/pmsActions.ts:3077` | `guest_documents` | `getDocs(where('isCleaned', '==', false))` | Thủ công bởi SuperAdmin | Thấp (chạy theo nút bấm) |
| 20 | `src/lib/pmsActions.ts:3160` | `staff_users` | `getDocs(where('username', '==', ...))` | Khi tạo nhân viên | Thấp |
| 21 | `src/lib/occupancyService.ts:177` | `room_occupancy/{roomId}_{date}` | `tx.get` | Chỉ các ngày `[checkIn, checkOut]` bị tác động | Rất tốt (O(N_nights) reads) |
| 22 | `src/lib/occupancyService.ts:310` | `room_occupancy` | `getDocs(collection)` | Toàn bộ collection | Chấp nhận được vì chỉ dùng trong `auditAndRebuildOccupancy` (công cụ bảo trì thủ công) |

---

## 2. Phát Hiện Chi Tiết Các Điểm Nóng Reads / Writes

### Phát hiện Q-01: Tải toàn bộ `bookings`, `transactions`, `guests`, `booking_groups` ngay khi khởi động
- **Vị trí:** `src/context/PmsContext.tsx:580-637`
- **Hiện trạng:** `PmsContext` khởi tạo đồng loạt 15 `onSnapshot` ngay khi nhân viên đăng nhập, tải toàn bộ `bookings` (962), `transactions` (841), `guests` (663), `booking_groups` (91) về RAM và lưu vào IndexedDB cache.
- **Vấn đề:** Khi dữ liệu đạt 10.000–30.000 bản ghi sau 2–4 năm, mỗi phiên đăng nhập mới trên thiết bị trống (hoặc xóa cache) sẽ tiêu tốn **20.000–50.000 Firestore Reads** cho 1 lần mở app — chạm trần **50.000 Reads/ngày** của gói Firebase Spark chỉ với 1–2 nhân viên đăng nhập mới.
- **Mức độ ưu tiên:** **P0 (Nghiêm trọng)**
- **Ảnh hưởng Reads/Writes:** Hiện tại ~2.600 reads/cold start; năm thứ 3 có thể lên tới ~25.000–40.000 reads/cold start.
- **Phân nhóm ngân sách:** **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)**
- **Phương án xử lý (M1–M3):** Tách Hot State (`in_house`, `reserved`, `checked_out` 7 ngày) + Calendar Window + Server-side Cursor Pagination + `monthly_summaries`.
- **Rủi ro:** Bảng báo cáo P&L năm hoặc tìm kiếm đơn cũ cần đọc từ `monthly_summaries` hoặc truy vấn server-side thay vì lọc trên mảng `bookings` trong RAM.
- **Cách kiểm thử:** Đo bộ đếm Firestore Reads trên Local Emulator Suite khi đăng nhập mới từ trình duyệt ẩn danh trước và sau M1.

### Phát hiện Q-02: Hàm tự chữa lành `paymentSyncCheckedRef` quét toàn bộ `bookings` + `transactions` trên client
- **Vị trí:** `src/context/PmsContext.tsx:863-922`
- **Hiện trạng:** Mỗi khi mở ứng dụng (`dataLoaded === true`), `useEffect` chạy vòng lặp qua toàn bộ `bookings` và `transactions` để kiểm tra đồng bộ `depositPaid/guestPaid/paidAmount/balanceDue/otaReceivableAmount` và gọi `writeBatch` nếu lệch.
- **Vấn đề:** Nếu ở M1 chỉ tải Hot State mà vẫn giữ `useEffect` này chạy trên tập con hoặc chạy mỗi phiên, cần đảm bảo không tính sai khi thiếu `transactions` lịch sử của đơn cũ.
- **Mức độ ưu tiên:** **P1 (Cao)**
- **Ảnh hưởng Reads/Writes:** 0 reads thêm (dùng dữ liệu đã tải), phát sinh writes 1 lần nếu có đơn lệch.
- **Phân nhóm ngân sách:** **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)**
- **Phương án xử lý:** Khi tách Hot State ở M1, chỉ áp dụng kiểm tra đồng bộ cho đơn Hot State có đủ `transactions` đi kèm, hoặc chuyển thành tác vụ kiểm toán thủ công cho Admin.
- **Rủi ro:** Nếu tắt sớm trước khi dữ liệu lịch sử được đồng bộ hết, một số đơn cũ chưa mở lại có thể còn lệch trường cache trên doc.
- **Cách kiểm thử:** Kiểm tra đơn `LIK00842` và các đơn OTA hỗn hợp trên Emulator sau khi áp dụng Hot State.

### Phát hiện Q-03: Thiếu Composite Indexes cho truy vấn phân trang & lọc theo khoảng ngày
- **Vị trí:** `firestore.indexes.json:1-21`
- **Hiện trạng:** Hiện chỉ có **2 composite indexes**:
  1. `bookings`: `(status ASC, checkIn ASC)`
  2. `guest_documents`: `(bookingId ASC, uploadedAt DESC)`
- **Vấn đề:** Chưa có index nào cho phân trang server-side trên `bookings` (`createdAt DESC`, `status + createdAt DESC`, `checkOut`), `transactions` (`date DESC`, `bookingId + date DESC`), `guests` (`updatedAt DESC`, `searchTokens + updatedAt DESC`), `booking_groups` (`createdAt DESC`).
- **Mức độ ưu tiên:** **P1 (Cao)**
- **Phân nhóm ngân sách:** **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)** (Firebase Spark cho phép tạo tới 200 composite indexes miễn phí).
- **Phương án xử lý:** Bổ sung composite indexes đồng bộ với các truy vấn M1–M2.
- **Rủi ro:** Mỗi index tăng nhẹ dung lượng lưu trữ index (~vài % storage) và chi phí write index (không đáng kể ở quy mô ~20–50 đơn/ngày).
- **Cách kiểm thử:** Chạy toàn bộ truy vấn mới trên Firestore Emulator để bắt lỗi thiếu index trước khi deploy.
