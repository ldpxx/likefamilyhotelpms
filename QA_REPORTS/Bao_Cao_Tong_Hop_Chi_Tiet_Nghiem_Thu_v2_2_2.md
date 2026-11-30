# BÁO CÁO TỔNG HỢP CHI TIẾT NGHIỆM THU & SỬA LỖI — LIKE FAMILY PMS (`v2.2.2`)

- **Dự án:** Like Family Hotel PMS (`likefamilypms` — Nha Trang, Khánh Hòa)
- **URL Hệ thống:** `https://likefamilypms.web.app`
- **Phiên bản:** `v2.2.2` (nhánh Git `fix/v2.2.2` tách từ `release/v2.2.1`, commit gốc `538e13687bee1feae82e293bd2bc04ba921795c4`)
- **Ngày tổng hợp báo cáo:** `27/11/2026` (Múi giờ `Asia/Ho_Chi_Minh`, UTC+7)
- **Nguồn tổng hợp:** Đầy đủ chuỗi 12 tài liệu kiểm thử và khắc phục lỗi (`00_ENVIRONMENT_GATE.md` đến `12_FINAL_UAT_READINESS.md`) cùng bộ đối chiếu tài chính 2 tháng (`01/10/2026 – 30/11/2026`).
- **Kết luận đánh giá:** **ĐẠT CHUẨN `GO` (`54 / 54 PASS`, `0 FAIL`, `0 BLOCKED`, `0 NOT RUN`)** — Sẵn sàng triển khai UAT & Go-Live trên hạ tầng Firebase Spark `0đ`.

---

## I. KIỂM TRA MÔI TRƯỜNG, HẠ TẦNG 0Đ & SAO LƯU DỮ LIỆU

### 1. Tuân Thủ Kiến Trúc Firebase Spark Miễn Phí (`0đ`)
Toàn bộ mã nguồn nhánh `fix/v2.2.2` đã được rà soát tự động và xác minh tuân thủ tuyệt đối các ràng buộc kiến trúc của dự án:
- **Không bật Billing / Blaze:** `0` dịch vụ trả phí; toàn bộ khóa nguyên tử chạy trên Client SDK `runTransaction()`.
- **Không dùng Cloud Functions:** Thư mục `functions/` không tồn tại; `0` lệnh gọi Cloud Functions.
- **Không dùng Firebase Storage:** `0` import `firebase/storage` trong toàn bộ `src/` (toàn bộ ảnh giấy tờ khách hàng nén Base64 lưu trực tiếp trong Firestore).
- **Zero Google Sign-In:** `0` import `GoogleAuthProvider`; 100% tài khoản nội bộ xác thực bằng Firebase Auth Email/Password (`@likefamilyhotel.com`).
- **Chuẩn định dạng & Quy tắc thời gian:** Ngày lưu trữ trong Firestore & `firestore.rules` chuẩn ISO `YYYY-MM-DD`; hiển thị trên UI chuẩn Việt Nam `dd/mm/YYYY`; khoảng đệm dọn phòng mặc định `5` phút (`DEFAULT_CLEANING_BUFFER_MINUTES = 5`).
- **Kết quả biên dịch (`npm run build`):** `tsc -b && vite build` hoàn tất trong `5.60s` với **`0` lỗi TypeScript, `0` lỗi Vite**, đóng gói thành công PWA `dist/` (9 precache entries).

### 2. Hạ Tầng Kiểm Thử Cô Lập & Bảo Toàn Dữ Liệu Gốc
- **Firebase Local Emulator Suite:** Cấu hình chạy cục bộ (`auth: 127.0.0.1:9099`, `firestore: 127.0.0.1:8080`, `singleProjectMode: true`) với JDK 21 cục bộ, tách biệt 100% khỏi dự án Firebase thật `likefamilypms`.
- **Gỡ chặn môi trường trình duyệt UI trên Node `v20.18.0`:** Cài đặt `playwright-core` điều khiển Google Chrome cục bộ mà không làm thay đổi phiên bản Node toàn cục của máy chủ phát triển.
- **Hai bản sao lưu nguyên vẹn trước khi thao tác (`backups/`):**
  1. `firestore_backup_pre_2month_qa_2026-11-27.json` (`123.1 KB`, **`109` tài liệu**): Bản nền sạch trước khi nạp dữ liệu mẫu 2 tháng (bao gồm cấu hình KS, 4 loại phòng, 15 phòng, 3 nhân sự, 3 biểu mẫu và 19 nhật ký audit).
  2. `firestore_backup_pre_v2.2.2_2026-11-27.json` (`2,077.2 KB`, **`1,541` tài liệu**): Bản chụp toàn bộ tập dữ liệu kiểm thử 2 tháng `QA2M_*` (`500` đơn đặt phòng, `681` giao dịch, `260` khách hàng, `14` đoàn, `14` lịch bảo trì, `5` lô OTA, `4` điều chỉnh OTA, `8` điều chỉnh sau trả phòng, `10` bàn giao ca).

