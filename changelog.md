# Changelog — Like Family PMS

Tất cả các thay đổi quan trọng của dự án **Like Family PMS** đều được ghi nhận tại tệp này theo chuẩn [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) và quy ước đánh số phiên bản [Semantic Versioning](https://semver.org/).

> **QUY TẮC CẬP NHẬT BẮT BUỘC:**  
> Sau **mỗi lần** sửa lỗi, bổ sung/cải tiến tính năng, thay đổi thuật toán, cập nhật schema Firestore, quy tắc bảo mật hoặc cấu hình triển khai, **BẮT BUỘC** cập nhật đồng thời cả [`Progress.md`](./Progress.md) và thêm mục phiên bản mới vào `changelog.md` trước khi kết thúc tác vụ.

---

## [2.3.6] - 09/12/2026 (Đồng bộ 100% Icon hiển thị giữa Web App & Android APK)

### Changed
- `src/App.tsx`, `src/components/LoginScreen.tsx`: sử dụng thống nhất `/icon.svg` (biểu tượng ngôi nhà `#F7F6F3` + điểm nhấn `#E6C79C` trên nền `#1B5E4B`) cho màn hình đăng nhập, Desktop Sidebar và Mobile Drawer thay cho icon `<Building2>`.
- `android/app/src/main/res/`: gỡ bỏ 2 file vector mặc định cũ của Capacitor (`drawable/ic_launcher_background.xml`, `drawable-v24/ic_launcher_foreground.xml`), tạo lại đồng bộ toàn bộ `mipmap-mdpi..xxxhdpi` (`ic_launcher.png`, `ic_launcher_round.png`, `ic_launcher_foreground.png`), `values/ic_launcher_background.xml` (`#1B5E4B`) và các icon PWA (`public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/apple-touch-icon.png`) từ cùng một nguồn SVG.

## [2.3.5] - 09/12/2026 (Bổ sung chọn Ngày thanh toán & Chỉnh sửa phiếu thanh toán đơn đặt phòng — Đã deploy Web & APK)

### Added
- `src/components/BookingDetailModal.tsx`: thêm ô chọn **Ngày thanh toán** (`<input type="date">` 16px, mặc định hôm nay) khi ghi nhận giao dịch mới kèm kiểm tra khóa sổ ngay khi chọn; bổ sung nút **Sửa** trên từng phiếu hợp lệ trong `Lịch sử thu chi`.
- `src/components/EditPaymentTransactionModal.tsx` & `src/lib/pmsActions.ts` (`updateBookingTransaction`): cho phép sửa số tiền, ngày thanh toán, phương thức, phòng áp dụng (trong cùng đoàn) và ghi chú trực tiếp trên `transactions/{txId}` (lưu `editHistory` + `audit_logs`), tự động đồng bộ lại `depositPaid`/`guestPaid`/`paidAmount` trên `bookings` bị ảnh hưởng và chênh lệch `monthly_summaries` (cả `oldMonth` & `newMonth`); chặn chặt đơn `checked_out` chưa mở lại (trừ Chủ KS) và kỳ đã khóa sổ.

### Fixed
- `firestore.rules`: mở quyền `update` trên `transactions/{txId}` cho phiếu `payment`/`deposit`/`refund` khi cả ngày cũ và ngày mới đều thuộc kỳ mở khóa (`isNotHousekeepingOnly()`).
- `src/components/AppDialogs.tsx`: gỡ `window.history.back()` khỏi cleanup `useEffect` của `AppModal`/`ConfirmDialog` để tránh React StrictMode tự đóng modal vừa mở.
- Playwright Emulator (`qa_payment_date_edit_tx.mjs`, Desktop `1440×900` & Mobile `390×844`) đạt **`PAYMENT_DATE_AND_EDIT_TX_QA_PASSED`** (`0` lỗi console, `0px` tràn ngang).

## [2.3.4] - 09/12/2026 (Fix lỗi `Unsupported field value: undefined` & Nâng cấp AI OCR đọc ngày viết tay trên dấu mộc nhập cảnh)

### Fixed
- `src/lib/utils.ts`, `src/lib/pmsActions.ts`, `src/lib/occupancyService.ts`, `src/components/OccupantOcrPanel.tsx`:
  - Bổ sung `stripUndefinedDeep()` loại bỏ đệ quy mọi key `undefined` trong object lồng nhau & mảng (bảo toàn `Timestamp`, `FieldValue`, `Date`) và bọc toàn bộ lệnh `setDoc()`, `updateDoc()`, `writeBatch()`, `runTransaction()`.
  - Chuẩn hóa các trường tùy chọn & ảnh giấy tờ khi lưu hồ sơ khách (`saveBookingOccupants`, `upsertGuestProfile`, `saveGuestDocumentImages`) để không bao giờ phát sinh `Unsupported field value: undefined` khi chỉ tải 1–2 ảnh hoặc bỏ trống trường phụ.
- `src/lib/geminiOcr.ts`:
  - Nâng cấp `buildOcrPrompt()` tự động nhận diện hướng ảnh (`0°/90°/180°/270°`), ưu tiên trích xuất ngày viết tay dưới *"Tạm trú đến ngày / Permitted to remain until"* trong khung dấu mộc đỏ (`stayPermitExpiryDate`) và phân biệt rõ với ngày nhập cảnh in trên dấu mộc (`entryDate`).
  - Bổ sung `normalizeOcrDate()` chuẩn hóa `23.12.2026` / `23/12/2026` / `25 SEP 2026` về `YYYY-MM-DD`.

## [2.3.3] - 09/12/2026 (Sửa lỗi Quét AI OCR gặp HTTP 503 High Demand & Fallback 4 model Vision cố định — Đã deploy Web & APK)

### Fixed
- `src/lib/geminiOcr.ts`, `src/components/SettingsAndAdminView.tsx`:
  - Loại bỏ hoàn toàn alias động `*-latest` (`gemini-flash-latest`, `gemini-pro-latest`) khỏi danh sách model hợp lệ (`BLOCKED_MODEL_PATTERNS`), tự động bỏ qua nếu `localStorage` hoặc Firestore còn cache `gemini-flash-latest` / `gemini-3.1-flash-image`.
  - Khóa chuỗi 4 model Vision OCR ổn định: **`gemini-2.5-flash` → `gemini-2.5-flash-lite` → `gemini-2.0-flash` → `gemini-2.0-flash-lite`**.
  - Bổ sung cơ chế retry sau `1.2s` khi gặp **`HTTP 503` (High Demand / Unavailable)**, sau đó tự động fallback sang model kế tiếp cho toàn bộ mã `503/502/500/429/404` và lỗi mạng đơn lẻ trước khi xoay sang API key tiếp theo; giữ nguyên Zero Mock Fallback.
- Kiểm thử Playwright Emulator (`127.0.0.1`) xác nhận `HTTP 503` trên `gemini-2.5-flash` tự retry & phục hồi sang `gemini-2.5-flash-lite` thành công (`GEMINI_OCR_VISION_MODEL_QA_PASSED`, `0` lỗi console).
- Deploy Web Hosting (`https://likefamilypms.web.app`, `5.75s`, `DIST_EMU_HITS=0`) và xuất [LikeFamilyPMS_Housekeeping_v2.3.3_2026-12-09.apk](./LikeFamilyPMS_Housekeeping_v2.3.3_2026-12-09.apk) (`versionCode: 10`, `4,735,127 bytes` / `4.52 MB`).

## [2.3.2] - 09/12/2026 (Hiển thị mã phiên bản cạnh tên Like Family & Self-destructing SW cho Android APK)

### Added
- `src/App.tsx`: bổ sung hằng số `APP_VERSION = 'v2.3.2'` và badge `v2.3.2` (`data-testid="app-version-badge"`) hiển thị trực tiếp cạnh tên `Like Family` ở cả 3 vị trí: Desktop Sidebar, Mobile Drawer và Main Header.

### Fixed
- `android/app/src/main/assets/public/sw.js` & `android/app/build.gradle`: thay thế việc xóa `sw.js` (vốn khiến Service Worker Workbox cũ từ APK trước vẫn sống sót khi fetch `sw.js` bị 404) bằng **self-destructing `sw.js`** (`self.skipWaiting()`, xóa toàn bộ `caches`, `self.registration.unregister()`, reload các client đang mở) để ép Android WebView tự giải phóng cache cũ ngay khi cài đè APK.
- Deploy Web App (`https://likefamilypms.web.app`, `6.03s`, `DIST_EMU_HITS=0`) và xuất [LikeFamilyPMS_Housekeeping_v2.3.2_2026-12-09.apk](./LikeFamilyPMS_Housekeeping_v2.3.2_2026-12-09.apk) (`versionCode: 9`, `4,734,983 bytes` / `4.52 MB`, `hasVer=True`, `hasHK=True`, `has25Flash=True`, `has31Img=False`, `hasEmu=False`).

## [2.3.1] - 09/12/2026 (Loại bỏ Service Worker cache cũ trong Android APK — Đã xuất APK mới)

### Fixed
- `index.html`, `android/app/build.gradle`: tự động gỡ `serviceWorker` & xóa `CacheStorage` cũ khi chạy trên Capacitor Native và loại bỏ `sw.js`/`registerSW.js`/`workbox-*.js` khỏi `android/app/src/main/assets/public/` để cài đè APK mới không bị Android WebView giữ lại giao diện/code cũ; xuất [LikeFamilyPMS_Housekeeping_v2.3.1_2026-12-09.apk](./LikeFamilyPMS_Housekeeping_v2.3.1_2026-12-09.apk) (`versionCode: 8`, `4.51 MB`, `SW_COUNT=0`, `hasHK=True`, `has25Flash=True`, `has31Img=False`).

## [2.3.0] - 09/12/2026 (Phân hệ Buồng phòng toàn diện, Phân quyền cô lập & Sửa trực tiếp trên Calendar — Đã deploy Web & APK)

### Added
- `src/components/HousekeepingView.tsx`: trang quản lý Buồng phòng chuyên biệt với thuật toán xếp hạng 4 tầng ưu tiên (`urgent_arrival` theo `checkInTime` → `dirty_vacant` → `stayover` kèm nút `Đã dọn lưu trú hôm nay` → `clean_or_maint`), lọc 7 trạng thái, chuyển chế độ `Theo thứ tự Ưu tiên` / `Theo Tầng`, và cụm nút thao tác 1 chạm (`Bắt đầu dọn`, `Đã dọn xong`, `Báo bẩn`, `Bảo trì`, `+ Ghi chú`).
- `src/components/TimelineCalendarView.tsx`: biến cột số phòng bên trái Lịch Calendar thành nút chạm 1 chạm (`min-h-[40px]`) mở `CalendarRoomHkQuickEditor` (Desktop Popover / Mobile Bottom Sheet cô lập) cập nhật trạng thái & ghi chú buồng phòng tức thì (`1` Firestore Write).
- `src/App.tsx`, `firestore.rules`, `src/lib/pmsActions.ts`, `src/lib/utils.ts`, `src/types/pms.ts`: cô lập hoàn toàn giao diện & quyền ghi Firestore cho tài khoản `role: 'housekeeping'`; tự động báo bẩn (`hkStatus: 'dirty'`, `housekeepingStatus: 'DIRTY'`, `housekeepingNote: 'Khách vừa trả phòng'`) khi Check-out; sửa lỗi `prevState.netRoomTotal` `undefined` trong `checkOutBooking()`.

### Verified & Released
- `scripts/qa_housekeeping_suite.mjs`: Playwright Emulator (`127.0.0.1`) Desktop `1440×900` & Mobile `390×844` đạt `HOUSEKEEPING_SUITE_QA_PASSED` (`0` lỗi console, `0px` tràn ngang).
- Deploy `firestore:rules` + `hosting` lên `https://likefamilypms.web.app` (`DIST_EMU_HITS=0`) và đóng gói Android APK `v2.3.0` (`versionCode: 7`): [LikeFamilyPMS_Housekeeping_v2.3.0_2026-12-09.apk](./LikeFamilyPMS_Housekeeping_v2.3.0_2026-12-09.apk) (`4.52 MB`, `APK_EMU_HITS=0`).

## [2.2.9] - 09/12/2026 (Sửa lỗi AI OCR gọi nhầm `gemini-3.1-flash-image` HTTP 429 — Đã deploy Production)

### Fixed
- `src/lib/geminiOcr.ts` & `src/components/SettingsAndAdminView.tsx`: loại bỏ toàn bộ model sinh ảnh/chuyên biệt (`-image`, `gemini-3.1-flash-image`, `imagen`, `tts`, `audio`, `embedding`) khỏi `isModelAllowed()` và `/v1beta/models` auto-discovery; ưu tiên chuỗi Vision OCR **`gemini-2.5-flash` → `gemini-2.5-flash-lite` → `gemini-2.0-flash`**, tự chữa lành cache `localStorage`/`preferredModel` cũ, fallback model trên từng key khi gặp `404`/`429`, và hỗ trợ nhập nhiều key theo dấu phẩy/xuống dòng.

### Verified & Released
- `scripts/qa_gemini_ocr_vision_model.mjs`: Playwright Emulator (`127.0.0.1`) đạt `GEMINI_OCR_VISION_MODEL_QA_PASSED` (`0` request `*-image`, fallback `429` chuẩn, Zero Mock).
- Build sạch (`DIST_EMU_HITS=0`) và deploy Firebase Hosting lên `https://likefamilypms.web.app`.

## [2.2.8] - 06/12/2026 (Sửa lỗi Công nợ OTA & hiển thị đoàn nhiều phòng `LIK00718` — Đã deploy Production)

### Fixed
- `src/lib/utils.ts` & `src/components/OtaReconciliationView.tsx`: chuẩn hóa `otaReceivableAmount` luôn trừ phần `guestPaidAtHotel` đã thu tại quầy (`maxRemainingAfterDeskPaid`); cập nhật `OtaReconciliationView.tsx` chỉ liệt kê và cộng tổng các booking có `otaPendingDebt > 0` từ `calculateBookingPaymentSummaryWithFallback([b], transactions)`, bỏ fallback `|| b.grossRoomTotal`.
- `src/components/BookingDetailModal.tsx`: hiển thị đầy đủ các chặng phòng trong đoàn ở `Ghi thu cho phòng:` kèm ngày `DD/MM–DD/MM` khi trùng số phòng (`P.404`), gắn nhãn `(Đã thu đủ)` / `(Chờ OTA: ...)`, và phân giải đúng phòng theo `tx.bookingId` trong `Lịch sử thu chi`.

### Verified (Offline)
- `tests/fixtures/ota-group-lik00718/fixture.json` & `scripts/qa_ota_group_lik00718.mjs`: Playwright Emulator (`127.0.0.1`) Desktop `1440×900` & Mobile `390×844` đạt `OTA_GROUP_LIK00718_QA_PASSED` (`LIK00718`: `3.282.336 đ` / `1.100.000 đ` / `2.182.336 đ`, Đối soát OTA đúng `2` dòng lệch `0đ`); `scripts/test_payment_summary_offline.mjs` đạt `7/7 PASS`.

## [2.2.7] - 05/12/2026 (Quản lý Phiếu chi Xem/Sửa/Xóa & Trạng thái Chưa ghi sổ UNPOSTED — Đã deploy Production & APK)

### Added
- `src/components/FinanceSuiteView.tsx`, `src/components/ReportsSuiteView.tsx`, `src/lib/pmsActions.ts`, `src/lib/monthlySummaries.ts`, `src/context/PmsContext.tsx`, `src/types/pms.ts`, `firestore.rules`: bổ sung đầy đủ Xem / Sửa / Xóa phiếu chi (`updateExpenseTransaction`, `deleteExpenseTransaction`, `postUnpostedExpenseTransactions`) kèm đồng bộ hiệu số `delta` vào `monthly_summaries`; tự động treo trạng thái **`Chưa ghi sổ` (`UNPOSTED`)** khi tạo phiếu chi vào kỳ đang khóa (không làm sai lệch báo cáo), khóa cứng Sửa/Xóa phiếu `Đã ghi sổ` trong kỳ đã khóa, và cảnh báo khi `Khóa sổ lại` còn phiếu treo.
- `scripts/qa_expenses_crud_unposted.mjs`: Playwright Emulator QA (3 kịch bản Desktop `1440×900` & Mobile `390×844`) đạt `EXPENSES_CRUD_UNPOSTED_QA_PASSED`.
- Deploy `firestore:rules` + `hosting` lên `https://likefamilypms.web.app` (`DIST_EMU_HITS=0`) và đóng gói Android APK `v2.2.7` (`versionCode: 6`): [LikeFamilyPMS_v2.2.7_2026-12-05.apk](./LikeFamilyPMS_v2.2.7_2026-12-05.apk) (`4.51 MB`, `APK_EMU_HITS=0`).

## [2.2.6] - 05/12/2026 (CRUD Chi phí định kỳ & Mở khóa sổ tạm thời Admin Override — Đã deploy Production)

### Added
- `src/components/ReportsSuiteView.tsx`, `src/components/FinanceSuiteView.tsx`, `src/lib/monthlySummaries.ts`, `src/lib/pmsActions.ts`, `firestore.rules`: bổ sung cơ chế **Mở khóa sổ tạm thời (`tempUnlockMonthlySummary` / `relockMonthlySummary`)** cho Chủ khách sạn trên `Báo cáo → Báo cáo tháng` (`Mở khóa` kèm lý do + `audit_logs`, thanh nhắc ở `Báo cáo tháng` & `Tài chính → Chi phí`, `Khóa sổ lại` tự động đối soát đơn tháng), giữ nguyên chặn cứng đối với Lễ tân/nhân viên thường và `{ merge: true }` trong `applyMonthlySummaryDelta`.
- `scripts/qa_temp_unlock_period.mjs`: Playwright Emulator QA đạt `TEMP_UNLOCK_PERIOD_QA_PASSED`.
- Đóng gói Android APK `v2.2.6` (`versionCode: 5`): [LikeFamilyPMS_v2.2.6_2026-12-05.apk](./LikeFamilyPMS_v2.2.6_2026-12-05.apk) (`4.51 MB`, `APK_EMU_HITS=0`).
- `src/components/FinanceSuiteView.tsx` & `firestore.rules`: nâng cấp tab **`Tài chính → Chi phí định kỳ`** hỗ trợ Thêm / Sửa / Xóa danh mục chi phí cố định hàng tháng lưu tập trung trong 1 document `hotel_config/recurring_expenses` (`1` Read khi mở tab, `1` Write mỗi thao tác), hiển thị `Tổng định kỳ: .../tháng`, ngày nhắc hạn (1–31), và badge **`Đã tạo kỳ MM/YYYY`** chống tạo trùng phiếu chi.
- `scripts/qa_recurring_expenses_crud.mjs`: Playwright Emulator QA (Desktop `1440×900` & Mobile `390×844`) đạt `RECURRING_EXPENSES_CRUD_QA_PASSED`.

## [2.2.5] - 05/12/2026 (Sửa lỗi tự đóng Modal "Bộ lọc & Tuỳ chọn hiển thị" Mobile Calendar, Deploy Web & APK)

### Fixed
- `src/components/TimelineCalendarView.tsx`: tách `MobileCalendarFilterModal` ra ngoài thân hàm render với state nháp độc lập (`MobileCalendarFilterDraft`), cô lập listener `displayMenuRef` khỏi chế độ Mobile (`!isMobile`), chặn `stopPropagation` trên khung modal, backdrop chỉ đóng khi `e.target === e.currentTarget`, và ghim nút **"Áp dụng & Xem lịch"** (`sticky bottom-0`).

### Verified & Released
- `scripts/qa_mobile_calendar_filter_modal.mjs`: Playwright trên Firebase Local Emulator (`127.0.0.1`) Mobile `390×844` & Desktop `1440×900` đạt `MOBILE_CALENDAR_FILTER_MODAL_QA_PASSED` (`0` lỗi console, `0px` tràn ngang).
- Deploy Web App Production lên `https://likefamilypms.web.app` (`DIST_EMU_HITS=0`) và đóng gói [LikeFamilyPMS_v2.2.5_2026-12-05.apk](./LikeFamilyPMS_v2.2.5_2026-12-05.apk) (`versionCode: 4`, `4.51 MB`, `APK_EMU_HITS=0`).

## [2.2.4] - 05/12/2026 (Đóng gói Android APK Capacitor `LikeFamilyPMS_v2.2.4_2026-12-05.apk` & Đồng bộ Icon)

### Added
- `capacitor.config.ts`, `android/` (`com.likefamilyhotel.pms`, `versionName: "2.2.4"`, `versionCode: 3`): đóng gói toàn bộ giao diện Web `dist/` Production (`Báo cáo` 7 mục, `Tài chính` 7 mục, `calculateBookingPaymentSummaryWithFallback`, nâng cấp `GroupBookingModal` / `BookingCreateModal`) thành file cài đặt `LikeFamilyPMS_v2.2.4_2026-12-05.apk` (`4.51 MB`, `0` tham chiếu Emulator, `0` Firestore Reads/Writes khi build).
- `scripts/generate_app_icons.mjs`, `public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/apple-touch-icon.png`, `vite.config.ts`, `android/app/src/main/res/`: đồng bộ 100% icon ứng dụng Android APK và Web App/PWA từ cùng nguồn `public/icon.svg` (nền `#1B5E4B`, nhà `#F7F6F3`, chấm vàng `#E6C79C`).

## [2.2.4] - 04/12/2026 (Nâng cấp Modal Đặt Phòng Đoàn & Modal Đặt phòng mới)

### Added
- `src/components/GroupBookingModal.tsx`:
  - Kiểm tra phòng trống tức thì (0 query lặp nhờ `fetchedRangesRef`), nhãn `(Bận / Trùng lịch)` vs `· Trống` trên dropdown, cảnh báo trùng chéo nội bộ đoàn, nút **`Tìm phòng trống (N phòng)`** chọn nhanh nhiều phòng theo loại phòng, banner cảnh báo + tối đa 3 nút **`Đổi sang P.xxx`** 1 chạm và khóa nút lưu khi còn trùng.
  - Chế độ **`Tổng tiền phòng thỏa thuận cả đoàn (VND)` → `Chia đều cả đoàn`** (thuật toán 2 tầng `0đ` lệch, an toàn React 18 StrictMode) và nút chia đều từng phòng.
- `scripts/qa_group_booking_modal_emulator.mjs`: kiểm thử Playwright 3 kịch bản (trùng lịch & đổi 1 chạm, đoàn 27 đêm `16.480.000đ`, đơn lẻ 31 đêm `5.500.000đ`), Mobile `390×844` `0px` overflow, `0` lỗi console (`ALL_GROUP_BOOKING_MODAL_TESTS_PASSED`). Đã deploy Production (`https://likefamilypms.web.app`).

### Changed
- `src/components/GroupBookingModal.tsx`, `src/components/PricingEditor.tsx` & `src/components/BookingCreateModal.tsx`: gỡ `step="10000"` → `step={1}` trên toàn bộ ô nhập giá và mặc định thu gọn lưới từng đêm cho phòng `>= 7 đêm` (`Xem / chỉnh từng đêm (N) ▾`).

## [2.2.3] - 04/12/2026 (Đồng bộ 5 màn hình danh sách & Tái cấu trúc `Báo cáo` (7 mục) + `Tài chính` (7 mục))

### Added
- `src/lib/utils.ts`: bổ sung `calculateBookingPaymentSummaryWithFallback(bookings, hotTransactions)` dùng chung Hot State (`0` Firestore Reads phát sinh thêm) và chỉ fallback `paidAmount` khi không có giao dịch trong Hot State.
- `src/components/ReportsSuiteView.tsx` & `src/components/FinanceSuiteView.tsx` & `src/App.tsx`: tách menu Sidebar thành 2 phân hệ độc lập **`Báo cáo` (7 mục)** (`Tổng quan`, `Doanh thu` với 2 chế độ `Báo cáo doanh thu theo ngày` / `Chi tiết đặt phòng`, `Vận hành`, `Tài chính`, `Thanh toán`, `Báo cáo tháng`, `Dịch vụ`) và **`Tài chính` (7 mục)** (`Tổng quan`, `Thanh toán`, `Công nợ`, `Phiếu thu`, `Chi phí`, `Chi phí định kỳ`, `Hóa đơn điện tử`).
- `scripts/qa_reports_finance_sync_emulator.mjs`: kiểm thử Playwright Emulator (`ALL_REPORTS_FINANCE_SUITE_TESTS_PASSED`, `novDiff: 0` `89.505.797đ`, `LIK00848` khớp 100%, Mobile `0px` overflow, `0` lỗi console). Đã deploy Production (`https://likefamilypms.web.app`).

### Changed
- `BookingQuickPreviewSheet.tsx`, `BookingsAndGroupsView.tsx`, `TimelineCalendarView.tsx`, `RoomGridView.tsx`, `DashboardView.tsx`: đồng bộ toàn bộ qua `calculateBookingPaymentSummaryWithFallback` và bổ sung `ensureGroupsLoaded()` ở tab *Khách đoàn*.

## [2.2.3] - 04/12/2026 (Sửa lỗi Logic Thanh Toán Đoàn `LIK00848` & Thống nhất 1 Nguồn Sự Thật)

### Fixed
- `src/lib/utils.ts`: xây dựng `deduplicateTransactions` và `calculateBookingPaymentSummary(bookings, allTransactions)` khử trùng lặp theo `tx.id` và tính `paid` / `remaining` / `overpaid` thuần túy từ `transactions` thật (loại bỏ lỗi `preservedDeposit` cộng đúp `depositPaid` gây lệch 3 con số ở `LIK00848`).
- `src/components/BookingDetailModal.tsx` & `src/components/PrintableFormModal.tsx`: dùng chung `calculateBookingPaymentSummary` cho Tab Chi tiết, Tab Thanh toán, Phiếu thanh toán & mã `VietQR` (sửa `vietQrUrl` trong `BookingDetailModal` lấy đúng `scopeTotalBalance` khi ở chế độ `Cả đoàn`).
- `src/lib/pmsActions.ts`: đồng bộ ghi `paidAmount` trên `bookings` trong `recordTransaction`, `rebalanceGroupPayments` và `recordGroupTransaction`.

### Added
- `tests/fixtures/payment-group/` (`lik00848.json`, `edge_cases.json`, `README.md`), `scripts/test_payment_summary_offline.mjs` (**7/7 PASS**), `scripts/qa_v223_payment_group_emulator.mjs` (`ALL_V223_PAYMENT_QA_PASSED`, có khóa chặn Production) và `PAYMENT_QA_REPORT_v2.2.3.md`. Đã deploy Production (`https://likefamilypms.web.app`).

## [2.2.2] - 04/12/2026 (Tối ưu Reads/Writes `updateBookingStaySchedule` & Delta Occupancy)

### Changed
- `src/lib/occupancyService.ts`: bổ sung `prepareDeltaOccupancyPlan` & `applyDeltaOccupancyPlanInBatch` chỉ đọc/ghi các ngày `room_occupancy` chênh lệch/biên thay đổi (bỏ qua toàn bộ ngày nội bộ không đổi).
- `src/lib/pmsActions.ts`, `src/lib/monthlySummaries.ts` & `src/components/BookingDetailModal.tsx`:
  - Gom `bookings`, delta `room_occupancy`, `transactions` (nếu có) và `audit_logs` (`buildAuditLogEntry`) vào **1 `writeBatch` duy nhất** trong `updateBookingStaySchedule`.
  - Bổ sung `recordRoomRevenueDeltaToMonthlySummary` chỉ cập nhật tăng dần `monthly_summaries` cho các tháng mở sổ có biến động doanh thu (`0` quét collection); bỏ qua đọc lại `transactions` khi không phát sinh hoàn tiền.
  - Bổ sung `SPARK_QUOTA_FRIENDLY_MESSAGE`, `isFirebaseQuotaError` và `formatFirestoreErrorMessage` bắt lỗi `resource-exhausted` / `Quota exceeded`.
- `scripts/bench_stay_schedule_emulator.mjs`: đo thực tế gia hạn `LIK00822` (`30 → 61` đêm) trên Emulator — giảm từ **`64 Reads / 64 Writes` (`128 ops`)** xuống **`35 Reads / 36 Writes` (`71 ops`)**, `30` ngày cũ `0` reads/writes, `ALL_STAY_PERF_BENCHMARKS_PASSED`. Đã deploy Production (`https://likefamilypms.web.app`).

## [2.2.2] - 03/12/2026 (Thanh toán 1 lần Cả đoàn & Phân bổ nội bộ 0đ hoàn tiền)

### Added
- `src/types/pms.ts`, `src/lib/utils.ts` & `src/lib/pmsActions.ts`:
  - Bổ sung `internal_transfer_out` / `internal_transfer_in`, `rawGuestBalanceAtHotel` (nhận diện phòng thu dư không kẹp `0đ`), `rebalanceGroupPayments` và `recordGroupTransaction` (tự động bù trừ nội bộ trước khi ghi nhận đúng khoản thực thu mới vào phòng còn thiếu và `monthly_summaries`, **0đ hoàn tiền**).
- `src/components/BookingDetailModal.tsx`, `src/components/FinanceReportsView.tsx`, `src/components/PrintableFormModal.tsx` & `src/lib/monthlySummaries.ts`:
  - Thêm nút **`Cả đoàn (<còn_thiếu>)`** mặc định trong Tab Thanh toán đơn đoàn, hiển thị nhãn `P.xxx (Dư ...)` cho phòng thu dư, nút **`Phân bổ lại giữa các phòng`** không sinh `refund`, sửa `step={1}` trên ô nhập số tiền và loại trừ bút toán `internal_transfer_*` khỏi sổ quỹ / `monthly_summaries`.
- `scripts/qa_group_payment_rebalance_emulator.mjs`: kiểm thử Playwright kịch bản đoàn `6.000.000đ` (`P.301 = 774.192đ`, `P.304 = 5.225.808đ`, đã thu `3.774.192đ` → cân đối & thu nốt `2.225.808đ`), `refundTxsCount: 0`, `bankInDelta: 2225808`, `ALL_GROUP_PAYMENT_TESTS_PASSED`.

## [2.2.2] - 03/12/2026 (Tối ưu Mobile `< 768px` cho Modal In Biểu Mẫu `PrintableFormModal.tsx`)

### Changed
- `src/components/PrintableFormModal.tsx`:
  - Trên `< 768px`, mặc định thu gọn **Tùy chọn phiếu** thành thanh tóm tắt `46px` (`Tùy chọn phiếu · Ngôn ngữ · Phạm vi`) kèm nút **`Hiện tùy chọn ▴`** / **`Ẩn tùy chọn ▾`** và backdrop bấm ngoài (`max-h-[55vh]` khi mở); trên `>= 768px` giữ nguyên bố cục 2 cột.
  - Gộp 3 tab biểu mẫu thành 1 hàng cuộn ngang (`flex-nowrap overflow-x-auto`, `42px`) và làm gọn hàng nút hành động để khung Preview chiếm **`77.5%`** chiều cao màn hình `390×844` với `0px` tràn ngang.
- `scripts/qa_printable_group_emulator.mjs`: bổ sung kiểm thử Mobile collapsed/expanded & tỷ lệ chiều cao Preview trên Emulator (`ALL_PRINTABLE_GROUP_TESTS_PASSED`, `0` lỗi console, `0px` tràn ngang).

## [2.2.2] - 03/12/2026 (Nâng cấp In biểu mẫu `PrintableFormModal.tsx` cho Đơn khách đoàn nhiều phòng)

### Added
- `src/components/PrintableFormModal.tsx`:
  - Bổ sung cột **Tùy chọn phiếu** bên phải với mục **Phạm vi** (`Tất cả phòng` mặc định cho đơn đoàn, và `Phòng lẻ` cho phép chọn 1 hoặc nhiều phòng với *Chọn tất cả* / *Bỏ chọn*, khóa nút In/Tải ảnh khi chưa chọn phòng nào) áp dụng đồng bộ cho cả 3 biểu mẫu (**Phiếu thanh toán**, **Xác nhận đặt phòng**, **Đăng ký nhận phòng**).
  - Tự động gọi `loadTransactionsForBookings` cho toàn bộ `siblingBookings` để bảo đảm đủ lịch sử thanh toán; gộp `min(checkIn) → max(checkOut)`, tổng số khách, bảng chi tiết từng phòng + dịch vụ/phụ thu và tổng kết công nợ đoàn chính xác `0đ` lệch (`16.480.128đ` cả đoàn 4 phòng `LIK00848`, `8.330.044đ` khi chọn 2 phòng).
- `scripts/qa_printable_group_emulator.mjs`: kiểm thử Playwright Desktop `1440×900` & Mobile `390×844` trên Emulator (`ALL_PRINTABLE_GROUP_TESTS_PASSED`, `0` lỗi console, `0px` tràn ngang).

## [2.2.2] - 03/12/2026 (Sửa lỗi Mở lại từng phòng / nhiều phòng trong đơn đoàn & Đồng bộ tức thì Timeline / Chi tiết đơn)

### Fixed
- `src/components/BookingDetailModal.tsx`, `src/components/PostStayAccountingModal.tsx` & `src/lib/postStayActions.ts`:
  - Bổ sung **"Mở lại đơn đã trả phòng"** vào menu `Thao tác ▾` của từng phòng con (`status === 'checked_out'`) trong `BookingDetailModal.tsx` (mở đúng mã phòng con như `LIK00813-301`) và hiển thị badge `Đang mở lại sửa hóa đơn`.
  - Nâng cấp hộp thoại Mở lại đơn Đã trả phòng cho đơn đoàn (`reopenCheckedOutBookings`) với khu vực **"Chọn phòng cần mở lại trong đoàn"** + nút **"Chọn tất cả phòng đã trả"**, kiểm tra trùng lịch `room_occupancy` cho từng phòng khi khôi phục lưu trú và ghi đầy đủ danh sách mã phòng vào `audit_logs`.
- `src/context/PmsContext.tsx` & `src/components/BookingDetailModal.tsx`:
  - Bổ sung `patchBookingsInCalendarCache` & `refreshBookingsByIds` đồng bộ tức thì `calendarMonthCacheRef`, `calendarWindowBookings` và `historicalBookings` ngay sau các thao tác Mở lại đơn, Sửa ngày/giờ, Dịch vụ/Phụ thu, Thông tin chung, Thanh toán và Trả phòng (không cần F5/refresh đối với đơn cũ > 7 ngày như `LIK00813`).
- `scripts/qa_group_reopen_instant_sync_emulator.mjs`: kiểm thử Playwright Desktop `1440×900` & Mobile `390×844` trên Emulator (`ALL_GROUP_REOPEN_TESTS_PASSED`, `0` lỗi console, `0px` tràn ngang).

## [2.2.2] - 03/12/2026 (Production Release: Hoàn tất lộ trình tối ưu dữ liệu M0 → M4 trên `https://likefamilypms.web.app`)

### Released
- **Sao lưu nóng tiền phát hành (`backups/pre_m2_m4_release_2026-12-03/` & `G:\Backups\LikeFamilyPMS\pre_m2_m4_release_2026-12-03/`):** `3.057` documents, xác minh SHA-256 hợp lệ 100%.
- **Firestore Rules & 14 Composite Indexes:** Đã deploy lên `likefamilypms` và xác nhận `14/14` indexes đạt trạng thái **READY**.
- **Backfill & Khởi tạo Production:** Backfill `searchTokens` cho `962` `bookings` & `580` `guests`; khởi tạo `12` documents `monthly_summaries/2026-01..2026-12`; giữ nguyên 100% ảnh `guest_documents` (`2` docs).
- **Firebase Hosting & Hậu kiểm:** Đã deploy lên `https://likefamilypms.web.app` (HTTP `200` trên `/` & `/superadmin`, truy vấn `searchTokens` `lik00842` trúng đích).

## [2.2.2] - 03/12/2026 (Milestone 4: Storage Governance, Sao lưu 2 luồng & Safe Pruning — Emulator-Only)

### Added
- `src/lib/backupExport.ts` (OPT-1.6): kiến trúc sao lưu 2 luồng độc lập (`CoreDataBackup_YYYY-MM-DD.json` với `fetchCollectionChunked` 0 Base64 + `MediaArchive_<backupBatchId>_partX.json` ≤ 50 hồ sơ/tệp kèm SHA-256), cổng `verifyMediaArchiveContents` và công cụ `verifyAndRestoreBackupContents` (`dry_run` / `restore_missing`, chống ghi đè bản ghi mới hơn `skippedNewerCount`), kèm `src/lib/readsTracker.ts` và chuẩn hóa Audit Logs (`BACKUP_EXPORT`, `BACKUP_RESTORE`, `SAFE_PRUNE_MEDIA`).
- `firestore.rules` & `src/lib/pmsActions.ts` & `src/types/pms.ts`: khóa `isPruned` ở Rules cho chỉ SuperAdmin, `scanGuestDocumentsGovernance` (tương thích Hot State) và `executeSafePruneGuestDocuments`.
- `scripts/qa_m4_governance_backup_emulator.mjs` & `DATA_OPTIMIZATION/M4_RELEASE_GATE_REPORT.md`: kiểm thử toàn vẹn Core Backup (`10.962` bookings, `15.850` transactions, `5.580` guests, `302` metadata), khôi phục đủ 6/6 tệp Media Archive (`270/270` Base64 & SHA-256 khớp 100%), chống ghi đè, `0` nhân bản, Security Rules `PERMISSION_DENIED`, Audit Logs đầy đủ và thẻ giám sát Reads/Storage `NOT AVAILABLE`.

### Changed
- `src/components/SettingsAndAdminView.tsx`: nâng cấp Tab SuperAdmin Data Governance với thống kê/xem trước, xuất Media Archive theo lô, Cổng xác minh SHA-256 bắt buộc trước khi mở khóa nút **Xác nhận dọn ảnh**, và công cụ Dry-Run / Khôi phục Backup.

## [2.2.2] - 03/12/2026 (Milestone 3: `monthly_summaries`, Sổ Chống Ghi Trùng `monthly_summary_events` & Đối soát P&L — Emulator-Only)

### Added
- `src/lib/monthlySummaries.ts`, `src/types/pms.ts` & `firestore.rules`: thiết kế `monthly_summaries/{YYYY-MM}` (`759–831 bytes/doc`, không chứa mảng `idempotencyKeys`) và sổ chống ghi trùng độc lập `monthly_summary_events/{eventKey}` qua `runTransaction()`, tôn trọng khóa sổ `accountingLockDate`.
- Lớp 2 Đối soát & Tái tạo (`rebuildMonthlySummary`, `rebuildMonthsBatch`, `rebuildYearSummaries`) dùng `revenueMetrics.ts` làm Single Source of Truth.
- `scripts/rebuild_monthly_summaries.mjs` & `scripts/qa_m3_monthly_summaries_emulator.mjs` & `DATA_OPTIMIZATION/M3_RELEASE_GATE_REPORT.md`: kiểm thử tải lớn 10.962 bookings / 15.850 transactions trên Emulator (`831 bytes` max/doc, chống cộng đúp 100%, chặn ghi kỳ khóa sổ, `0` lỗi console/page, `0px` tràn ngang mobile).

### Changed
- `src/lib/pmsActions.ts`, `src/lib/postStayActions.ts`, `src/lib/cancellationActions.ts`: tích hợp Lớp 1 cập nhật tăng dần vào `monthly_summaries` cho kỳ mở sổ.
- `src/components/FinanceReportsView.tsx`: tab **Báo cáo 12 tháng** đọc `monthly_summaries` (~12 reads/năm), hiển thị badge `Đã đối soát` / `Tăng dần` và nút **Đối soát** tái tạo 12 tháng.

## [2.2.2] - 03/12/2026 (Milestone 2: Server-Side Cursor Pagination, Composite Indexes & `searchTokens` — Ready for Release Gate Review)

### Added
- `src/hooks/useFirestoreCursorPagination.ts` & `ServerCursorPaginationBar` (`src/components/PaginationBar.tsx`): hook phân trang cursor server-side (`limit(pageSize + 1)` + `startAfter`, RAM cache theo `filterHash + pageSize + page`, xử lý lỗi thiếu index).
- `src/lib/searchTokens.ts` & `scripts/backfill_search_tokens.mjs`: tạo `8–24` token tìm kiếm không dấu cho `bookings` & `guests` (không dùng n-gram) và script backfill khóa an toàn 2 lớp (`--dry-run` mặc định, chỉ ghi Emulator khi `--target=emulator --confirm=true`).
- `firestore.indexes.json`: bổ sung **12 Composite Indexes** mới (tổng **14 indexes**) cho `bookings`, `guests`, `transactions`.
- `scripts/qa_m2_pagination_search_emulator.mjs` & `DATA_OPTIMIZATION/M2_RELEASE_GATE_REPORT.md`: kiểm thử tải lớn `10.962` bookings / `15.850` transactions / `5.580` guests trên Emulator (`101` cold-start reads, `21–31` reads/trang, `0đ` sai lệch dòng tiền, `0` lỗi console/page, `0px` tràn ngang mobile).

### Changed
- Chuyển đổi 6 danh sách dài sang **Server-Side Cursor Pagination**: `bookings`, `booking_groups`, `guests` (`BookingsAndGroupsView.tsx`), Sổ Quỹ Thu – Chi (`FinanceReportsView.tsx`), Lịch sử lô đối soát OTA (`OtaReconciliationView.tsx`), Nhật ký thao tác (`StaffAndAuditView.tsx`).
- `src/context/PmsContext.tsx` & `src/components/BookingDetailModal.tsx`: bổ sung `loadTransactionsForBookings(bookingIds)` để bảo đảm đơn lịch sử mở từ tìm kiếm luôn nạp đủ 100% phiếu thu/chi.
- `src/lib/pmsActions.ts`: tự động sinh `searchTokens` khi tạo/cập nhật `guests` và `bookings`.

## [2.2.2] - 03/12/2026 (Milestone 1: Tách Hot State, Calendar Sliding Window & Kiểm toán M0)

### Added
- `DATA_OPTIMIZATION/M0_AUDIT/` (`01_CURRENT_ARCHITECTURE.md` → `15_GROWTH_PROJECTION.md`): Bộ 15 báo cáo kiểm toán toàn diện kiến trúc dữ liệu, truy vấn Firestore, kích thước document, thiết kế `searchTokens`, kiến trúc Backup/Media Archive (`isPruned`, `backupBatchId`), đánh giá Capacitor Android WebView cache và dự báo 1–3–5 năm.
- `scripts/backup_full_production.mjs` & `scripts/restore_from_snapshot.mjs`: sao lưu toàn vẹn Production `likefamilypms` (`3.057` docs) kèm `manifest.json` SHA-256 và script khôi phục khóa an toàn 2 lớp.
- `scripts/seed_load_test_emulator.mjs` & `scripts/qa_m1_stress_test_emulator.mjs`: dựng môi trường stress test `10.962` bookings, `15.850` transactions, `5.580` guests trên Local Emulator.
- `scripts/cleanup_form_templates_logo.mjs`: công cụ dọn `logoBase64` (`270.4 KB`) dư thừa trong `form_templates`.

### Changed
- **Hot State (`src/context/PmsContext.tsx`):** Chỉ lắng nghe `onSnapshot` khởi động cho dữ liệu vận hành nóng (`bookings` 7 ngày + `in_house/reserved`, `transactions` 14 ngày, `rooms`, `room_types`, `hotel_config`, `customer_groups`, `staff_users`, `room_maintenances` đang mở, `shift_handovers` 15 bản mới nhất) — giảm Firestore Reads khởi động xuống **`101` reads** trên tập `10.962` bookings.
- **On-Demand Loaders:** Tải theo nhu cầu cho `guests`, `booking_groups`, `ota_payout_batches`, `ota_adjustments`, `post_checkout_adjustments`, `audit_logs` và lịch sử `bookings`/`transactions` khi mở tab tương ứng hoặc xuất Full Backup.
- **Calendar Sliding Window + RAM Cache theo tháng (`src/components/TimelineCalendarView.tsx`):** Truy vấn cửa sổ `[startIso, endIso + 95d]` trên `checkOut` + lọc `checkIn <= endIso` trên client, bảo toàn 100% đơn dài hạn vắt tháng và giữ nguyên `room_occupancy`.

## [2.2.2] - 30/11/2026 (Nâng cấp 4 Chế độ Giá Phòng Hai Chiều & Đối chiếu Hoàn tiền thừa trong `EditBookingDatesModal.tsx`)

### Added
- `src/components/EditBookingDatesModal.tsx`: tích hợp 4 chế độ xử lý giá phòng hai chiều linh hoạt cho cả tăng ngày (gia hạn), giảm ngày (trả sớm) và dời ngày:
  1. `auto_per_night`: Tự động cộng / trừ theo đơn giá đêm.
  2. `keep_total_prorate`: Giữ nguyên Tổng tiền phòng cũ & phân bổ đều lại cho số đêm mới (dồn phần dư lẻ vào đêm cuối, lệch P&L = `0đ`).
  3. `custom_total_prorate`: Nhập Tổng tiền phòng thỏa thuận mới (`CurrencyInput`) & phân bổ đều kèm dòng xem trước đơn giá bình quân/đêm.
  4. `custom_per_night`: Chỉnh sửa chi tiết đơn giá từng đêm kèm nút *"Áp dụng 1 giá chung cho tất cả các đêm"*.
- Khung **Đối chiếu tài chính & Xử lý chênh lệch thời gian thực** (`stay-financial-reconciliation`): tự động tính `Còn thiếu cần thu thêm` hoặc cảnh báo `Khách thanh toán dư (Cần hoàn tiền thừa)` kèm tùy chọn tự động tạo phiếu chi `refund` vào `transactions` sau khi lưu.
- Hiển thị chi tiết biến động lịch & giá (`Ngày cũ → Ngày mới`, `Chế độ tính giá`, `Tiền phòng cũ → mới`, `Số tiền hoàn thừa`) trong Tab **`Lịch sử`** (`BookingDetailModal.tsx`).
- `scripts/qa_edit_dates_pricing_v222.mjs`: kiểm thử Playwright E2E trên Desktop `1440×900` & Mobile `390×844`.

### Fixed
- Đồng bộ nguyên tử `room_occupancy` khi khách trả phòng sớm (giảm ngày), giải phóng ngay lập tức các ngày đã cắt (`0` ngày dư trên Sơ đồ phòng & Lịch Calendar) và đồng bộ trạng thái History API khi đóng `AppModal` sau khi lưu.

## [2.2.2] - 30/11/2026 (Sửa lỗi Thanh toán & Công nợ OTA, Gia hạn lưu trú 1 chạm & Check-in từng phòng Đơn đoàn)

### Added
- **Tách bạch 4 chỉ số tài chính cho đơn OTA trên Tab `Thanh toán` (`BookingDetailModal.tsx`):** `Tổng hóa đơn` | `Khách đã trả tại KS` | `Công nợ OTA chờ thu` (kèm trạng thái *Chưa đối soát OTA* / *Đã về TK*, nút *Xác nhận tiền OTA về TK* và *Mở Đối soát OTA >*) | `Khách còn thiếu tại KS` (*Khách hết nợ tại quầy*).
- **Hộp thoại Chỉnh sửa Ngày & Giờ lưu trú / Gia hạn (`StayDateTimeFormModal`):** mở trực tiếp từ khung mốc thời gian `Nhận phòng ── [Số đêm] ── Trả phòng` hoặc nút `Gia hạn` / `Sửa ngày / Gia hạn`, hỗ trợ 4 nút gia hạn nhanh (`+1 đêm`, `+2 đêm`, `+7 đêm`, `+30 đêm`), kiểm tra xung đột lịch phòng thời gian thực (`stay-conflict-alert`) và cập nhật nguyên tử `bookings` + `room_occupancy`.
- **Check-in độc lập từng phòng trong Đơn đoàn (`booking_groups`):** bổ sung nút `Nhận phòng` 1 chạm ngay trên từng thẻ phòng `Đặt trước` trong khối `PHÒNG · N`, cho phép nhận phòng lẻ từng phòng mà không ảnh hưởng các phòng còn lại trong đoàn.
- **Bộ Modal Form chỉnh sửa toàn diện thông tin đơn (`AppModal`):** `GeneralBookingEditModal` (tên khách, SĐT, email, nguồn/OTA, mã OTA, tag, ghi chú), `RoomAndGuestsEditModal` (đổi phòng, đổi loại phòng, số lượng Người lớn / Trẻ em / Trẻ sơ sinh), `ServiceItemEditModal` (sửa dịch vụ đã thêm) và giảm giá phòng (`discountAmount`), ghi nhận đầy đủ vào `audit_logs`.
- `scripts/qa_booking_payment_extend_v222.mjs`: bộ kiểm thử Playwright E2E trên Desktop `1440×900` & Mobile `390×844`.

### Fixed
- **Sửa triệt để lỗi `Đã thanh toán` hiển thị `0đ` và `Còn thiếu` báo sai trên đơn OTA có thu phụ phí tại quầy / sau khi `Đổi PTTT` (như đơn `LIK00842` P.502):** hàm `computeNetGuestPaidFromTransactions()` và `getBookingFinancialSummary()` trong `src/lib/utils.ts` tự động triệt tiêu cặp bút toán `reclassification_in` (`+20.000đ`) / `reclassification_out` (`-20.000đ`), bảo toàn thực thu `20.000đ` tại quầy và tự động đồng bộ/chữa lành các trường `guestPaid`, `paidAmount`, `otaReceivableAmount`, `balanceDue` trên Firestore (`PmsContext.tsx` & `scripts/migrate_gohost_2026.mjs`).

## [2.2.2] - 28/11/2026 (Cổng chờ đồng bộ dữ liệu mạng yếu & Gỡ bỏ nút Tạo dữ liệu mẫu)

### Added
- Cổng chờ đồng bộ dữ liệu 3 trạng thái (`authChecking` → `dataHydrating` → `networkSlow / error`) trong `PmsContext.tsx` & `App.tsx` kèm thanh tiến trình `%` theo 5 nhóm dữ liệu cốt lõi, bộ đếm ngược `15s` và nút **Thử tải lại** (`retryHydration`).
- Fallback `persistentSingleTabManager({ forceOwnership: true })` cho `persistentLocalCache` trong `src/lib/firebase.ts` để tối ưu cache ngoại tuyến trên Android WebView.
- `scripts/qa_slow_network_hydration_v222.mjs`: kiểm thử Playwright giả lập mạng chậm Slow 3G trên Mobile `390×844` & Desktop `1440×900`.

### Removed
- Xóa vĩnh viễn màn hình và nút **"Khởi tạo dữ liệu mẫu"** khỏi `RoomGridView.tsx` và `SettingsAndAdminView.tsx`; khóa hàm `seedSampleHotel()` trên luồng vận hành.

### Fixed
- Khắc phục triệt để lỗi mạng yếu khiến ứng dụng render sớm khi `rooms` chưa tải về và hiển thị nhầm màn hình tạo dữ liệu mẫu.

## [2.2.2] - 28/11/2026 (Hệ thống AppModal & ConfirmDialog thay thế 100% hộp thoại trình duyệt)

### Added
- `src/components/AppDialogs.tsx`: bộ component `AppModal`, `ConfirmDialog` (`primary` / `danger`), `CurrencyInput` (định dạng phân tách hàng nghìn `VNĐ`), hỗ trợ phím `ESC`, nút Back vật lý Android và cỡ chữ input `16px` trên Mobile chống auto-zoom WebView.
- Bộ 5 Modal Form trong `SettingsAndAdminView.tsx`: `RatePlanFormModal`, `RoomTypeFormModal`, `RoomFormModal`, `ServiceCatalogFormModal`, `SourceFormModal`.
- `scripts/qa_app_dialogs_v222.mjs`: kiểm thử Playwright E2E xác nhận `0` native dialog trên Desktop & Mobile.

### Changed
- Thay thế triệt để toàn bộ 20 vị trí dùng `window.prompt()` / `window.confirm()` trong `SettingsAndAdminView.tsx`, `StaffAndAuditView.tsx`, `OtaReconciliationView.tsx`, `FinanceReportsView.tsx`, `BookingsAndGroupsView.tsx` và `App.tsx` bằng `AppModal` & `ConfirmDialog`.

## [2.2.2] - 28/11/2026 (Biểu mẫu: Wi-Fi dùng chung & Hiển thị số phòng)

### Added
- Khối **Wi-Fi dùng chung** trong Tùy chỉnh biểu mẫu (SSID, mật khẩu, chuỗi hiển thị sửa trực tiếp, Live Preview cập nhật tức thì), lưu vào `hotel_config/main` (`wifiSsid`, `wifiPassword`, `wifiDisplayText`).
- Công tắc **Hiển thị số phòng (VD: P.202)** (`showRoomNumber`, mặc định tắt, độc lập từng loại phiếu).
- `scripts/qa_form_wifi_room_v222.mjs`: kiểm thử E2E Desktop/Mobile.

### Changed
- Nhãn "Mật khẩu Wi-Fi theo tầng" → **"Mật khẩu Wi-Fi"** (giữ khóa `wifiInfo`).
- `firestore.rules`: Owner được cập nhật thêm `wifiSsid`, `wifiPassword`, `wifiDisplayText` trên `hotel_config`.

### Removed
- Logic tự sinh Wi-Fi theo tầng trên phiếu (`wifiByFloor` không còn được dùng khi in).

### Fixed
- Số phòng bị in cứng trên phiếu: nay ẩn hoàn toàn (thông tin phòng, dòng hạng mục, tiền tố trong tên dịch vụ, nội dung VietQR) khi công tắc tắt.

## [2.2.2] - 28/11/2026 (Luồng xem đơn 2 bước từ Lịch Calendar)

### Added
- `BookingQuickPreviewSheet.tsx`: Thẻ Xem Nhanh dạng Bottom Sheet khi chạm thanh đơn trên Lịch (mã đơn copy, badge số phòng đoàn, mốc nhận/trả phòng, meta, ghi chú sửa nhanh, tổng kết tài chính 3 cột, nút chính 70% + menu `Khác ▾`).
- `updateBookingNote()` trong `pmsActions.ts` (kèm `audit_logs`); trường tùy chọn `Guest.email`.
- `scripts/qa_booking_2step_v222.mjs`: kiểm thử E2E luồng 2 bước trên Local Emulator (Mobile `390×844` & Desktop `1440×900`).

### Changed
- `BookingDetailModal.tsx` viết lại: header 1 dòng `52px`, 4 tab `Chi tiết | Khách & OCR | Thanh toán | Lịch sử`, khối Thông tin chung + khối Phòng dạng Accordion (Thu gọn/Mở rộng tất cả, `Thao tác` từng phòng, sửa giá & dịch vụ ngay trong thẻ), thanh nút chính cố định đáy màn hình.
- `App.tsx`: Lịch Calendar mở Thẻ Xem Nhanh trước, Chi tiết đơn mở chồng lên trên.

### Fixed
- Lệch hiển thị số phòng và mã đơn (VD `P.404` nhưng mã `LIK00848-302`) trong header Chi tiết đơn.
- Nút Back Android: đóng đúng tầng (Chi tiết → Thẻ Xem Nhanh → Lịch), không bị lặp `pushState` khi chạy React StrictMode.
- Lớp phủ menu `Khác ▾` / `⋮` che mất chính nút mở menu.

## [2.2.2] - 28/11/2026 (GO-LIVE CHÍNH THỨC)

**Chính thức Go-Live Production** trên **https://likefamilypms.web.app** (`likefamilypms`, 0đ Firebase Spark): dọn sạch 100% dữ liệu mẫu `QA2M_*`, thu hồi tài khoản test `qa_runner`, chuyển đổi hoàn chỉnh dữ liệu vận hành thực tế năm 2026 từ **GoHost PMS** (`962` bookings, `91` groups, `663` guests, `841` transactions, `4` lô OTA, `432` chỉ mục `room_occupancy` với **`0` xung đột trên `15/15` phòng**), bật khóa sổ kế toán lịch sử **`accountingLockDate: '2026-10-31'`** và xuất biên bản bàn giao [`QA_REPORTS/GOHOST_MIGRATION_2026/01_GOLIVE_HANDOVER_REPORT.md`](./QA_REPORTS/GOHOST_MIGRATION_2026/01_GOLIVE_HANDOVER_REPORT.md).

### Go-Live Data Migration (`scripts/migrate_gohost_2026.mjs`)
- **Sao lưu & Làm sạch QA:** Sao lưu nóng `backups/firestore_backup_pre_golive_2026-11-28.json` (`2,442.6 KB`), xóa sạch toàn bộ dữ liệu mẫu `QA2M_*` trên 10 collection nghiệp vụ và thu hồi vĩnh viễn tài khoản `qa_runner@likefamilyhotel.com` (`POtrN1IKzHVHBoULChYpINezSQ32`) trên cả `staff_users` lẫn Firebase Authentication.
- **Chuẩn hóa 15 phòng & Dữ liệu GoHost 2026 (`0` xung đột):** Hiệu chỉnh chuẩn 4 Phòng đơn (`203, 303, 403, 502`) + 11 Phòng đôi/Gia đình; tách lịch nhận phòng đoàn `LIK00848` (`Trương Thúy Vy`, cọc `1.000.000đ`) & chuỗi 3 chặng chuyển phòng `LIK00783` (`SOLGALOVA VERONIKA`); chuyển `19` đơn quá hạn + `LIK00231` sang `checked_out`; ghi nhận `3` cọc hủy `1.150.000đ` (`forfeited_fee`); loại `LIK00001` (T08/2025) & giữ `LIK00422` (`1.147.500đ`); dựng `432` chỉ mục `room_occupancy` đạt `0` xung đột `15/15` phòng và khóa sổ đến hết `31/10/2026`.
- **Tổng kết P&L Production năm 2026:** Doanh thu phòng dồn tích `857.908.189đ` (`2.930` đêm + `84` nghỉ giờ) + Dịch vụ `19.203.200đ` (`207` dòng, `0đ` lệch) + Phí hủy giữ cọc `1.150.000đ` = **`878.261.389đ`**; Chi phí vận hành `66.442.512đ` (`14` phiếu chi) → Lợi nhuận ròng **`811.818.877đ`**; Công nợ chờ thu 2026 **`60.351.610đ`** (`66` khoản).

### UI/UX & Print Hardening (`QA_REPORTS/UI_UX_AUDIT_v2.2.2/`)
- **Quét hình học DOM 4 độ phân giải (`1440×900`, `768×1024`, `390×844`, `360×800`) qua [`scripts/qa_ui_ux_audit.mjs`](./scripts/qa_ui_ux_audit.mjs):** Đạt **19/19 tổ hợp sạch lỗi** (`0` overflow, `0` occluded, `0` nút `< 40×40px`, `0` cặp nút `< 8px`, `0` chữ `< 12px`, `0` console error).
- **VietQR & Hóa đơn in A4/A5 ([PrintableFormModal.tsx](./src/components/PrintableFormModal.tsx), [BookingDetailModal.tsx](./src/components/BookingDetailModal.tsx), [src/index.css](./src/index.css)):** Gỡ `crossOrigin="anonymous"` gây lỗi CORS trên ảnh `img.vietqr.io`, khóa ẩn tuyệt đối VietQR khi công nợ `<= 0đ`, hiển thị rõ số tiền & nội dung chuyển khoản, cô lập `.print-sheet-root` trong `@media print` cho khổ A4/A5 không lẫn nền ứng dụng và không cắt chữ ký.
- **Responsive Mobile `360px` & Touch Accessibility ([FinanceReportsView.tsx](./src/components/FinanceReportsView.tsx), [BookingDetailModal.tsx](./src/components/BookingDetailModal.tsx), [src/index.css](./src/index.css)):** Chống tràn ngang cụm lọc ngày & vỡ thẻ KPI trên `360px`, thêm `shrink-0` chống chồng chữ tab drawer & ghim nút đóng `X`, nâng sàn vùng chạm `>= 40×40px` / khoảng cách `>= 8px` trên Mobile/Tablet và sàn cỡ chữ `>= 12px`.
- **Chống chồng lấn cuộn ngang trên Lịch Calendar ([TimelineCalendarView.tsx](./src/components/TimelineCalendarView.tsx)):** Cô lập tầng xếp chồng (`isolate`) và phân lớp `z-index` chuẩn (`z-[5]` thanh đơn + `overflow-hidden`, `z-[8]` vạch giờ hiện tại, `z-20` cột phòng/tầng ghim trái kèm bóng tách cạnh, `z-30` hàng ngày ghim trên, `z-40` góc trên-trái) cho cả chế độ Ngày (Giờ) lẫn 14/30/60 ngày — xác minh `15/15` phòng `0` chồng lấn khi cuộn.
- **Vá lỗi `"Missing or insufficient permissions"` trên thiết bị thứ 2 ([firebase.json](./firebase.json), [vite.config.ts](./vite.config.ts), [firestore.rules](./firestore.rules), [PmsContext.tsx](./src/context/PmsContext.tsx)):** Sửa header `Cache-Control` để `/sw.js`, `/registerSW.js`, `/index.html` luôn `no-cache, no-store, must-revalidate` (chỉ cache `immutable` cho `/assets/**`), bật Workbox `cleanupOutdatedCaches`/`skipWaiting`/`clientsClaim`, ưu tiên short-circuit tự đọc `staff_users/{uid}` trong Rules và đồng bộ ID token khi đăng nhập di động.
- **Vá 3 lỗi UAT cảm ứng Mobile trên Lịch Calendar & Modal ([TimelineCalendarView.tsx](./src/components/TimelineCalendarView.tsx), [BookingDetailModal.tsx](./src/components/BookingDetailModal.tsx), [BookingCreateModal.tsx](./src/components/BookingCreateModal.tsx), [src/index.css](./src/index.css)):** Gỡ bỏ hoàn toàn nút `+1đ` tự gia hạn ngày, kéo thả đổi phòng và chạm ô trống bật form đặt phòng; thêm ngưỡng chống chạm nhầm khi vuốt (`touchmove > 10px`); khóa `max-w-[100vw]` chống đẩy lệch phải Modal trên điện thoại (xác minh Playwright `390×844` hiển thị trọn `0–390px`).
- **Cải tiến Bộ lọc & Menu "Hiển thị" trên Lịch Calendar ([TimelineCalendarView.tsx](./src/components/TimelineCalendarView.tsx)):**
  - Chuyển menu **Hiển thị** sang dạng **Bottom Sheet / Modal căn giữa** trên Mobile/Tablet (`< lg`) kèm nền mờ, nút đóng `X` và nút **Xong** (không còn bị cắt lề trái), giữ dạng Popover neo góc phải `w-72` trên Desktop (`lg:`).
  - Bổ sung bộ lọc **Loại phòng (`roomTypeFilter`)** hoạt động song song với lọc **Tầng (`floorFilter`)** và ô tìm kiếm, sắp xếp cụm lọc Mobile theo lưới `grid-cols-2` (`min-h-[40px]`, `0px` tràn ngang).
  - Bổ sung chọn nhanh chế độ gom nhóm (**Theo Tầng / Theo Loại phòng / Xem tất cả 15 phòng**) kèm **hàng tổng hợp trống / đang dùng theo từng ngày** ngay trên tiêu đề mỗi nhóm Loại phòng (căn khớp 1:1 theo cột ngày) giúp lễ tân báo phòng trống theo hạng phòng tức thì (xác minh Playwright Mobile `390×844` & Desktop `1440×900` đạt 100%, `0` lỗi console).
- **Quản lý tập trung Logo khách sạn & Checkbox Hiển thị Logo trên Biểu mẫu ([src/types/pms.ts](./src/types/pms.ts), [firestore.rules](./firestore.rules), [imageCompression.ts](./src/lib/imageCompression.ts), [SettingsAndAdminView.tsx](./src/components/SettingsAndAdminView.tsx), [FormCustomizerView.tsx](./src/components/FormCustomizerView.tsx), [PrintableFormModal.tsx](./src/components/PrintableFormModal.tsx)):**
  - Bổ sung `hotelLogoBase64?: string` vào `HotelConfig` và `showLogo?: boolean` (mặc định `true`) vào `FormTemplate`; cập nhật `firestore.rules` thêm hàm `validHotelLogo()` kiểm tra kiểu `string` và giới hạn `< 150.000` ký tự (cho phép `SuperAdmin` & `Owner` lưu `hotelLogoBase64`).
  - Thêm khối **Logo khách sạn** trong **Cài đặt & Sao lưu → Thông tin khách sạn** gồm khung xem trước/giữ chỗ, nút **Tải logo lên** (tự nén Canvas tối đa `320px`, giữ nền trong suốt PNG/WebP, `< 60 KB` Base64) và nút **Gỡ logo** lưu trực tiếp vào `hotel_config/main`.
  - Gỡ nút Upload/Gỡ logo riêng lẻ trên 3 mẫu phiếu trong **Tùy chỉnh biểu mẫu**, thay bằng ô tick **Hiển thị Logo khách sạn** đặt cạnh **Hiển thị mã VietQR** (hiện chú thích *"Chưa có logo — tải lên tại Cài đặt & Sao lưu"* khi chưa tải logo), đồng bộ tức thì Live Preview và bản in `@media print` (ưu tiên `hotelConfig.hotelLogoBase64`, tương thích ngược `template.logoBase64`) trên cả Desktop `1440×900` lẫn Mobile `390×844`.
- **Quản lý Danh mục Dịch vụ & Bảng giá bán + Báo cáo Doanh thu Dịch vụ P&L đa chiều ([src/types/pms.ts](./src/types/pms.ts), [firestore.rules](./firestore.rules), [seedData.ts](./src/lib/seedData.ts), [pmsActions.ts](./src/lib/pmsActions.ts), [SettingsAndAdminView.tsx](./src/components/SettingsAndAdminView.tsx), [BookingDetailModal.tsx](./src/components/BookingDetailModal.tsx), [revenueMetrics.ts](./src/lib/revenueMetrics.ts), [FinanceReportsView.tsx](./src/components/FinanceReportsView.tsx)):**
  - Bổ sung `ServiceItemGroup` (`food` | `drink` | `service`), `ServiceCatalogItem` trong `hotel_config/main.serviceCatalog` (mặc định 12 mục mẫu khởi tạo idempotent, không quản lý tồn kho) và cập nhật `firestore.rules` cho phép `Owner`/`SuperAdmin` quản lý `serviceCatalog` (chặn Lễ tân).
  - Thêm tab **Dịch vụ & Bảng giá** trong **Cài đặt & Sao lưu** (phân nhóm Thức ăn / Đồ uống / Dịch vụ, lọc/tìm kiếm, thêm/sửa/bật-tắt `isActive`).
  - Nâng cấp mục **Dịch vụ phát sinh** trong **Chi tiết đơn** với bộ chọn nhanh từ bảng giá (chỉ hiện `isActive === true`, tự điền Tên / Phân loại / Đơn giá và vẫn cho phép chỉnh sửa) kèm tùy chọn **Nhập dịch vụ ngoài danh mục**, lưu đủ `businessDate` bất biến `YYYY-MM-DD`, `catalogItemId` và `category`.
  - Mở rộng `getRoomRevenueInRange()` thêm `serviceBreakdownByGroup` (Thức ăn, Đồ uống, Dịch vụ, Phụ thu giờ — tương thích ngược dữ liệu cũ `minibar`/`laundry`/`damage`/`other`, bảo toàn `0đ` lệch `BUG-01`) & `serviceDetailRows`; hiển thị 4 thẻ cơ cấu doanh thu dịch vụ (tổng tiền, lượt bán, tỷ trọng `%`) cùng bảng kê chi tiết có lọc đa chiều (Phân loại / Phòng / Tìm kiếm) và xuất Excel trong **Tài chính & P&L**.
- **Hệ thống Phân trang (Pagination) đồng bộ cho toàn bộ bảng danh sách dài ([PaginationBar.tsx](./src/components/PaginationBar.tsx), [FinanceReportsView.tsx](./src/components/FinanceReportsView.tsx), [BookingsAndGroupsView.tsx](./src/components/BookingsAndGroupsView.tsx), [OtaReconciliationView.tsx](./src/components/OtaReconciliationView.tsx), [StaffAndAuditView.tsx](./src/components/StaffAndAuditView.tsx), [SettingsAndAdminView.tsx](./src/components/SettingsAndAdminView.tsx)):**
  - Tạo component tái sử dụng `PaginationBar` và hook `usePagination` với các mốc `10 / 20 / 50 / 100` bản ghi/trang (mặc định `20`), hiển thị `Hiển thị {start}–{end} / {totalItems} bản ghi`, điều hướng `Đầu / Trước / Sau / Cuối` cao tối thiểu `38px` gọn đẹp trên Mobile `390px` & Desktop `1440px`, tự động về Trang 1 khi thay đổi bộ lọc/tìm kiếm/pageSize và giữ nguyên dòng tổng kết tính trên toàn bộ dữ liệu khớp bộ lọc.
  - Áp dụng đồng bộ cho bảng **Chi tiết Doanh thu Dịch vụ**, **Sổ Quỹ Thu – Chi**, **Đơn đặt phòng (`500` đơn)**, **Khách đoàn**, **Khai báo ASM**, **Hồ sơ Khách hàng (`260` khách)**, **Đối soát OTA & Điều chỉnh OTA**, **Nhật ký hệ thống (`audit_logs`)** và **Danh mục Dịch vụ & Bảng giá** (khi `> 20` mục).
- **Khắc phục cơ chế Chọn & Tải ảnh trên Điện thoại & Máy tính — Gỡ khóa cứng Camera ([OccupantOcrPanel.tsx](./src/components/OccupantOcrPanel.tsx), [SettingsAndAdminView.tsx](./src/components/SettingsAndAdminView.tsx), [imageCompression.ts](./src/lib/imageCompression.ts)):**
  - Gỡ bỏ `capture="environment"` khóa cứng trên input upload chính tại khu vực Giấy tờ khách lưu trú / AI OCR, tách rõ 2 nút cạnh nhau trên từng khung ảnh: **Chọn ảnh / Chọn từ máy** (`accept="image/*"`, không khóa `capture` — cho phép chọn ảnh từ Thư viện / Zalo / Tệp trên Android & iOS và chọn file trên Máy tính) và **Chụp ảnh / Chụp lại** (`capture="environment"` riêng cho chụp trực tiếp); hiện sẵn nút xóa ảnh trên Mobile cảm ứng.
  - Bổ sung nút **Chọn nhiều ảnh** (`multiple`, `accept="image/*"`, không khóa `capture`) cho phép nạp cùng lúc 2 ảnh CCCD hoặc tối đa 3 ảnh Hộ chiếu / Visa / Dấu nhập cảnh, xử lý tuần tự qua bộ nén HTML5 Canvas nâng cấp (`maxWidth: 1280px`, JPEG `0.78`, tự hạ bước nén bảo đảm chặt `< 150 KB/ảnh`) và đồng bộ `e.target.value = ''` sau mọi lần chọn tệp (kể cả Upload Logo khách sạn `accept="image/*,.png,.jpg,.jpeg,.webp,.svg"` không khóa `capture`).
  - Xác minh Playwright E2E trên Local Emulator (`scripts/qa_image_upload_ux.mjs`) ở cả **Desktop (`1440×900`)** và **Mobile (`390×844`)**: `100% PASS`, `0` input thư viện bị khóa `capture`, nén ảnh `~19 KB < 150 KB`, lưu Firestore & Logo `< 60 KB` thành công, `0px` tràn ngang, `0` lỗi console.
- **Bộ chọn Quốc tịch tìm kiếm nhanh (`CountrySelect`) đồng bộ toàn ứng dụng, AI OCR & Khai báo ASM ([countries.ts](./src/lib/countries.ts), [CountrySelect.tsx](./src/components/CountrySelect.tsx), [OccupantOcrPanel.tsx](./src/components/OccupantOcrPanel.tsx), [BookingCreateModal.tsx](./src/components/BookingCreateModal.tsx), [BookingsAndGroupsView.tsx](./src/components/BookingsAndGroupsView.tsx), [geminiOcr.ts](./src/lib/geminiOcr.ts), [pmsActions.ts](./src/lib/pmsActions.ts), [backupExport.ts](./src/lib/backupExport.ts)):**
  - Chuẩn hóa danh mục quốc gia `ISO-2` / `ISO-3` (cho ASM), ghim đúng thứ tự **10 quốc gia ưu tiên** (`CN, RU, KR, VN, KZ, US, AU, JP, TW, HK`) ở đầu danh sách kèm toàn bộ quốc gia A–Z tiếng Việt và hàm `normalizeCountryCode()` tự quy đổi mã 2 ký tự, mã MRZ 3 ký tự từ hộ chiếu (`CHN, RUS, KOR, VNM, KAZ...`) hoặc tên Việt/Anh về chuẩn ISO-2.
  - Xây dựng `CountrySelect` hiển thị dạng `[CN] Trung Quốc (China)`, tìm kiếm không dấu theo mã/tên Việt/tên Anh, chia 2 nhóm *Quốc gia ưu tiên* & *Tất cả quốc gia*, dòng chọn `>= 40px` dễ chạm, mở dạng Bottom Sheet trên Mobile (`390px`, hỗ trợ nút Back Android) và tự lật hướng trên Desktop, hỗ trợ nhập tay mã tự do.
  - Tích hợp đồng bộ trên **Khách lưu trú & AI OCR**, **Tạo đặt phòng**, **Kho Hồ sơ Khách hàng** (hiển thị `CN · Trung Quốc`, bộ lọc Quốc tịch + modal Sửa hồ sơ khách), **Bảng ASM** và **Xuất Excel ASM** (bổ sung cột `MaQuocTich` ISO-2 & `MaQuocTichISO3` ISO-3); xác minh Playwright E2E trên Desktop `1440×900` & Mobile `390×844` (`100% PASS`, `0` lỗi console, `0px` tràn ngang).
- **Kho Hồ sơ Khách hàng: Gộp Khách lẻ vô danh (`WALK_IN_DEFAULT`) & Phân loại Nhóm khách thủ công (`customer_groups`) ([pms.ts](./src/types/pms.ts), [seedData.ts](./src/lib/seedData.ts), [pmsActions.ts](./src/lib/pmsActions.ts), [PmsContext.tsx](./src/context/PmsContext.tsx), [firestore.rules](./firestore.rules), [BookingsAndGroupsView.tsx](./src/components/BookingsAndGroupsView.tsx), [BookingDetailModal.tsx](./src/components/BookingDetailModal.tsx), [BookingCreateModal.tsx](./src/components/BookingCreateModal.tsx), [RoomGridView.tsx](./src/components/RoomGridView.tsx), [backupExport.ts](./src/lib/backupExport.ts)):**
  - Định nghĩa hồ sơ hệ thống `WALK_IN_DEFAULT` (`fullName: "Khách lẻ"`, `isSystemDefault: true`, khóa chống xóa trong `firestore.rules`, ghim đầu bảng kèm nhãn `[Hệ thống]`); tự động gom toàn bộ đặt phòng/khách lẻ vô danh không SĐT/CCCD vào `WALK_IN_DEFAULT` (tăng `totalStays`, không sinh document trùng) và bổ sung nút **"Gộp khách lẻ trùng"** dọn sạch dữ liệu cũ & đồng bộ booking liên quan.
  - Gỡ bỏ hoàn toàn tự động gắn nhãn *"Khách hàng thân quen"* theo số lần lưu trú (`totalStays >= 2`) trên mọi màn hình & file xuất Excel; bổ sung collection `customer_groups` (5 nhóm mặc định + modal **"Quản lý nhóm khách"** Thêm/Sửa tên & màu/Xóa), gán nhóm thủ công trực tiếp trên dòng bảng & trong modal Sửa hồ sơ, hiển thị badge màu cạnh họ tên khi đã gán và bộ lọc **"Tất cả nhóm khách"** đặt cạnh bộ lọc Quốc tịch. Xác minh Playwright E2E Desktop `1440×900` & Mobile `390×844` đạt `100% PASS`.
- **Nâng cấp Tab "Khách đoàn": Bộ lọc nghiệp vụ lễ tân, Thu gọn đoàn đông phòng & Phân trang 10/20/50 ([BookingsAndGroupsView.tsx](./src/components/BookingsAndGroupsView.tsx)):**
  - Thêm thanh lọc đầu tab **Khách đoàn** gồm 5 pill trạng thái kèm số đếm (mặc định **Đang ở & Sắp đến**, *Đặt trước*, *Đang lưu trú*, *Đã trả phòng*, *Tất cả*), tìm kiếm tức thì theo Mã đoàn (`LIK00848`), Tên đoàn/Trưởng đoàn, SĐT, Số phòng (`P.202`), lọc Công nợ (*Tất cả* / *Chưa thu đủ* / *Đã thanh toán đủ*), lọc Khoảng ngày (`DateInputVN` Từ ngày – Đến ngày) và nút **Xóa lọc**.
  - Sắp xếp thông minh (ưu tiên đoàn đang ở & ngày nhận gần nhất lên đầu), tự thu gọn còn 4 phòng đầu kèm nút **"Xem thêm X phòng..." / "Thu gọn bớt"** với đoàn `> 4` phòng, và phân trang mặc định `10` đoàn/trang (`10 / 20 / 50`) đồng bộ `PaginationBar`. Xác minh Playwright E2E Desktop `1440×900` & Mobile `390×844` đạt `100% PASS`.
- **Nâng cấp Tab "Đơn đặt phòng": Sắp xếp mặc định mới nhất + 4 kiểu Sort & Bộ lọc đa điều kiện ([BookingsAndGroupsView.tsx](./src/components/BookingsAndGroupsView.tsx)):**
  - Sắp xếp mặc định **Đơn mới nhất trước** (`createdAt` giảm dần, fallback phần số mã đơn `LIK00852 → LIK00851 → ...` khi thiếu `createdAt`) kèm dropdown 4 chế độ (*Đơn mới nhất*, *Check-in gần nhất*, *Check-out gần nhất*, *Tiền còn thiếu Cao → Thấp*).
  - Mở rộng tìm kiếm hỗ trợ `P.202`, mã đơn, tên khách, SĐT, CCCD/Hộ chiếu, tên đoàn; bổ sung lọc **Phòng**, **Hình thức thuê** (*Theo giờ / Ngày-đêm / Thuê tháng*), **Công nợ**, **Khoảng ngày 4 tiêu chí** (*Check-in / Check-out / Ngày tạo / Có mặt tại KS*) + 3 chip nhanh (*Hôm nay / 7 ngày qua / Tháng này*), đếm `Tìm thấy X / Y đơn`, nút **Xóa bộ lọc** 1 chạm và nút **Bộ lọc nâng cao** gọn trên Mobile (`390px`). Xác minh Playwright E2E Desktop `1440×900` & Mobile `390×844` đạt `100% PASS`.
- **Tối ưu Lịch Calendar siêu gọn trên Mobile (`< 768px`, hiển thị trọn 15 phòng × 7 ngày/màn hình) ([App.tsx](./src/App.tsx), [TimelineCalendarView.tsx](./src/components/TimelineCalendarView.tsx)):**
  - Gộp Header & Bộ lọc Mobile thành 1 thanh Top Bar `48px` (`[☰]` + chọn Tháng/Ngày + `Hôm nay` + nút Bộ lọc/Hiển thị mở Bottom Sheet đủ 4 bộ lọc & chú thích + nút `+ Đặt phòng` duy nhất), ẩn dòng hướng dẫn dài và chuyển chú thích màu xuống thanh `26px` cuộn ngang ghim cạnh dưới (`sticky bottom-0`).
  - Thu hẹp cột phòng ghim trái `56px` (số phòng đậm + chấm trạng thái + icon chổi bẩn, ẩn tên loại phòng dài trên Mobile), nhóm tầng `20px`, cột ngày `46px` với tiêu đề kép `44px` (`28/11` / `T7·4tr`), hàng phòng `34px`, thanh đơn `26px` (`rounded-[6px]`, `11px`, icon đoàn + `✓` đủ TT), bổ sung đường kẻ giờ hiện tại màu xanh dương `1.5px` có chấm tròn trên đầu chạy xuyên suốt danh sách phòng; giữ nguyên chặn chạm nhầm ô trống. Xác minh Playwright Mobile `390×844` (trọn **15/15 phòng & 7–8 ngày**) & Desktop `1440×900` đạt `100% PASS`.

### Fixed
- **`BUG-01` [High] — Cố định `businessDate` dịch vụ & tách bạch phụ thu trong P&L:**
  - Chuẩn hóa `BookingServiceItem` (`businessDate`, `occurredAt`, `category`, `status`) trong [src/types/pms.ts](./src/types/pms.ts), [src/lib/pmsActions.ts](./src/lib/pmsActions.ts) và [src/lib/postStayActions.ts](./src/lib/postStayActions.ts).
  - Cập nhật `getRoomRevenueInRange()` trong [src/lib/revenueMetrics.ts](./src/lib/revenueMetrics.ts) phân bổ từng dòng dịch vụ và phụ thu theo ngày hạch toán bất biến `YYYY-MM-DD` (múi giờ `Asia/Ho_Chi_Minh`) và bổ sung hàm đối soát chỉ đọc `auditLegacyServiceDates()` (`LEGACY_DATE_REVIEW_REQUIRED`).
  - Xác minh trên 500 đơn Staging: `serviceRev(T10) 30.320.000đ + serviceRev(T11) 28.205.000đ === 58.525.000đ === Kỳ gộp 2 tháng === Tổng 61 ngày lẻ` (**`0đ` lệch**), giữ nguyên `roomRev = 362.750.000đ / 730 đêm`.
- **`BUG-02` [Medium] — Khóa phòng nguyên tử `room_occupancy/{roomId}_{YYYY-MM-DD}` chống đặt trùng đồng thời:**
  - Xây dựng [src/lib/occupancyService.ts](./src/lib/occupancyService.ts) (Phương án A — 0đ Spark) với `runTransaction()` của Client SDK, kiểm tra giao cắt dấu thời gian kèm **đệm dọn phòng 5 phút** `[startAt, endAt + bufferMs)`, và hàm kiểm toán/dựng chỉ mục `auditAndRebuildOccupancy(dryRun)`.
  - Đồng bộ hóa nguyên tử toàn bộ **15 luồng thay đổi lịch phòng** trong [src/lib/pmsActions.ts](./src/lib/pmsActions.ts), [src/lib/cancellationActions.ts](./src/lib/cancellationActions.ts) và [src/lib/postStayActions.ts](./src/lib/postStayActions.ts) (tạo đơn lẻ, đặt đoàn all-or-nothing, đổi phòng, split-stay, sửa ngày/giờ, check-out, trả phòng sớm, hủy đơn, no-show, khôi phục đơn hủy, đảo check-in, mở lại đơn, gộp phòng, bảo trì).
  - Cập nhật [firestore.rules](./firestore.rules) bảo vệ `room_occupancy` (chặn `unauth`, kiểm tra schema bắt buộc, chỉ `superadmin` được xóa).
  - Kiểm chứng bão 12 yêu cầu đồng thời trên Local Emulator: **duy nhất `1` thành công / `11` bị từ chối nguyên tử** (`OCCUPANCY_CONFLICT`); `auditAndRebuildOccupancy` dựng đủ `78/78` docs và phát hiện chính xác 1 xung đột dữ liệu mẫu cũ (`room_502_2026-11-28: QA2M_BKG_0433 / QA2M_MNT_0014`).
- **`BUG-03` [Low] — Migration idempotent `bookingSources` & khôi phục nguồn mặc định không phá hủy:**
  - Triển khai `ensureBookingSourcesConfig()` (`configMigrationVersion: 1`, chạy trong `runTransaction` tối đa 1 lần/phiên cho `owner`/`superadmin` tại [src/context/PmsContext.tsx](./src/context/PmsContext.tsx)) và nút **"Khôi phục danh mục nguồn mặc định"** (chỉ bổ sung phần thiếu, không ghi đè nguồn tùy chỉnh hay `otaChannels`) tại [src/components/SettingsAndAdminView.tsx](./src/components/SettingsAndAdminView.tsx), bổ sung fallback `staffProfile?.role === 'owner'` cho `canManageRoomsAndSources`.
  - Cập nhật [firestore.rules](./firestore.rules) cho phép `owner` cập nhật `configMigrationVersion` trên `hotel_config/main`.

### QA & Tooling
- **Gỡ chặn kiểm thử UI (`UI-01` → `UI-04`) trên Node `v20.18.0`:** Tích hợp `playwright-core` điều khiển Chrome cục bộ kết hợp cấu hình Firebase Local Emulator Suite trong [firebase.json](./firebase.json) và opt-in `VITE_USE_FIREBASE_EMULATOR` trong [src/lib/firebase.ts](./src/lib/firebase.ts).
- **Nghiệm thu & Tài liệu:** Đạt **19/19 PASS** (`14` Local Emulator gồm Restore Drill `1,519` docs trong `3.14s` + `5` Playwright UI trên Desktop/Tablet/Mobile/Form E2E với `0` console error), xuất đủ **13 báo cáo nghiệm thu chuẩn** vào [`QA_REPORTS/BUG_FIX_REGRESSION_v2.2.2/`](./QA_REPORTS/BUG_FIX_REGRESSION_v2.2.2/).

---

## [2.2.1] - 27/11/2026

Bản vá **Bảo mật, Kế toán lõi & Đồng bộ Vận hành** toàn diện 4 đợt (`Đợt 0 → Đợt 1 P0 → Đợt 2 P1 → Đợt 3 P2`) theo tài liệu kỹ thuật [`Phuong_An_Khac_Phuc_Loi_Like_Family_PMS_v2_2_1_rev3.md`](./Phuong_An_Khac_Phuc_Loi_Like_Family_PMS_v2_2_1_rev3.md) (duy trì 0đ Firebase: không Cloud Functions, không Storage, không Google Sign-In), kèm báo cáo rà soát dữ liệu cũ [`legacy_data_audit_v2.2.1.md`](./legacy_data_audit_v2.2.1.md), deploy lên **https://likefamilypms.web.app**.

### Security (P0)
- **#8 — Chuyển xác thực Nhân viên sang Firebase Auth Email/Password & khóa triệt để `staff_users`:**
  - Chuyển toàn bộ tài khoản Chủ KS & Nhân viên sang Firebase Auth với email nội bộ `<username>@likefamilyhotel.com` (không cần hộp thư thật), dùng **Secondary Firebase App (`StaffCreator`)** trong [src/lib/firebase.ts](./src/lib/firebase.ts) để Chủ KS/Quản lý tạo tài khoản mới mà không bị văng phiên đăng nhập.
  - Bổ sung cờ `mustChangePassword: true`, màn hình bắt buộc đổi mật khẩu lần đầu đăng nhập trong [src/App.tsx](./src/App.tsx) và ô **Nhập lại mật khẩu mới** kèm cảnh báo đỏ trực tiếp ngay khi 2 lần nhập không giống nhau trên cả màn hình đổi mật khẩu lần đầu lẫn mục tự đổi mật khẩu trong [src/components/StaffAndAuditView.tsx](./src/components/StaffAndAuditView.tsx) (cùng luồng **Khóa & Cấp lại tài khoản mới** `replaceForgottenStaffAccount` và `reauthenticateWithCredential` + `updatePassword`).
  - Xóa hoàn toàn trường `passwordHash`, migrate tài khoản Chủ KS `@likefamilyhotel` sang UID Firebase Auth mới và siết chặt [firestore.rules](./firestore.rules) chặn 100% truy cập `unauthenticated` trên toàn bộ collection (`staff_users`, `bookings`, `transactions`...).
- **#3 — Sửa quyền Chủ khách sạn trên `hotel_config/main`:**
  - Sửa [firestore.rules](./firestore.rules) dùng `request.resource.data.diff(resource.data).affectedKeys().hasOnly(['accountingLockDate', 'bookingSources', 'otaChannels', 'hourlyCleaningBufferMinutes', 'updatedAt'])` cho vai trò `owner` (đã xác minh trực tiếp: cập nhật `accountingLockDate` thành công, ghi `hotelName` bị chặn `permission-denied`).

### Fixed (P0 & P1 Accounting / Operations)
- **#1 — Sửa sai lệch doanh thu P&L & KPI (Single Source of Truth):**
  - Tạo [src/lib/revenueMetrics.ts](./src/lib/revenueMetrics.ts) với hàm `getRoomRevenueInRange()` phân bổ chính xác từng đêm `dailyRates` nằm trong `[from, to]`, cộng doanh thu nghỉ giờ vào ngày `checkIn` nhưng không cộng vào `soldNights`, áp dụng đồng nhất cho [DashboardView.tsx](./src/components/DashboardView.tsx), [FinanceReportsView.tsx](./src/components/FinanceReportsView.tsx) (P&L, Công suất theo loại phòng và Báo cáo 12 tháng).
  - Khớp tuyệt đối dữ liệu nghiệm thu: ngày `27/11/2026` = **`2.260.000đ / 5 đêm / 33,3%`**, tuần `21–27/11/2026` = **`11.410.000đ / 29 đêm`**.
- **#2 — Chống trùng doanh thu khi ghép phòng (`consolidateRoomIntoTarget`):**
  - Tách khoản kết chuyển nợ từ Phòng A sang Phòng B sang trường riêng `transferredBalance` (cộng vào công nợ thu khách của Phòng B trong `getBookingGuestBalance()`, loại khỏi doanh thu P&L); Phòng A lưu `consolidatedInto` và `balanceTransferredOut` để công nợ về `0đ`.
- **#4 & #5 — Đồng bộ `depositPaid`/`guestPaid` cho Hoàn tiền & Trả phòng sớm:**
  - Tạo hàm duy nhất `applyPaymentDelta()` trong [src/lib/pmsActions.ts](./src/lib/pmsActions.ts) và áp dụng nguyên tử trong cùng `writeBatch` cho `recordTransaction()` (`deposit`, `payment`, `refund`, chặn hoàn vượt đã thu) và `executeEarlyCheckOut()` ([src/lib/postStayActions.ts](./src/lib/postStayActions.ts): `refunded`, `transferred_to_booking`, `pending_deposit_resolution`).
- **#6 — Gỡ bỏ Undo 15 giây cho Check-in & Check-out:**
  - Loại bỏ `triggerUndoBanner` và khóa `undoBookingAction()` cho `check_in`/`check_out`/`early_checkout` trên [BookingDetailModal.tsx](./src/components/BookingDetailModal.tsx) và [RoomGridView.tsx](./src/components/RoomGridView.tsx), bắt buộc dùng luồng **Đảo Check-in nhầm** (`clean`/`dirty`) và **Mở lại đơn đã Check-out**.
- **#7 — Hỗ trợ nhiều lượt nghỉ giờ trong ngày kèm đệm dọn phòng 5 phút:**
  - Chuẩn hóa đơn nghỉ giờ lưu `checkIn == checkOut`, `nights = 0`; kiểm tra trùng lịch bằng dấu thời gian `[startMs, endMs + buffer)` (`getBookingInterval` / `doBookingIntervalsOverlap`, mặc định `hourlyCleaningBufferMinutes = 5`) xử lý chuẩn cả va chạm giờ-với-giờ và giờ-với-qua-đêm trên [BookingCreateModal.tsx](./src/components/BookingCreateModal.tsx), [TimelineCalendarView.tsx](./src/components/TimelineCalendarView.tsx) và [AvailabilityFinder.tsx](./src/components/AvailabilityFinder.tsx).
- **#9 — Loại đơn hủy/no-show khỏi chân bảng Tổng công nợ:**
  - Cập nhật `<tfoot>` trong [BookingsAndGroupsView.tsx](./src/components/BookingsAndGroupsView.tsx) chỉ cộng đơn hoạt động (khớp **`3.710.000đ`**) và hiển thị tách bạch pill **Phí giữ cọc** (`200.000đ`).
- **#11a — Khóa sổ kế toán 2 lớp (App + Firestore Rules):**
  - Chặn mọi giao dịch `date <= accountingLockDate` tại `assertPeriodOpen()` trong [pmsActions.ts](./src/lib/pmsActions.ts)/[postStayActions.ts](./src/lib/postStayActions.ts) và `isPeriodOpenForDate()` trong [firestore.rules](./firestore.rules).

### Improved (P2)
- **#10 — Loại phòng ngừng sử dụng:** Tra cứu tên & giá từ toàn bộ `roomTypes` (gắn nhãn `(Ngừng SD)` nếu đã tắt), bổ sung cảnh báo xác nhận trong [SettingsAndAdminView.tsx](./src/components/SettingsAndAdminView.tsx) khi tắt loại phòng còn phòng con đang hoạt động, và khôi phục `rt_family` (`isActive: true`) cho P.204, P.304, P.404.
- **#11b — Đối soát lô OTA cấn trừ tự động `ota_adjustments`:** [OtaReconciliationView.tsx](./src/components/OtaReconciliationView.tsx) tự động gợi ý các bút toán điều chỉnh `pending_next_payout` cùng kênh và gạch trừ nguyên tử trong cùng `writeBatch` của `createOtaPayoutBatch()`.
- **#12a & #12b — Bảo trì phòng dùng chung & Nguồn đặt đoàn:** Bổ sung ngày `maintenanceFrom` / `maintenanceTo` trong [RoomMaintenanceModal.tsx](./src/components/RoomMaintenanceModal.tsx) và dùng chung `isRoomBlockedByMaintenance()` trên cả 3 màn hình; bổ sung chọn **Nguồn đặt phòng** và đồng bộ màu `#0F5132` trong [GroupBookingModal.tsx](./src/components/GroupBookingModal.tsx).

---

## [2.2.0] - 27/11/2026

Phiên bản nâng cấp toàn diện **UI/UX 3 đợt** theo báo cáo tham chiếu [`gohost_ui_reference.md`](./gohost_ui_reference.md) kết hợp bản sắc thương hiệu ấm áp **Like Family Hotel** (**Xanh Rừng Sâu `#0F5132` – `#1B5E20`**, **Vàng Cát `#FAF9F6`**, **Vàng Hổ Phách `#D97706`**), bảo toàn 100% 28 quy tắc nghiệp vụ & kế toán bất biến, deploy lên **https://likefamilypms.web.app**.

### Added
- **Trang Tổng Quan Vận Hành (`src/components/DashboardView.tsx`):**
  - 4 thẻ KPI chính (`Doanh thu thực tế`, `Tỷ lệ lấp đầy`, `ADR`, `RevPAR`) kèm `%` so sánh kỳ trước và 5 chỉ số vận hành phụ theo chu kỳ chọn nhanh (`Hôm nay`, `Hôm qua`, `7 ngày`, `30 ngày`, `Tháng này`).
  - Biểu đồ Doanh thu phòng 14 ngày + Thanh tỷ trọng Theo kênh đặt phòng + **Dải dự báo công suất 30 ngày tới** (30 ô nhiệt độ Forest Emerald).
  - Bảng tác vụ hôm nay với 5 tab đếm (`Sắp nhận phòng`, `Sắp trả phòng`, `Đang lưu trú`, `Cọc treo`, `Cảnh báo ASM`) và dòng `Tổng còn phải thu`.
- **Sơ đồ phòng Pro (`src/components/RoomGridView.tsx`):**
  - Dải 7 ô đếm vận hành + tổng `Còn phải thu hôm nay` + thanh tìm kiếm tức thì hỗ trợ phím tắt `/`.
  - 4 chế độ gom nhóm (`Trạng thái` | `Loại phòng` | `Tầng` | `Tất cả`), thẻ phòng dùng **vạch màu 3px ở cạnh trên**, icon chổi cho phòng bẩn, hiển thị trực tiếp **`Hạn lưu trú dd/mm/YYYY`** lấy từ OCR/hồ sơ khách nước ngoài và nút thao tác **1-click `Nhận phòng` / `Đánh dấu sạch`**.
- **Lịch Timeline Pro (`src/components/TimelineCalendarView.tsx`):**
  - Bổ sung chế độ xem **`Ngày (Giờ)`** theo trục 24 giờ (`00:00 – 22:00`) kèm vạch giờ hiện tại trực quan cho đơn Nghỉ giờ 3 bậc & giao ca trong ngày.
  - Bổ sung **Hover Popover xem nhanh** khi rê chuột vào thanh đơn, **Popover `Hiển thị`** (Mật độ Đầy đủ/Thu gọn, Nhóm theo Tầng/Loại phòng/Chỉ phòng, Tô màu theo Trạng thái/Nguồn đặt phòng), thanh tìm kiếm phím tắt `/`, và micro-badge `✓✓` / `[G]` / chổi phòng bẩn.
- **Right Slide-Over Drawers & Thanh toán nhanh (`BookingCreateModal.tsx`, `BookingDetailModal.tsx`):**
  - Chuyển Tạo đơn & Chi tiết đơn sang ngăn kéo trượt phải giữ ngữ cảnh lịch bên trái; bổ sung ô gõ trực tiếp **`Số đêm`** tự cập nhật ngày trả phòng.
  - Chi tiết đơn bổ sung Avatar chữ cái đầu, **Copy 1-click** Mã ĐP & SĐT, nút **`Nhập nhanh [50%] [100%]`** + bật nhanh VietQR ngay trong form thu tiền, và **Sticky Footer 4 nút (`Sửa giá / DV` | `Nhận/Trả phòng` | `Thanh toán` | `... Khác`)** gom gọn toàn bộ thao tác kế toán & in biểu mẫu.
- **Báo cáo 12 tháng, Công suất theo Loại phòng & Nhật ký theo Nhân viên:**
  - [FinanceReportsView.tsx](./src/components/FinanceReportsView.tsx): Thêm Preset chọn kỳ nhanh, sub-tab **`Báo cáo 12 tháng`** xuất Excel 1-click, và bảng **Công suất theo Loại phòng & Nghỉ giờ** (đều lọc qua `isBookingEligibleForPnLRevenue()`).
  - [StaffAndAuditView.tsx](./src/components/StaffAndAuditView.tsx): Bổ sung 4 thẻ thống kê chống gian lận (`Tổng thao tác`, `Đụng giá / Điều chỉnh`, `Hủy / Void`, `Hoàn tác / Đổi PTTT`) và tab **`Theo nhân viên`** bấm vào để lọc thẳng dòng thời gian kiểm toán kèm `Before/After Snapshot`.
  - [BookingsAndGroupsView.tsx](./src/components/BookingsAndGroupsView.tsx): Bổ sung chân bảng tổng cộng (`Tổng tiền`, `Đã thu`, `Còn lại`) cho danh sách đơn đang lọc.

### Changed
- Đồng bộ toàn bộ design tokens ([src/index.css](./src/index.css), [src/App.tsx](./src/App.tsx)) sang bộ màu thương hiệu **Like Family Hotel** (`#0F5132` Forest Emerald, `#FAF9F6` Warm Cream, `#D97706` Amber, `#E7E3DA` Warm Sand Hairline).

---

## [2.1.1] - 27/11/2026 (Bản vá P&L Split-Stay / v2.0.1-hotfix)

Bản vá logic tính doanh thu **Tài chính & P&L** cùng tùy chọn hủy đồng bộ **Chuỗi chuyển phòng (Split-Stay Chain)**, deploy lên **https://likefamilypms.web.app**.

### Fixed
- **Sửa triệt để lỗi Báo cáo Lãi/Lỗ (P&L) & KPI cộng nhầm doanh thu của chặng `Đã chuyển phòng` (`transferred`) khi chuỗi đơn đã hủy & hoàn tiền 100%:**
  - Bổ sung hàm lọc trung tâm `isBookingEligibleForPnLRevenue()` trong [src/lib/utils.ts](./src/lib/utils.ts) và áp dụng cho [src/components/FinanceReportsView.tsx](./src/components/FinanceReportsView.tsx).
  - Chỉ tính doanh thu phòng, lợi nhuận ròng, số đêm đã bán, Công suất phòng (`Occupancy`), `ADR` và `RevPAR` cho các đơn/chặng lưu trú thực tế hợp lệ (`in_house`, `checked_out` bao gồm trả phòng sớm, và chặng `transferred` hợp lệ).
  - Tuyệt đối loại trừ `reserved`, `cancelled`, `no_show`, `void_entry_error` và tự động loại các chặng `transferred` trước đó nếu toàn bộ chuỗi `bookingChainId` đã bị void hoặc bị hủy hoàn tiền 100% (dòng tiền giữ lại ròng của cả chuỗi `≤ 0đ`) — xử lý đúng ngay cả với các đơn đã phát sinh trước bản vá (như chuỗi `LF-261127-WLMI`).

### Added
- **Tùy chọn phạm vi hủy Chuỗi chuyển phòng (`Split-Stay Chain`):**
  - Bổ sung bộ chọn trực quan **Hủy riêng chặng hiện tại** vs. **Hủy toàn bộ chuỗi đơn (bao gồm cả chặng Đã chuyển phòng trước đó)** trên cả [CancelBookingModal.tsx](./src/components/CancelBookingModal.tsx) (khi hủy đơn đang ở/đặt trước) và [PostStayAccountingModal.tsx](./src/components/PostStayAccountingModal.tsx) (khi hủy ghi nhận đơn đã trả phòng `void_checked_out`).
  - Cập nhật [cancellationActions.ts](./src/lib/cancellationActions.ts) (`cancel_split_stay_chain`) và [postStayActions.ts](./src/lib/postStayActions.ts) (`void_checked_out_chain` với `additionalChainBookings`) để cập nhật nguyên tử trạng thái toàn chuỗi, gom đúng tổng tiền đã thu toàn chuỗi khi hoàn/đảo bút toán mà không trùng lặp giao dịch.

---

## [2.1.0] - 27/11/2026

Hoàn thiện trọn bộ **Phần C — 9 Quy tắc Hủy, Đảo trạng thái & Điều chỉnh Kế toán Sau Check-in / Check-out**, kết hợp hoàn chỉnh cùng Phần A (11 yêu cầu vận hành) và Phần B (8 quy tắc hủy đơn trước lưu trú), cập nhật `firestore.rules` và deploy lên **https://likefamilypms.web.app**.

### Added
- **Engine Kế toán Sau Check-in / Check-out (`src/lib/postStayActions.ts`) & 2 Modal nghiệp vụ (`PostStayAccountingModal.tsx`, `ReclassifyPaymentModal.tsx`):**
  1. **Đảo Check-in (`reverse_checkin`):** Chuyển đơn `in_house` về `reserved`, giữ nguyên lịch sử check-in gốc trong `audit_logs`, bắt buộc xác nhận tình trạng phòng thực tế (`clean` nếu chưa sử dụng / `dirty` nếu đã vào phòng).
  2. **Trả phòng sớm minh bạch (`early_checkout`):** Cắt giảm số đêm còn lại về ngày trả thực tế và yêu cầu chọn rõ 1 trong 3 hướng xử lý khoản tiền đã trả dư: Hoàn tiền mặt/chuyển khoản độc lập, Treo chờ xử lý (`pending_deposit_resolution`, không tính doanh thu), hoặc Chuyển sang đơn khác.
  3. **Chuyển đổi Phương thức thanh toán 2 chân (`reclassify_payment` — `ReclassifyPaymentModal.tsx`):** Cho phép Quản lý/Chủ KS/SuperAdmin lập bút toán `reclassification_out` + `reclassification_in` trên cả Chi tiết đơn lẫn Sổ Quỹ Thu–Chi để cân lại Quỹ tiền mặt bàn giao ca và Ngân hàng mà không sửa giao dịch gốc hay tạo dòng tiền thu/chi giả.
  4. **Hủy ghi nhận đơn đã Check-out (`void_checked_out`):** Chặn tự động hoàn tiền; bắt buộc cấp Quản lý trở lên chọn rõ phương án kế toán (`none`, `void_receipt_entry`, `actual_refund`, hoặc `ota_adjustment_only`) kèm lý do bắt buộc.
  5. **Mở lại đơn đã Check-out tách 2 chế độ (`reopen_checked_out`):** `billing_only` (mở sửa hóa đơn không chiếm phòng trên sơ đồ/timeline) và `reopen_stay` (mở lại lưu trú có kiểm tra chặn trùng lịch phòng).
  6. **Điều chỉnh sau Check-out (`post_checkout_adjustments`):** Collection bất biến ghi nhận đầy đủ `oldTotal`, `newTotal`, `diffAmount`, nội dung phát sinh/giảm trừ và phiếu thu/chi bổ sung liên kết.
  7. **Điều chỉnh Công nợ OTA sau đối soát (`ota_adjustments` trong `OtaReconciliationView.tsx`):** Lập bút toán âm/dương chuyển sang khấu trừ/cộng bù ở kỳ thanh toán OTA tiếp theo thay vì xóa/sửa lô đã đối soát, kèm nút đánh dấu `Đã đối trừ kỳ sau`.
  8. **Khóa sổ kế toán theo kỳ (`Accounting Period Lock` trong `SettingsAndAdminView.tsx`):** Thiết lập `hotel_config.accountingLockDate` (chuẩn `dd/mm/YYYY`); tự động chặn ghi lùi ngày trên Sổ Quỹ và chuyển hướng mọi bút toán điều chỉnh của kỳ đã khóa sang kỳ đang mở (`resolveAccountingPostingDate`) kèm tham chiếu ngày gốc.
  9. **Nhật ký kiểm toán nâng cấp (`StaffAndAuditView.tsx` & `writeAuditLog`):** Lưu và hiển thị `relatedTransactionIds[]`, `userId`, `userName`, cùng trình xem gọn `Before / After Snapshot` cho mọi thao tác nhạy cảm.

### Changed
- **Báo cáo P&L & Sổ Quỹ (`FinanceReportsView.tsx`):** Loại trừ `reclassification_in`/`reclassification_out`/`void_receipt_entry` khỏi chỉ tiêu tổng thực thu & biểu đồ ngày để tránh dòng tiền giả, trong khi vẫn cộng/trừ chuẩn xác các chân `method === 'cash'` vào **Bàn giao tiền mặt cuối ca**. Hiển thị thanh thông báo trạng thái Khóa sổ kế toán khi đang kích hoạt.
- **Chi tiết đơn (`BookingDetailModal.tsx`):** Hiển thị nhãn trạng thái `Mở lại sửa hóa đơn (không chiếm phòng)`, `Đã hủy ghi nhận sau Check-out`, lịch sử điều chỉnh `post_checkout_adjustments`, nút `Đổi PTTT` trên từng giao dịch và các nút thao tác kế toán theo đúng trạng thái đơn & phân quyền.

### Security
- Cập nhật [firestore.rules](./firestore.rules):
  - Khóa bất biến 100% collection `post_checkout_adjustments/{adjId}` (`allow update, delete: if false;`).
  - Chặn vĩnh viễn xóa cứng trên `ota_adjustments/{adjId}` (`allow delete: if false;`).
  - Cho phép cập nhật riêng trường `accountingLockDate` trên `hotel_config/main` cho Chủ khách sạn và SuperAdmin (có ghi `audit_logs`).

---

## [2.0.1] - 27/11/2026

Bản vá lỗi xác thực SuperAdmin và tách trang đăng nhập riêng `/superadmin`, deploy lên **https://likefamilypms.web.app**.

### Added
- **Trang đăng nhập riêng cho SuperAdmin gốc (`/superadmin` — `src/components/SuperAdminLoginPage.tsx`):**
  - Giao diện đăng nhập độc lập bằng Email/Password Firebase Authentication với nút ẩn/hiện mật khẩu và thông báo lỗi tiếng Việt chi tiết theo từng mã lỗi Firebase Auth (`auth/invalid-credential`, `auth/operation-not-allowed`, `auth/too-many-requests`...).
  - Trang đăng nhập chính `/` (`LoginScreen.tsx`) được tinh gọn chỉ dành cho Chủ khách sạn & Nhân viên lễ tân (Username/Password), kèm đường dẫn chuyển sang `/superadmin` ở chân trang.

### Fixed
- **Khắc phục triệt để lỗi không đăng nhập được tài khoản SuperAdmin đã tạo trên Firebase Authentication:**
  - *Nguyên nhân gốc:* Tài khoản `ducphuong84@gmail.com` trước đó đã bootstrap `system_meta/bootstrap` bằng UID cũ (`hlUiiFIAwyOK8W8Wom3vVSq2vBM2`), sau khi tạo lại tài khoản Email/Password trên Firebase Console mang UID mới (`sbcMEptbUVMpBy5V8Aabm4KxArw2`) nên bị chặn bởi điều kiện chỉ so sánh `rootUid !== user.uid`.
  - *Giải pháp:* Bổ sung đối chiếu khớp `superAdminEmail`/`ownerEmail` trong `PmsContext.tsx` và `firestore.rules`; khi đúng email SuperAdmin gốc nhưng UID đổi do tạo lại tài khoản Auth, hệ thống tự động cập nhật re-bind `superAdminUid` mới và di chuyển hồ sơ `staff_users` sang UID mới mà vẫn chặn tuyệt đối mọi email khác.

### Security
- Cập nhật [firestore.rules](./firestore.rules): `isSuperAdmin()` kiểm tra `superAdminUid`/`ownerUid` hoặc khớp chính xác `superAdminEmail`/`ownerEmail`, đồng thời chỉ cho phép `update` trên `system_meta/bootstrap` khi đúng email SuperAdmin gốc để tự động re-bind UID an toàn.

---

## [2.0.0] - 27/11/2026

Phiên bản nâng cấp lớn (**v2.0.0**) hoàn thiện đồng bộ **11 yêu cầu vận hành & phân quyền (Phần A)** cùng **Quy trình Hủy đơn đặt phòng 8 quy tắc chuẩn kế toán & chống gian lận (Phần B)**, khóa bất biến 100% sổ giao dịch tài chính trên Cloud Firestore và deploy lên **https://likefamilypms.web.app**.

### Added
- **Quy trình Hủy đơn đặt phòng 8 quy tắc chuẩn kế toán (`src/lib/cancellationActions.ts`, `CancelBookingModal.tsx`, `DepositResolutionModal.tsx`, `UndoCancelModal.tsx`):**
  - **Hủy một phần đơn Khách đoàn (Partial Cancellation):** Tích chọn hủy riêng từng phòng lẻ trong đoàn; chỉ giải phóng trống phòng bị hủy, giữ nguyên lịch các phòng còn lại, tự động tính lại tổng tiền đoàn và cho phép chuyển/xử lý riêng tiền cọc của phòng hủy.
  - **Phân biệt rõ `Khách báo hủy` (`customer_cancelled`) và `Khách không đến (No-show)` (`no_show`):** 2 trạng thái & bộ lọc riêng biệt; hoàn toàn xác nhận thủ công, không tự động chuyển sang No-show khi quá giờ Check-in.
  - **Khóa tùy chọn `Hủy do Nhập sai (Void)` khi đã phát sinh tiền:** Vô hiệu hóa ở cả UI lẫn tầng nghiệp vụ nếu `depositPaid + guestPaid > 0`.
  - **Trạng thái `Chờ xử lý tiền cọc` (`pending_deposit_resolution`):** Giải phóng phòng ngay lập tức, treo tiền cọc chờ quyết định chủ khách sạn, hiện thanh cảnh báo nhắc xử lý toàn ứng dụng và **tuyệt đối không cộng vào doanh thu P&L**.
  - **Độc lập Phương thức hoàn tiền (Tiền mặt vs. Chuyển khoản) + Đủ 3 phương án chốt cọc:** Cho phép hoàn tiền bằng phương thức độc lập với cách thu cọc ban đầu (lập Phiếu Chi hoàn cọc trừ đúng Quỹ tiền mặt hoặc Ngân hàng), giữ cọc tính vào Doanh thu phí hủy (`forfeited_fee`), hoặc chuyển cọc sang đơn đặt phòng khác (`transferred_to_booking`).
  - **Khôi phục đơn hủy chặt chẽ (`Undo Cancel`):** Kiểm tra chống trùng lịch phòng cũ trước khi khôi phục (nếu trùng chặn khôi phục vào phòng cũ và yêu cầu chọn phòng trống khác); nếu tiền cọc trước đó đã hoàn trả hoặc chuyển sang đơn khác thì tự động đặt số tiền đã thu về `0đ`.
  - **Quy trình hủy riêng cho Đơn OTA (3 trạng thái):** `ota_cancel_requested` → `ota_cancel_confirmed` → `ota_cancel_reconciled` tại mục Đối soát OTA; không tự động xóa công nợ OTA mà giữ chờ điều chỉnh về `0đ` (hủy miễn phí) hoặc giữ đúng phí phạt thực nhận.
- **Đầy đủ 11 hạng mục Phần A (tích hợp ổn định từ v1.1.0):** SuperAdmin gốc (Firebase Auth) + Nhân viên Firestore `staff_users` (Username/Password SHA-256), chuẩn ngày `dd/mm/YYYY` (`DateInputVN`), đặt phòng & tính tiền theo giờ 3 bậc lũy tiến, bỏ nút Xóa (dùng Ngừng sử dụng) cho Phòng/Loại phòng/OTA, gói giá mặc định, tự hiển thị tổng số ngày ở, đơn giản hóa giá OTA + phương thức `Công nợ OTA`, và huy hiệu `Khách hàng thân quen` (≥ 2 lượt).

### Changed
- **Chuyển hoàn tác giao dịch tài chính sang Bút toán đối ứng (`type: 'reversal'`):** Thay vì cập nhật trạng thái trực tiếp trên document giao dịch gốc, hệ thống lập một giao dịch đối ứng ngược chiều giữ nguyên 100% vết kế toán gốc.
- **Tách bạch P&L Báo cáo Tài chính (`FinanceReportsView.tsx`):** Loại bỏ doanh thu phòng của đơn `cancelled`/`no_show`, không tính `pending_deposit_resolution` vào doanh thu, và chỉ cộng khoản phí hủy đã chốt (`forfeited_fee`).

### Removed
- Gỡ bỏ hoàn toàn nút hủy đơn nhanh dạng `window.prompt` cũ, thay bằng luồng `CancelBookingModal` chuẩn 8 quy tắc kế toán.
- Gỡ bỏ hoàn toàn khả năng sửa/xóa trực tiếp giao dịch tài chính đã ghi nhận trong `transactions`.

### Security
- Nâng cấp [firestore.rules](./firestore.rules) khóa cứng `allow update, delete: if false;` trên cả `transactions` (sổ giao dịch tài chính bất biến 100%) và `audit_logs` (nhật ký chống gian lận bất biến).
- Bắt buộc nhập lý do và ghi đầy đủ `audit_logs` cho 100% thao tác: Hủy toàn bộ, Hủy một phần, Treo cọc, Hoàn cọc tiền mặt/chuyển khoản, Giữ cọc phí hủy, Chuyển cọc, Điều chỉnh hủy OTA và Khôi phục đơn (`undo_cancel`).

---

## [1.1.0] - 2026-11-27

Đợt nâng cấp & tinh chỉnh nghiệp vụ toàn diện (11 hạng mục) theo vận hành thực tế tại quầy lễ tân, đồng bộ lên Firebase Hosting (**https://likefamilypms.web.app**) và `firestore.rules`.

### Added
- **Phân cấp Tài khoản SuperAdmin gốc (Firebase Auth) & Nhân viên Firestore (`staff_users`):**
  - Bổ sung cơ chế đăng nhập **Tên đăng nhập (`username`) + Mật khẩu băm SHA-256 (`src/lib/crypto.ts`)** lưu trực tiếp trong Cloud Firestore cho Chủ khách sạn, Quản lý, Lễ tân và Buồng phòng.
  - Bổ sung giao diện CRUD nhân viên đầy đủ cho Quản lý / SuperAdmin (Thêm mới, Sửa, Đặt lại mật khẩu, Khóa/Mở khóa, Xóa tài khoản nhân viên) và chế độ tự phục vụ cách ly cho nhân viên thường (chỉ xem & chỉnh sửa hồ sơ/đổi mật khẩu của chính mình).
- **Đặt phòng & Tính tiền Theo Giờ — 3 bậc lũy tiến (`HourlyPricingConfig`):**
  - Bổ sung cấu hình giá giờ 3 bậc trong từng loại phòng: `firstHourPrice` (giờ đầu), `secondHourPrice` (giờ thứ 2), `additionalHourPrice` (đơn giá cố định cho mỗi giờ từ giờ thứ 3 trở đi).
  - Bổ sung chế độ **"Đặt phòng theo giờ"** ngay trên form đặt phòng & chi tiết đơn với tính tiền tự động theo công thức 3 bậc và cho phép sửa tay tổng tiền thỏa thuận.
- **Chuẩn hóa Date Picker & Hiển thị ngày Việt Nam `dd/mm/YYYY` (`src/components/DateInputVN.tsx`):**
  - Tạo component `DateInputVN` hiển thị nhất quán `dd/mm/YYYY` trên 100% trình duyệt/hệ điều hành (thay thế hoàn toàn hiển thị `mm/dd/yyyy` mặc định).
- **Hiển thị nổi bật Tổng số ngày / số đêm ở:** Tự động tính và hiển thị trực quan (VD: `3 đêm / 3 ngày` hoặc `3 giờ`) ngay khi chọn ngày Check-in / Check-out trên biểu mẫu đặt phòng, đặt đoàn và tìm phòng trống.
- **Phương thức thanh toán "Công nợ OTA" (`ota_debt`):** Bổ sung vào mọi danh sách phương thức thanh toán, thống kê tách biệt Công nợ OTA chưa về trên Báo cáo Tài chính & Đối soát OTA mà không làm lệch quỹ tiền mặt tại quầy / Sổ bàn giao ca.
- **Huy hiệu tự động "Khách hàng thân quen":** Tra cứu khách cũ theo thời gian thực khi gõ Tên / SĐT / CCCD-Passport, bấm chọn điền tự động toàn bộ hồ sơ, tự đếm số lượt lưu trú hoàn tất và gắn huy hiệu **"Khách hàng thân quen"** từ lần quay lại thứ 2 trở lên trên Kho khách, Sơ đồ phòng, Danh sách đơn và Chi tiết đơn.
- **Quản lý Gói giá mặc định (`isDefault`) & Trạng thái "Ngừng sử dụng / Không sử dụng":**
  - Cho phép Thêm, Sửa, Xóa tự do các gói giá trong từng loại phòng và chọn 1 mức giá làm **Giá mặc định**.
  - Bổ sung công tắc chuyển trạng thái **Ngừng sử dụng / Không sử dụng** (`isActive: false`) cho Loại phòng, Phòng, và Kênh OTA / Nguồn đặt phòng để ẩn khỏi danh sách tạo đơn mới mà vẫn bảo toàn dữ liệu lịch sử.

### Changed
- **Đơn giản hóa giá cho Đơn OTA:** Lễ tân nhập trực tiếp số tiền thực tế khách sạn thu về vào bảng giá thông thường; làm gọn Sổ Đối soát OTA và Báo cáo P&L theo số tiền thực thu.
- **Đồng bộ định dạng `dd/mm/YYYY` & `HH:mm dd/mm/YYYY`:** Áp dụng thống nhất trên Sơ đồ phòng, Lịch Timeline, Bảng đơn, Biểu mẫu in/VietQR, Sổ quỹ, Nhật ký `audit_logs`, và toàn bộ tệp Excel/JSON sao lưu & khai báo ASM.

### Removed
- **Gỡ bỏ hoàn toàn Đăng nhập bằng Google Account (`GoogleAuthProvider`):** Loại bỏ nút và luồng đăng nhập Google trên `LoginScreen.tsx` và `firebase.ts`; chỉ sử dụng Username/Password cho nhân viên và Email/Password Firebase Auth cho duy nhất 1 tài khoản SuperAdmin gốc.
- **Gỡ bỏ hoàn toàn nút Xóa** trên danh mục **Loại phòng**, **Phòng**, và **Kênh OTA / Nguồn đặt phòng** nhằm bảo toàn 100% lịch sử đơn đặt phòng và báo cáo cũ.
- **Gỡ bỏ tính toán `% hoa hồng OTA`, `Giá bán Gross`, `Tiền hoa hồng`, `Net`** trên form đặt phòng OTA và biểu mẫu in.
- **Loại bỏ gói/phân hệ "Khách thuê tháng" riêng biệt:** Hợp nhất toàn bộ khách ở dài ngày (15, 30, 60+ ngày) vào quy trình đặt phòng theo ngày chung.

### Security
- Cập nhật và deploy [firestore.rules](./firestore.rules) tương thích mô hình 1 SuperAdmin gốc (`system_meta/bootstrap`) + `staff_users` Firestore:
  - Khóa cứng quyền ghi `system_config` (Gemini API Keys), cấu hình tổng `hotel_config` và thao tác dọn/xóa ảnh Base64 `guest_documents` cho duy nhất SuperAdmin gốc.
  - Chặn vĩnh viễn xóa cứng (`allow delete: if false;`) trên `room_types`, `rooms`, `form_templates`, `transactions` và chặn sửa/xóa trên `audit_logs`.
  - Cách ly lắng nghe `staff_users` trong `PmsContext.tsx`: nhân viên thường không thể đọc danh sách tài khoản của nhân viên khác.

---

## [1.0.0] - 2026-11-27

Bản phát hành hoàn chỉnh đầu tiên (**Giai đoạn 1 — Web App & PWA**) đã được biên dịch sạch lỗi và deploy chính thức lên Firebase Hosting tại **https://likefamilypms.web.app** (project `likefamilypms`).

### Added
- **Nền tảng Web App & Hạ tầng Firebase:** React 18 + TypeScript + Vite 6 + Tailwind CSS v4 + `vite-plugin-pwa`, Firebase Auth, Cloud Firestore `persistentLocalCache` đa tab.
- **Quản lý Phòng, Tầng & Đa gói giá:** Cấu hình Tầng, Loại phòng, đa gói giá (`priceTiers`), khởi tạo nhanh 16 phòng mẫu Like Family Hotel, Sơ đồ phòng trực quan (`RoomGridView.tsx`).
- **Lịch Đặt Phòng Timeline Calendar Liên Tục (`TimelineCalendarView.tsx`):** Cuộn ngang vô tận qua các tháng, zoom `14/30/60` ngày, hàng tổng hợp phòng trống & `%` lấp đầy, kéo chọn ô trống đặt phòng, kéo thả đổi phòng, gia hạn `+1đ`.
- **Tìm Kiếm Phòng Trống Thông Minh (`AvailabilityFinder.tsx`):** Tra cứu nhiều loại phòng + số lượng, đánh giá Đủ/Thiếu, tích chọn tạo đơn lẻ/đoàn 1 chạm.
- **Nghiệp vụ Lễ tân Chuyên sâu:** Bộ chỉnh giá 4 công cụ đồng bộ (`PricingEditor.tsx`), Đặt phòng Lẻ/Đoàn lệch ngày/Check-in hàng loạt, Split-Stay Chain, Ghép phòng (gộp hóa đơn & dồn khách), Trả phòng sớm, Dịch vụ & Phụ thu giờ.
- **Đa Khách Lưu Trú, AI OCR 3 Ảnh & Khai Báo ASM:** Lưu không giới hạn khách/phòng, 2 ảnh CCCD / 3 ảnh khách nước ngoài (Hộ chiếu, Visa, Dấu nhập cảnh ưu tiên lấy hạn), Gemini Vision 4-Layer Model Resolver + xoay vòng key + Zero Mock, cảnh báo quá hạn lưu trú & xuất Excel ASM.
- **Biểu Mẫu Giao Dịch, VietQR & Form Customizer (Web App):** 3 mẫu phiếu song ngữ Việt–Anh kèm VietQR động, xuất PNG/PDF, trình tùy chỉnh trường trên Web desktop.
- **Universal Undo, Tài Chính P&L, Bảo Trì, Nhân Viên & Sao Lưu:** Hoàn tác 15 giây + lý do ghi `audit_logs`, Báo cáo P&L đa chiều (Occupancy, ADR, RevPAR), Sổ Thu-Chi, Bàn giao ca, Nhật ký bảo trì phòng, Dọn ảnh Base64 cũ & 1-Click Full Backup Excel/JSON.

### Changed
- **Hạ tầng lưu trữ 0đ (không dùng Firebase Cloud Storage):** Chuyển toàn bộ lưu trữ ảnh giấy tờ sang nén HTML5 Canvas (`<= 800px`, JPEG `0.65`, ~40–80KB/ảnh) lưu Base64 tách riêng trong collection `guest_documents`.
- **Chuẩn hóa mốc ngày lưu trú:** Sử dụng chuỗi ISO `YYYY-MM-DD` cho `checkIn`, `checkOut`, `dailyRates`.
- **Gemini Model Resolver 4 lớp:** Tự động dò model khả dụng qua `/v1beta/models` chống lỗi 404.

### Security
- Deploy `firestore.rules` thay thế quy tắc khóa mặc định, áp dụng bảo vệ `transactions` không xóa cứng và `audit_logs` bất biến.

### Fixed
- Sửa lỗi TypeScript `TS2322` kiểu `LucideIcon` trong `src/App.tsx`, `TS2345` `UpdateData<DocumentData>` trong `src/lib/pmsActions.ts`, và bổ sung `src/vite-env.d.ts`.
