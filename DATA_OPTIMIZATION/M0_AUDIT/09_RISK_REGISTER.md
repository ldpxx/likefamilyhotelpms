# 09 — SỔ ĐĂNG KÝ RỦI RO (RISK REGISTER)

| Mã rủi ro | Mô tả rủi ro | Xác suất | Mức độ | Giai đoạn | Biện pháp phòng ngừa / Giảm thiểu |
|---|---|---:|---:|---|---|
| **RSK-01** | **Vượt hạn mức `50.000 Reads/ngày` của gói Firebase Spark** khi dữ liệu đạt 10.000+ đơn do `PmsContext` tải toàn bộ collection mỗi lần cold start | Cao (năm 2–3) | Nghiêm trọng | Hiện tại → M1 | Triển khai OPT-1.1 (Hot State), OPT-1.2 (Calendar Window) và OPT-1.3 (Cursor Pagination) |
| **RSK-02** | **Sót đơn dài hạn vắt tháng trên Lịch Calendar** nếu lọc `checkIn >= windowStart` khi chuyển sang query theo khoảng ngày | Trung bình (nếu thiết kế sai) | Nghiêm trọng | M1 | Bắt buộc dùng query `checkOut >= windowStart` kết hợp lọc `checkIn <= windowEnd` trên client (`05_CALENDAR_OCCUPANCY_AUDIT.md`) |
| **RSK-03** | **Sai lệch báo cáo P&L năm hoặc `enrichedBookings`** khi tách Hot State làm thiếu `transactions` lịch sử trong RAM | Cao (nếu không đồng bộ M3) | Nghiêm trọng | M1–M3 | Triển khai `monthly_summaries` (M3) kèm nút đối soát tái tạo từ nguồn `transactions` + `revenueMetrics.ts` |
| **RSK-04** | **Tràn giới hạn `1 GiB` lưu trữ Spark hoặc tràn RAM WebView** do tích tụ ảnh Base64 trong `guest_documents` qua nhiều năm | Trung bình-Cao (năm 2+) | Cao | M4 | Giới hạn `<150 KB/ảnh` (đã có), tách Media Archive Export theo lô + dọn ảnh an toàn giữ metadata `isPruned` |
| **RSK-05** | **Mất ảnh vĩnh viễn khi SuperAdmin dọn `guest_documents`** nếu file sao lưu bị lỗi/chưa tải xong | Thấp-Trung bình | Nghiêm trọng | M4 | Bắt buộc kiểm tra đọc lại & checksum manifest trước khi cho phép xác nhận gắn `isPruned: true` |
| **RSK-06** | **Mất dữ liệu offline chưa đồng bộ trên Android WebView** nếu dọn IndexedDB khi mạng chập chờn | Trung bình | Cao | M1–M4 | Chỉ cho phép nút "Làm sạch cache cục bộ" hoạt động khi `waitForPendingWrites()` hoàn tất hoặc không có ghi chờ |
| **RSK-07** | **Nhầm lẫn giới hạn tìm kiếm `array-contains`** của Firestore khiến lễ tân gõ 2–3 ký tự giữa tên không ra kết quả | Trung bình | Trung bình | M2 | Thiết kế `searchTokens` gồm prefix/từ đầy đủ + hiển thị gợi ý tìm theo mã đơn, SĐT hoặc họ tên đầy đủ |