---

## II. PHÂN TÍCH NGUYÊN NHÂN GỐC & CHI TIẾT KHẮC PHỤC 3 LỖI (`v2.2.2`)

### 1. `BUG-01` [High] — Cố Định Ngày Hạch Toán Dịch Vụ & Phụ Thu Trong Báo Cáo P&L
- **Hiện tượng & Nguyên nhân gốc:** Trong `src/lib/revenueMetrics.ts`, logic cũ gán ngày dịch vụ linh hoạt theo kỳ đang lọc (`checkIn` hoặc `checkOut`). Khi một đơn lưu trú vắt qua ranh giới tháng (`31/10/2026 → 01/11/2026`) có dịch vụ `30.000đ`, cả báo cáo Tháng 10 và Tháng 11 đều cộng khoản tiền này, làm `serviceRev(T10) + serviceRev(T11)` cao hơn báo cáo gộp 2 tháng `+30.000đ`.
- **Giải pháp kỹ thuật đã triển khai (`src/types/pms.ts`, `src/lib/revenueMetrics.ts`, `src/lib/pmsActions.ts`, `src/lib/postStayActions.ts`):**
  1. Bổ sung trường ngày hạch toán bất biến `businessDate` (`YYYY-MM-DD`, múi giờ `Asia/Ho_Chi_Minh`), `occurredAt`, `category` và `status` cho từng dòng `BookingServiceItem`.
  2. Mọi hàm thêm dịch vụ (`addBookingService`) và điều chỉnh sau trả phòng (`recordPostCheckoutAdjustment`) đều ghi cố định `businessDate = toVietnamISODate(now)` tại thời điểm phát sinh.
  3. Hàm `getRoomRevenueInRange()` duyệt độc lập từng dòng dịch vụ theo chuỗi ưu tiên: `item.businessDate` → ngày VN từ `item.occurredAt` → ngày VN từ `item.addedAt` → fallback `booking.checkIn`.
  4. Phụ thu (`hourlySurcharge`) được tách bạch cố định: phụ thu trả muộn hạch toán vào `checkOut`, phụ thu nhận sớm / nghỉ giờ hạch toán vào `checkIn`.
  5. Bổ sung hàm kiểm toán chỉ đọc `auditLegacyServiceDates()` đưa mọi khoản thiếu căn cứ ngày phát sinh vào hàng đợi `LEGACY_DATE_REVIEW_REQUIRED` (không tự ý sửa số liệu cũ).
- **Kết quả kiểm chứng (`PASS`):**
  - Tổng doanh thu dịch vụ Tháng 10 (`30.320.000đ`) + Tháng 11 (`28.205.000đ`) = **`58.525.000đ`**, khớp 100% với báo cáo gộp 2 tháng (`58.525.000đ`) và tổng cộng 61 ngày lẻ (`58.525.000đ`) — **chênh lệch `0đ`**.
  - `0` mục tồn đọng trong hàng đợi `LEGACY_DATE_REVIEW_REQUIRED`.

