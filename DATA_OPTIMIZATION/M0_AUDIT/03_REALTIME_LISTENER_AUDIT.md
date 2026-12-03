# 03 — KIỂM TOÁN REALTIME LISTENERS (REALTIME LISTENER AUDIT)

- **Tệp nguồn chính:** `src/context/PmsContext.tsx:450-744`
- **Trạng thái:** `[Đã xác minh bằng mã nguồn]`

---

## 1. Bản Đồ Vòng Đời Realtime Listeners Hiện Tại

Tất cả listener được khởi tạo tập trung trong 1 `useEffect` duy nhất tại `src/context/PmsContext.tsx:450-743` và chỉ hủy (`unsubs.forEach(fn => fn())`) khi người dùng đăng xuất hoặc `hydrationAttempt` thay đổi.

| Nhóm | Listener (`onSnapshot`) | Dòng mã nguồn | Scope dữ liệu | Tần suất thay đổi thực tế | Đánh giá cần thiết Realtime? |
|---|---|---|---|---|---|
| Core Gate | `hotel_config/main` | `:487` | 1 doc | Rất thấp (vài lần/tháng) | Có (đồng bộ khóa sổ, VietQR) |
| Core Gate | `room_types` | `:538` | 4 docs | Rất thấp | Có (giá phòng, cấu hình giờ) |
| Core Gate | `rooms` | `:562` | 15 docs | Cao (`hkStatus` sạch/bẩn) | **Bắt buộc Realtime** |
| Core Gate | `bookings` | `:580` | **Toàn bộ (962 docs)** | Cao (chỉ trên ~15-30 đơn đang ở/sắp đến) | **Chỉ cần Realtime cho Hot State**, không cần cho 940+ đơn đã trả/hủy |
| Core Gate | `transactions` | `:627` | **Toàn bộ (841 docs)** | Trung bình (~10-20 giao dịch/ngày) | **Chỉ cần Realtime cho giao dịch gần đây / đang mở đơn** |
| Phụ trợ | `form_templates` | `:525` | 3 docs (`265.5 KB`) | Rất thấp | Có thể dùng `getDocs` + cache hoặc 1 listener nhẹ sau khi gỡ logoBase64 |
| Phụ trợ | `booking_groups` | `:599` | Toàn bộ (91 docs) | Thấp-Trung bình | Chỉ cần nhóm `active` hoặc tải theo trang |
| Phụ trợ | `guests` | `:607` | Toàn bộ (663 docs) | Thấp-Trung bình | **Không cần Realtime toàn collection** — chuyển sang Server Query + Search |
| Phụ trợ | `customer_groups` | `:615` | 5 docs | Rất thấp | Có (nhỏ) |
| Phụ trợ | `ota_payout_batches` | `:640` | 4 docs | Rất thấp | Không cần Realtime toàn cục — tải khi mở tab OTA |
| Phụ trợ | `ota_adjustments` | `:648` | 0–4 docs | Rất thấp | Tải khi mở tab OTA |
| Phụ trợ | `post_checkout_adjustments` | `:656` | 0–8 docs | Rất thấp | Tải theo đơn hoặc tab Tài chính |
| Phụ trợ | `room_maintenances` | `:664` | 0–14 docs | Thấp | Chỉ cần bảo trì chưa hoàn tất (`status != 'completed'`) |
| Phụ trợ | `shift_handovers` | `:672` | 0–10 docs | 1-2 lần/ngày | Chỉ cần 30 ngày gần nhất hoặc tải theo trang |
| Phân quyền | `staff_users` | `:688, :705` | 2-3 docs (Admin) / 1 doc (Staff) | Rất thấp | Tốt (đã cô lập quyền riêng tư) |
| Nhật ký | `audit_logs` | `:726` | `limit(250)` | Cao (mỗi thao tác) | Chấp nhận được (`limit(250)`); nên tách khỏi luồng khởi động chính |

---

## 2. Phân Tích Rủi Ro Vòng Đời & Tải Khởi Động (Hydration Gate)

### Phát hiện L-01: 15 Listeners chạy đồng loạt ngay khi mở ứng dụng
- **Vị trí:** `src/context/PmsContext.tsx:486-732`
- **Hiện trạng:** Dù lễ tân chỉ mở màn hình **Sơ đồ phòng** hoặc **Lịch Calendar**, hệ thống vẫn mở đủ 15 `onSnapshot`, tải toàn bộ `guests`, `transactions`, `ota_payout_batches`, `audit_logs`, `shift_handovers`.
- **Vấn đề:**
  1. Gây nghẽn băng thông khởi động trên mạng di động yếu (3G/4G) tại quầy lễ tân hoặc trên Android WebView.
  2. Mỗi khi có 1 thay đổi nhỏ trên `bookings` hoặc `transactions`, `enrichedBookings` (`PmsContext.tsx:840-860`) phải chạy `useMemo` duyệt lại toàn bộ mảng `bookings` và `transactions`, làm tăng CPU render trên điện thoại cấu hình thấp.
- **Mức độ ưu tiên:** **P0 (Nghiêm trọng)**
- **Ảnh hưởng Reads/Writes/RAM:** Tốn ~2.600 reads khi cold start hiện tại; ~25.000+ reads ở năm 3; tiêu tốn RAM giữ toàn bộ mảng JS objects.
- **Phân nhóm ngân sách:** **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)**
- **Phương án xử lý:**
  - Giữ Realtime (`onSnapshot`) cho **Hot State** (`hotel_config`, `rooms`, `room_types`, `bookings` đang `in_house`/`reserved` + `checked_out` 7 ngày gần nhất, `room_maintenances` đang mở).
  - Chuyển các collection lịch sử/danh sách dài (`guests`, `transactions` cũ, `booking_groups` cũ, `ota_payout_batches`, `shift_handovers`) sang **On-Demand Query + Pagination** khi người dùng mở đúng tab chức năng.
- **Rủi ro:** Các màn hình tổng hợp nhanh (`DashboardView`, `FinanceReportsView`) đang đọc trực tiếp `bookings` và `transactions` từ `usePms()` sẽ cần nguồn dữ liệu tổng hợp (`monthly_summaries` ở M3 hoặc truy vấn theo kỳ) để không mất số liệu.
- **Cách kiểm thử:** Kiểm tra số lượng active `onSnapshot` trong Network/Emulator logs khi mở từng tab và xác minh không có memory leak khi chuyển tab.
