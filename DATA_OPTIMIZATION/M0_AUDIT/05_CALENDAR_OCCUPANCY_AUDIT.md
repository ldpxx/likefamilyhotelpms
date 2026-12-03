# 05 — KIỂM TOÁN LỊCH CALENDAR & KHÓA PHÒNG (`room_occupancy`)

- **Phạm vi:** `src/components/TimelineCalendarView.tsx`, `src/lib/occupancyService.ts`, `src/lib/revenueMetrics.ts`
- **Trạng thái:** `[Đã xác minh bằng mã nguồn]` & `[Đã đo bằng dữ liệu thực tế]`

---

## 1. Kiểm Toán Cơ Chế Hiển Thị Lịch (`TimelineCalendarView.tsx`)

- **Hiện trạng (`src/components/TimelineCalendarView.tsx:73, 1202, 1546`):** `[Đã xác minh bằng mã nguồn]`
  - Component lấy toàn bộ `bookings` từ `usePms()`, gom nhóm vào `Map<roomId, Booking[]>` (`bookingsByRoom`) và lọc trên client theo khoảng ngày đang xem (`14 ngày`, `30 ngày`, `60 ngày`).
  - Quy tắc giao cắt khoảng ngày trên Calendar xử lý đúng cả đơn nhận phòng trước tháng đang xem nhưng trả trong/sau tháng (ví dụ đơn dài hạn 30–61 đêm như `LIK00830`, `LIK00783-403`).
- **Vấn đề khi tối ưu ở M1:**
  - Nếu ở M1 chỉ tải Hot State (`in_house`, `reserved`, `checked_out` 7 ngày), khi người dùng **kéo lịch về quá khứ** (ví dụ xem lại tháng trước hoặc 3 tháng trước), các đơn `checked_out` cũ hơn 7 ngày sẽ không có trong Hot State.
  - Ngoài ra, truy vấn Firestore thuần không thể viết đồng thời 2 điều kiện bất đẳng thức trên 2 trường khác nhau (`where('checkIn', '<=', windowEnd)` VÀ `where('checkOut', '>=', windowStart)`).
- **Mức độ ưu tiên:** **P0 (Nghiêm trọng cho M1)**
- **Phân nhóm ngân sách:** **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)**
- **Phương án xử lý (Calendar Sliding Window — giữ nguyên 100% độ chính xác giao cắt):** `[Đề xuất kiến trúc]`
  - Truy vấn Firestore theo **1 bất đẳng thức** trên trường `checkOut >= windowStart` (kèm `status in ['reserved', 'in_house', 'checked_out', 'transferred']`), sau đó lọc phần đầu `checkIn <= windowEnd` trên client. Do rất ít đơn kéo dài quá 60 ngày, tập kết quả từ `checkOut >= windowStart` rất nhỏ (thường chỉ bằng số đơn hoạt động trong cửa sổ + số ít đơn dài hạn) và **bảo đảm 100% không bao giờ sót đơn nhận phòng từ tháng trước nhưng trả trong tháng này**.
  - Kết hợp RAM Cache theo từng khung tháng `YYYY-MM` để khi chuyển qua lại giữa các tháng đã xem không phát sinh Reads mới.
- **Rủi ro:** Nếu có đơn dữ liệu lỗi với `checkOut` quá xa trong tương lai (ví dụ năm 2099), đơn đó luôn lọt vào điều kiện `checkOut >= windowStart` (vẫn đúng về mặt hiển thị nếu đang ở tương lai, chỉ cần lọc `checkIn <= windowEnd` trên client).
- **Cách kiểm thử:** Tạo đơn dài hạn nhận ngày `20/10`, trả ngày `15/12`; kéo Calendar về tháng `11` và tháng `12`, xác nhận thanh đơn hiển thị liên tục cả hai tháng.

---

## 2. Kiểm Toán Chỉ Mục Khóa Phòng (`room_occupancy`) & `runTransaction()`

- **Hiện trạng (`src/lib/occupancyService.ts:19-253`):** `[Đã xác minh bằng mã nguồn]`
  - ID tài liệu: `room_occupancy/{roomId}_{YYYY-MM-DD}` (`getOccupancyDocId`).
  - Kích thước đo thực tế trên `86` doc pre-GoLive: Avg **`294 B`**, Max **`416 B`** (`[Đã đo bằng dữ liệu thực tế]`). Trên Production Go-Live có **`432` docs** với **`0` xung đột trên `15/15` phòng** (`01_GOLIVE_HANDOVER_REPORT.md:33`).
  - Toàn bộ thao tác tạo đơn (`createBooking`), tạo đoàn (`createGroupBooking`), check-out (`checkOutBooking`), hủy (`cancelBooking`), chuyển phòng (`transferBookingRoom`), sửa ngày/giờ (`updateBookingStaySchedule`), đổi phòng (`updateBookingRoomAndCounts`), hoàn tác (`undoBookingAction`), bảo trì (`createRoomMaintenance`, `updateRoomMaintenanceSchedule`) đều đi qua **`prepareOccupancyPlanInTransaction` → `applyOccupancyPlanInTransaction` bên trong `runTransaction(db, ...)`**.
  - Quy tắc đệm dọn phòng **5 phút** (`DEFAULT_CLEANING_BUFFER_MINUTES = 5`) cho đơn nghỉ giờ và giao cắt nửa mở `[startAt, endAt + buffer)` được bảo toàn chặt chẽ.
  - `firestore.rules:195-210` kiểm tra schema chặt chẽ bằng `validOccupancyDoc()`.
- **Kết luận kiểm toán `room_occupancy`:**
  - Thiết kế `room_occupancy` hiện tại **đã đạt chuẩn tối ưu cho Firebase Spark**: mỗi giao dịch đặt phòng 3 đêm chỉ đọc/ghi đúng `3–4` tài liệu ngày-phòng (`O(N_nights)`), không phụ thuộc tổng số `bookings` lịch sử (dù có 50.000 đơn cũ).
  - **Không thay đổi** logic `occupancyService.ts` trong M1–M4, chỉ bổ sung dọn dẹp/giữ sạch các `intervals` đã `checked_out` (đã có `checkOutBooking` release sẵn).
  - **Lưu ý nhỏ (`P3`):** Trong `auditAndRebuildOccupancy` (`occupancyService.ts:310`), lệnh `getDocs(collection(db, 'room_occupancy'))` tải toàn bộ collection. Hiện chỉ dùng cho công cụ bảo trì thủ công của Admin, chấp nhận được nhưng về dài hạn nên lọc theo `where('date', '>=', today)` khi đối soát các ngày tương lai.