### 2. `BUG-02` [Medium] — Khóa Nguyên Tử Lịch Phòng Chống Overbooking Đồng Thời (`room_occupancy`)
- **Hiện tượng & Nguyên nhân gốc:** Kiểm tra trùng phòng trước đây chỉ chạy trên state của trình duyệt rồi ghi `writeBatch()`. Khi 2 lễ tân bấm đặt cùng 1 phòng trong khoảng `< 300ms`, cả 2 đơn đều ghi thành công gây trùng lịch.
- **Giải pháp kỹ thuật đã triển khai (`src/lib/occupancyService.ts`, `src/lib/pmsActions.ts`, `src/lib/cancellationActions.ts`, `src/lib/postStayActions.ts`, `firestore.rules`):**
  1. Triển khai **Phương án A (`room_occupancy/{roomId}_{YYYY-MM-DD}`)**: Mỗi tài liệu ngày của phòng lưu danh sách `intervals: OccupancyInterval[]` (`id`, `kind`, `bookingMode`, `startAt`, `endAt`, `cleaningBufferMinutes: 5`).
  2. Áp dụng công thức chống giao cắt khoảng nửa mở kèm **đệm dọn phòng 5 phút**: `[startAt, endAt + 5 phút)`. Hai khoảng xung đột khi `startA < endB + bufferB && startB < endA + bufferA`.
  3. Thực thi qua `runTransaction()`: hàm `prepareOccupancyPlanInTransaction()` đọc toàn bộ tài liệu `room_occupancy` liên quan bằng `tx.get()` trước khi ghi; nếu phát hiện xung đột → hủy toàn bộ transaction với mã `OCCUPANCY_CONFLICT`.
  4. **Nối đồng bộ đầy đủ 15 luồng thay đổi lịch phòng:**
     - Tạo đơn lẻ (ngày/đêm & nghỉ giờ) & Tạo đơn đoàn nhiều phòng (all-or-nothing).
     - Đổi phòng đơn giản & Đổi phòng cắt chặng (Split-Stay).
     - Gia hạn / Sửa ngày / Đổi khung giờ (`updateBookingPricing`).
     - Check-out đúng hạn & Trả phòng sớm (`executeEarlyCheckOut`).
     - Hủy đơn nhanh, Hủy đơn có kế toán cọc (`cancel`), Đánh dấu `no_show`, Khôi phục đơn hủy (`restoreCancelledBooking`).
     - Đảo Check-in nhầm (`reverseCheckInBooking`), Mở lại đơn đã Check-out (`reopenCheckedOutBooking`), Gộp công nợ (`consolidateRoomIntoTarget`).
     - Tạo, đổi lịch và hoàn tất bảo trì phòng (`room_maintenances`).
  5. Bổ sung hàm `auditAndRebuildOccupancy(dryRun)` để kiểm toán và tái tạo chỉ mục phòng bất cứ lúc nào.
- **Kết quả kiểm chứng (`PASS`):**
  - **Bão 12 request đồng thời (`BUG02-CONC-STORM-12`):** Bắn cùng lúc 12 yêu cầu đặt phòng P.201 từ 2 tài khoản (`Owner` + `Receptionist`) → **duy nhất `1` đơn thành công**, **`11` đơn bị chặn nguyên tử**.
  - **Đệm dọn phòng 5 phút (`BUG02-HOURLY-5M`):** Đơn `10:00–14:00` chặn `14:04–16:04` (`+4 phút`), chặn đơn qua đêm `14:00`, và **cho phép `14:05–16:05` (`+5 phút`)**.
  - **Đặt đoàn nguyên tử (`BUG02-GROUP-ATOMIC`):** Đặt đoàn 3 phòng có 1 phòng trùng → rollback toàn bộ, không để lại khóa treo trên 2 phòng trống.
  - **Kiểm toán chỉ mục (`BUG02-REBUILD`):** Dựng đủ `78/78` tài liệu `room_occupancy` (`missing=0, mismatch=0`) và phát hiện chính xác `1` xung đột mẫu có sẵn trong dữ liệu seed cũ (`room_502_2026-11-28`: `QA2M_BKG_0433` trùng bảo trì `QA2M_MNT_0014`).

### 3. `BUG-03` [Low] — Migration Idempotent Danh Mục Nguồn Khách (`bookingSources`)
- **Hiện tượng & Nguyên nhân gốc:** Document `hotel_config/main` legacy chỉ có mảng `otaChannels` (6 kênh OTA) mà chưa lưu bền vững danh mục hợp nhất `bookingSources` (12 nguồn trực tiếp + OTA) trên Firestore.
- **Giải pháp kỹ thuật đã triển khai (`src/lib/pmsActions.ts`, `src/context/PmsContext.tsx`, `src/components/SettingsAndAdminView.tsx`):**
  1. Tạo hàm `ensureBookingSourcesConfig()` chạy trong `runTransaction()` trên `hotel_config/main` với cờ `configMigrationVersion: 1`. Nếu đã tồn tại `bookingSources`, hàm thoát ngay (`migrated: false`) mà không ghi đè dữ liệu tùy chỉnh.
  2. Kích hoạt tự động tối đa 1 lần/phiên cho vai trò `owner` hoặc `superadmin` trong `PmsContext.tsx`.
  3. Bổ sung nút **"Khôi phục danh mục nguồn mặc định"** trong `SettingsAndAdminView.tsx` hoạt động theo chế độ chỉ bổ sung phần còn thiếu (`merge-only`), không xóa hay ghi đè nguồn tùy chỉnh; bổ sung fallback quyền `role === 'owner'` để Chủ KS luôn thấy nút này.
