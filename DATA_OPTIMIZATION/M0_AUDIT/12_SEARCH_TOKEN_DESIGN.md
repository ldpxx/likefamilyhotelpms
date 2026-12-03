# 12 — THIẾT KẾ TÌM KIẾM & `searchTokens` (H2: SEARCH SCALABILITY & SEARCH TOKENS)

- **Phạm vi:** `src/components/BookingsAndGroupsView.tsx:219-244, 372-396`
- **Trạng thái:** `[Đã xác minh bằng mã nguồn]` & `[Đề xuất kiến trúc]`

---

## 1. Hiện Trạng Cơ Chế Tìm Kiếm (`BookingsAndGroupsView.tsx`)

- **Đơn đặt phòng (`:219-244`):** Khi nhập ô tìm kiếm `searchText`, client chuẩn hóa không dấu (`normalizeVietnamese`) và quét tuyến tính trên toàn bộ mảng `bookings` qua 10+ trường (`bookingCode`, `roomNumber`, `primaryGuestName`, `primaryGuestPhone`, `primaryGuestIdNumber`, `otaBookingRef`, `groupName`, và toàn bộ `occupants[]`) bằng `.includes()`.
- **Khách hàng (`:372-396`):** Quét tuyến tính trên toàn bộ mảng `guests` (`normalizedName`, `normalizedPhone`, `idNumber`, quốc tịch, nhóm khách).
- **Vấn đề khi đạt 10.000–50.000 bản ghi:**
  - Khi chuyển sang Server-side Pagination ở M2 (chỉ tải `20–30` bản ghi/trang), client **không có sẵn** toàn bộ `bookings`/`guests` trong RAM để dùng `.includes()`.
  - Đồng thời Firestore **không hỗ trợ** `LIKE %abc%` hay tìm kiếm substring.

---

## 2. Giới Hạn Của Firestore `array-contains` & Quy Tắc Sinh `searchTokens`

- **Giới hạn bắt buộc phải lưu ý:** `[Đã xác minh bằng mã nguồn]` / `[Đề xuất kiến trúc]`
  - Truy vấn `where('searchTokens', 'array-contains', token)` của Firestore **chỉ khớp chính xác toàn bộ phần tử trong mảng** (exact element match), **không** hỗ trợ full-text, **không** fuzzy (sai chính tả), **không** khớp chuỗi con ở giữa từ (`"uyen"` không khớp `"nguyen"`).
  - **Tuyệt đối không** sinh token cho mọi tổ hợp n-gram/substring (ví dụ tách `"nguyen"` thành `["n","ng","ngu",...,"uy","uye",...]`) vì sẽ làm phình document, chạm giới hạn số phần tử index/doc của Firestore (tối đa `40,000` index entries/doc) và tăng chi phí write.
- **Cấu trúc `searchTokens` chuẩn đề xuất (gọn nhẹ ~8–15 token/doc, ~150–250 B):**
  - Mã đơn đặt phòng viết thường (VD: `"lik00842"`, `"842"`).
  - Các từ trong tên khách không dấu (VD: `"truong thuy vy"` → `["truong", "thuy", "vy", "truong thuy vy"]`).
  - Số điện thoại chuẩn hóa (`"0908889999"` + 4 số cuối `"9999"` nếu cần).
  - Số phòng (`"202"`, `"p202"`).
  - *Lưu ý bảo mật:* Số CCCD/Hộ chiếu chỉ thêm vào `searchTokens` nếu thực sự cần tra cứu và luôn đi kèm phân quyền `isActiveStaff()` trên `firestore.rules`.

---

## 3. So Sánh 3 Phương Án Tìm Kiếm

| Tiêu chí | Phương án A: Hiện tại (Client `.includes()`) | Phương án B: Firestore `searchTokens` (`array-contains`) | Phương án C: Search Engine ngoài (Typesense / Algolia / Meilisearch) |
|---|---|---|---|
| **Chi phí hạ tầng** | `0đ` (Spark) | **`0đ` (Firebase Spark)** | Có phí server / SaaS + cần Blaze Cloud Functions để đồng bộ |
| **Tải băng thông ở 30.000 đơn** | Rất tệ (tải cả 30.000 doc) | **Tốt** (`limit(25)` chỉ tải đúng trang khớp) | Rất tốt |
| **Tìm kiếm mờ / Substring** | Có (trên RAM) | **Không** (chỉ khớp đúng token/từ/mã đơn/SĐT) | Xuất sắc (fuzzy + typo tolerance) |
| **Độ phức tạp bảo trì** | Thấp | Trung bình-Thấp (1 hàm helper chuẩn hóa khi ghi) | Cao (cần sync pipeline & server riêng) |
| **Phân nhóm ngân sách** | Hiện tại (cần thay ở M2) | **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)** | **Nhóm 3 — Chỉ triển khai khi nâng cấp hạ tầng** |

- **Khuyến nghị M2:** Chọn **Phương án B (`searchTokens` + `array-contains`)** cho dữ liệu lịch sử 10.000–50.000 bản ghi, kết hợp tìm kiếm tức thì trên tập Hot State hiện tại trong RAM; hiển thị gợi ý ngắn cho lễ tân (*"Tìm theo mã đơn, SĐT hoặc họ/tên không dấu"*).
