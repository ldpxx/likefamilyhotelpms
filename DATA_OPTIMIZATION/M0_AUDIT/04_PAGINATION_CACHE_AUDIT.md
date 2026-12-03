# 04 — KIỂM TOÁN PHÂN TRANG & BỘ NHỚ ĐỆM (PAGINATION & CACHE AUDIT)

- **Phạm vi:** `src/components/PaginationBar.tsx`, các màn hình danh sách dài, `src/lib/firebase.ts`, `vite.config.ts`
- **Trạng thái:** `[Đã xác minh bằng mã nguồn]`

---

## 1. Kiểm Toán Phân Trang Trên Từng Màn Hình

Toàn bộ hệ thống hiện dùng chung `usePagination` và `PaginationBar` (`src/components/PaginationBar.tsx:23-185`).

| Màn hình / Tab | Vị trí mã nguồn | Kích thước trang mặc định | Cơ chế hiện tại | Đánh giá khi đạt 10.000+ bản ghi |
|---|---|---|---|---|
| **Đơn đặt phòng** (`BookingsAndGroupsView`) | `:567` | `20` (tùy chọn `10/20/50/100`) | **Client-side** (`items.slice`) trên mảng `bookings` đã tải đủ | **Nghẽn cổ chai P0** — phải tải 100% đơn về RAM rồi mới lọc & cắt trang |
| **Khách đoàn** (`BookingsAndGroupsView`) | `:572` | `10` (mặc định tab đoàn) | **Client-side** trên `groups` + join `bookings` trong RAM | **Nghẽn cổ chai P1** — `enrichedGroups` quét toàn bộ `bookings` |
| **Khai báo ASM** (`BookingsAndGroupsView`) | `:577` | `20` | **Client-side** lọc `bookings` (`in_house`/`reserved`) | **An toàn nếu chỉ tải Hot State** vì chỉ cần đơn đang ở & sắp đến |
| **Hồ sơ Khách hàng** (`BookingsAndGroupsView`) | `:578` | `20` | **Client-side** trên toàn bộ `guests` | **Nghẽn cổ chai P1** — sẽ chạm 5.000–15.000 hồ sơ trong 3–5 năm |
| **Chi tiết Doanh thu Dịch vụ** (`FinanceReportsView`) | `:111` | `20` | **Client-side** tính từ `bookings` theo khoảng ngày | **Nghẽn cổ chai P1** — phụ thuộc toàn bộ `bookings` trong khoảng ngày báo cáo |
| **Sổ Quỹ Thu – Chi** (`FinanceReportsView`) | `:162` | `20` | **Client-side** lọc `transactions` theo khoảng ngày | **Nghẽn cổ chai P0** — phải chuyển sang truy vấn theo khoảng ngày `date` + cursor |
| **Đối soát OTA** (`OtaReconciliationView`) | `:239-241` | `20` | **Client-side** trên `bookings`, `otaAdjustments`, `otaBatches` | Cần lọc `unsettledBookings` bằng query `where('otaSettlementStatus', 'in', [...])` |
| **Nhật ký hệ thống** (`StaffAndAuditView`) | `:311` | `20` | **Hybrid:** Server `limit(250)` + Client `usePagination` | Đã giới hạn 250 bản ghi mới nhất, nhưng chưa có nút **"Tải thêm cũ hơn"** (`startAfter`) |

---

## 2. Kiểm Toán Kiến Trúc Cache

### 2.1. Phân biệt rõ 3 lớp Cache hiện tại `[Đã xác minh bằng mã nguồn]`

1. **PWA Service Worker Cache (Giao diện tĩnh):**
   - Cấu hình tại `vite.config.ts:10-35` (`VitePWA` + Workbox `autoUpdate`, giới hạn `5 MiB/file`, `cleanupOutdatedCaches: true`).
   - **Vai trò:** Chỉ cache mã HTML/CSS/JS bundle và icon để mở app nhanh; **không** cache dữ liệu nghiệp vụ Firestore.
2. **Firestore Persistent Cache (IndexedDB):**
   - Cấu hình tại `src/lib/firebase.ts:67-84`:
     ```ts
     initializeFirestore(app, {
       localCache: persistentLocalCache({
         tabManager: persistentMultipleTabManager(),
       }),
     });
     ```
     với fallback `persistentSingleTabManager({ forceOwnership: true })`.
   - **Điểm cần chú ý (`H4`):** Không truyền `cacheSizeBytes`, nên mặc định Firebase SDK v11 sử dụng **`CACHE_SIZE_UNLIMITED` hoặc ngưỡng mặc định ~40 MB** tùy cấu hình nội bộ của `persistentLocalCache` (trong SDK v11 `persistentLocalCache({})` mặc định là `40 MB = 41943040 bytes`). Cần xác minh hành vi trên WebView Android khi bộ nhớ thiết bị thấp.
3. **RAM Cache (React State + `useMemo`):**
   - `PmsContext.tsx` giữ toàn bộ 15 collections trong React state và tính toán lại qua `enrichedBookings` (`:840`), `filteredBookings`, `filteredGuests`, `pnlMetrics`.
   - **Nhược điểm:** Hiện tại **chưa có RAM Cache phân vùng theo tháng** cho Lịch Calendar (Calendar Sliding Window), mà đang giữ toàn bộ mọi năm trong RAM.

### 2.2. Kiểm tra Quy tắc An Toàn Phòng Trống (Không dùng Cache cũ) `[Đã xác minh bằng mã nguồn]`
- Khi tạo/sửa/chuyển phòng hoặc gia hạn đặt phòng (`createBooking`, `createGroupBooking`, `transferBookingRoom`, `updateBookingStaySchedule`), hệ thống luôn gọi `runTransaction()` đọc trực tiếp tài liệu `room_occupancy/{roomId}_{YYYY-MM-DD}` từ máy chủ Firestore (`occupancyService.ts:177`), **không** tin tưởng dữ liệu cache ở client để ghi đè phòng trống.

---

## 3. Đề Xuất Cải Tiến (M1–M2)

- **Phân nhóm ngân sách:** **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)**
- **Phương án xử lý:**
  1. Chuyển các tab lịch sử (`Đơn đặt phòng`, `Khách hàng`, `Sổ thu chi`, `Lô OTA`, `Audit Log`) sang **Server-side Cursor Pagination** (`orderBy`, `limit(25)`, `startAfter(lastVisibleDoc)`).
  2. Xây dựng RAM Cache theo tháng (`Map<YYYY-MM, Booking[]>`) cho Lịch Calendar kèm invalidation khi có thao tác ghi cục bộ hoặc listener Hot State báo thay đổi.
- **Rủi ro:** Truy vấn cursor trên Firestore không hỗ trợ nhảy trực tiếp đến trang số 10 (`page = 10`) mà chỉ hỗ trợ `Trang trước / Trang sau / Tải thêm`; cần điều chỉnh UI `PaginationBar` cho chế độ Server Cursor.
- **Cách kiểm thử:** Test phân trang cursor với bộ dữ liệu >100 bản ghi trên Emulator, kiểm tra không trùng lặp bản ghi giữa các trang.