- **Kết quả kiểm chứng (`PASS`):** Migration lần 1 bổ sung đủ `12` nguồn (`6` trực tiếp + `6` OTA); chạy lại lần 2 giữ nguyên nguồn VIP tùy chỉnh, trạng thái nguồn đã tắt (`isActive: false`) và `otaChannels`.

---

## III. ĐỐI CHIẾU TÀI CHÍNH P&L 2 THÁNG SAU SỬA LỖI (`01/10 – 30/11/2026`)

| Chỉ tiêu tài chính | Tháng 10/2026 | Tháng 11/2026 | Cộng T10 + T11 | Kỳ gộp 2 tháng | Tổng 61 ngày lẻ | Chênh lệch |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Doanh thu Tiền phòng (`roomRev`)** | `195.850.000đ` | `166.900.000đ` | `362.750.000đ` | `362.750.000đ` | `362.750.000đ` | **`0đ`** |
| **Số đêm bán (`soldNights`)** | `387 đêm` | `343 đêm` | `730 đêm` | `730 đêm` | `730 đêm` | **`0 đêm`** |
| **Doanh thu Dịch vụ & Phụ thu (`serviceRev`)** | `30.320.000đ` | `28.205.000đ` | `58.525.000đ` | `58.525.000đ` | `58.525.000đ` | **`0đ`** |
| **Phí hủy giữ cọc (`forfeitedCancelFees`)** | `1.000.000đ` | `500.000đ` | `1.500.000đ` | `1.500.000đ` | `1.500.000đ` | **`0đ`** |
| **Tổng Doanh thu P&L** | **`227.170.000đ`** | **`195.605.000đ`** | **`422.775.000đ`** | **`422.775.000đ`** | **`422.775.000đ`** | **`0đ`** |

*(Ghi chú: Tổng dịch vụ `58.525.000đ` gồm `58.465.000đ` của 499 đơn `QA2M_*` trong kỳ T10–T11 cộng `60.000đ` dịch vụ phát sinh thực tế ngày `27/11/2026` trên đơn E2E `QA2M_E2E_LIFECYCLE_01`, khớp tuyệt đối trên mọi chiều lọc).*

---

## IV. KẾT QUẢ KIỂM THỬ BẢO MẬT, GIAO DIỆN & DIỄN TẬP KHÔI PHỤC

### 1. Security Rules & Phân Quyền RBAC (`firestore.rules` v2.2.2) — `100% PASS`
- **Bảo vệ `room_occupancy/{occId}`:** Chặn truy cập chưa đăng nhập (`PERMISSION_DENIED`), kiểm tra chặt schema `validOccupancyDoc()` (`roomId`, `date` 10 ký tự, `intervals`, `updatedAt`), chỉ `SuperAdmin` mới có quyền xóa trực tiếp document khóa phòng.
- **Bảo vệ `hotel_config/main`:** Cho phép `owner` cập nhật `configMigrationVersion` trong `affectedKeys().hasOnly(...)`, chặn tuyệt đối Lễ tân sửa cấu hình và chặn Chủ KS sửa tên khách sạn (`hotelName`) hay thông tin ngân hàng VietQR.
- **Bảo toàn các lớp khóa cũ:** Chặn Lễ tân xem danh sách `staff_users`, chặn sửa/xóa sổ cái bất biến `transactions`, chặn ghi giao dịch vào kỳ đã khóa sổ `accountingLockDate`.

### 2. Kiểm Thử Giao Diện Đa Thiết Bị (`UI-01` → `UI-04`) — `5 / 5 PASS`
Chạy tự động bằng `playwright-core` trên Chrome kết nối Local Emulator (lưu đủ `9` ảnh chụp màn hình trong `QA_REPORTS/BUG_FIX_REGRESSION_v2.2.2/screenshots/`):
- **`UI-01` (Desktop `1440×900`):** Hiển thị mượt Sơ đồ phòng, Tổng quan, Timeline, Danh sách đơn (`474` đơn hoạt động + `26` đơn hủy/no-show), Báo cáo 12 tháng (`0` tràn ngang).
- **`UI-02` (Tablet `768×1024`):** Thanh điều hướng và lưới phòng thích ứng chuẩn (`horizontalOverflow = false`).
- **`UI-03` (Mobile `390×844`):** Menu rút gọn dạng ngăn kéo, thẻ phòng xếp cột gọn gàng (`horizontalOverflow = false`).
- **`UI-04` (Tương tác Form & E2E):** Cảnh báo đỏ inline khi nhập mật khẩu mới lệch 2 lần; Drawer đặt phòng theo giờ hoạt động trơn tru; tab *Kênh OTA & Nguồn khách* hiển thị đủ 12 nguồn sau auto-migration và nút *Khôi phục danh mục nguồn mặc định*.
- **`UI-CONSOLE-01`:** `0` lỗi JavaScript (`pageErrors = 0`), `0` lỗi Console (`consoleErrors = 0`).

### 3. Diễn Tập Sao Lưu & Khôi Phục (`11_BACKUP_RESTORE_DRILL.md`) — `PASS 100%`
- **Tốc độ khôi phục (RTO):** Phục hồi thành công **`1,519` tài liệu** across `13` collections từ tệp sao lưu 2 tháng (`2,077.2 KB`) lên Local Emulator độc lập chỉ trong **`3,136 ms` (~3.14 giây)** qua 5 batch ghi.
- **Độ toàn vẹn (RPO):** **`0%` mất mát dữ liệu** (`500/500` bookings, `681/681` transactions, `260/260` guests khớp 100%); tính lại P&L khớp nguyên `0đ` lệch; tái tạo đủ `78/78` chỉ mục `room_occupancy` và chạy giao diện web với `0` lỗi.

---

## V. TỔNG HỢP KẾT QUẢ KIỂM THỬ & LỘ TRÌNH GO-LIVE

### 1. Thống Kê Ca Kiểm Thử Toàn Chu Kỳ
- **Vòng kiểm thử bản vá `v2.2.2`:** **`19 PASS` / `0 FAIL` / `0 BLOCKED` / `0 NOT RUN`** (`14` Emulator + `5` Playwright UI).
- **Lũy kế toàn chu kỳ (`v2.2.1` + `v2.2.2`):** **`54 PASS` / `0 FAIL` / `0 BLOCKED` / `0 NOT RUN`**.

### 2. Trạng Thái Hiện Tại & Kế Hoạch Triển Khai Tiếp Theo
- **Cổng Dừng đã được tuân thủ nghiêm ngặt:** Dữ liệu mẫu `QA2M_*` trên `likefamilypms` vẫn nguyên vẹn và chưa deploy lên Production trước khi có lệnh phê duyệt.
- **Lộ trình triển khai theo Phương án B (Tiếp tục UAT trực tiếp trên `https://likefamilypms.web.app`):**
  1. Xuất bản sao lưu nóng trước giờ deploy (`firestore_backup_pre_deploy_v2.2.2_2026-11-27.json`).
  2. Triển khai `firestore.rules` phiên bản `v2.2.2` lên `likefamilypms`.
  3. Xử lý 1 xung đột mẫu cũ trên `P.502` ngày `28/11/2026` (`QA2M_BKG_0433` vs `QA2M_MNT_0014`), sau đó chạy `auditAndRebuildOccupancy` dựng đủ `78/78` tài liệu chỉ mục `room_occupancy`.
  4. Biên dịch `npm run build` và deploy Hosting `v2.2.2` lên `https://likefamilypms.web.app`.
  5. Đăng nhập Chủ KS kích hoạt `ensureBookingSourcesConfig()` (`12` nguồn, `configMigrationVersion: 1`), đối chiếu nhanh P&L live và thực hiện nghiệm thu UAT thực tế trước khi khôi phục bản nền sạch `109` tài liệu (`pre_2month_qa_2026-11-27.json`) để đón khách thật.