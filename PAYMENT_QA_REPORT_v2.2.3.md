# Báo Cáo Nghiệm Thu Offline — Bản Vá Thanh Toán Khách Đoàn `v2.2.3` (`PAYMENT_QA_REPORT_v2.2.3.md`)

- **Phiên bản:** `v2.2.3` (Offline-First QA — **Chưa deploy Production**)
- **Ngày lập báo cáo:** `2026-12-04 01:36 (UTC+7)`
- **Môi trường thực thi:** 100% OFFLINE / LOCAL (`Node Unit & Fixture Test`, `Firebase Local Emulator Suite 127.0.0.1:8080/9099`, `Playwright Local`).

---

## 1. Nguyên Nhân Gốc Gây Lệch 3 Con Số Ở Đoàn `LIK00848`
Trong snapshot local (`backups/pre_m2_m4_release_2026-12-03/core_data.json`), đoàn `LIK00848` gồm 4 phòng (`P.202`, `P.302`, `P.304`, `P.502`) với tổng hóa đơn `16.480.128đ`:
- Các document `bookings` có trường cache `depositPaid = 250.000đ` ở cả 4 phòng nhưng **không có document `deposit` tương ứng** trong collection `transactions` (chỉ có 1 giao dịch `gh_tx_in_0008 = 1.000.000đ` gắn ở `P.502`).
- Ba màn hình trước đây tự tính theo 3 công thức khác nhau:
  1. **Tab Thanh toán (`utils.ts` `preservedDeposit`):** cộng thêm `b.depositPaid` (`250.000đ × 4 = 1.000.000đ`) vào `1.000.000đ` giao dịch → **`2.000.000đ`**.
  2. **Phiếu in (`PrintableFormModal.tsx`):** phòng không có tx (`202, 302, 304`) fallback sang `b.depositPaid` (`750.000đ`), phòng `502` lấy từ tx (`1.000.000đ`) → **`-1.750.000đ`**.
  3. **Lịch sử thu chi (`scopeTransactions`):** chỉ đọc `transactions` → **`+1.000.000đ`**.
- Ngoài ra `vietQrUrl` trong `BookingDetailModal.tsx` lấy `guestBalance` của 1 phòng thay vì `scopeTotalBalance` khi chọn `Cả đoàn`.

## 2. Nguồn Dữ Liệu QA & Cách Trích Xuất
- **Nguồn:** Trích xuất 100% từ snapshot local `backups/pre_m2_m4_release_2026-12-03/core_data.json` qua `scripts/extract_payment_group_fixtures.mjs`.
- **Thư mục fixture:** `tests/fixtures/payment-group/` (`lik00848.json`, `edge_cases.json`, `README.md`).
- **Số document:** `1` `booking_group`, `4` `bookings`, `1` `transaction` + `5` nhóm edge-case chuẩn hóa.

## 3. Ẩn Danh Hóa & Bảo Mật Dữ Liệu
- Đã ẩn danh toàn bộ PII (`primaryGuestName`, `leaderName`, `primaryGuestPhone`, `leaderPhone`, `guestEmail`, `primaryGuestIdNumber`, `occupants[].fullName/idNumber/phone`, `createdByName`, `note`) thành dữ liệu QA mẫu (`Khách QA Đoàn 848`, `0900000848`).
- Giữ nguyên 100% ID liên kết (`id`, `groupId`, `bookingId`), ngày tháng và toàn bộ giá trị tài chính.

## 4. Giải Pháp Kỹ Thuật (`1` Nguồn Sự Thật Duy Nhất)
- Xây dựng `deduplicateTransactions` & `calculateBookingPaymentSummary(bookings, allTransactions)` trong `src/lib/utils.ts`:
  - Khử trùng lặp tuyệt đối theo `tx.id` (tránh cộng đúp Hot State + On-Demand query).
  - Tính `paid`, `remaining = Math.max(0, totalAmount - otaReceivable - paid)`, `overpaid = Math.max(0, paid - (totalAmount - otaReceivable))` **thuần túy từ `transactions` thật**, không cộng dồn cache `booking.depositPaid` / `paidAmount`.
- Dùng chung `calculateBookingPaymentSummary` cho `BookingDetailModal.tsx` (Tab Chi tiết, Tab Thanh toán, mã `VietQR`) và `PrintableFormModal.tsx` (cả 3 biểu mẫu + `VietQR`).
- Đồng bộ cập nhật `paidAmount` trên `bookings` trong `recordTransaction`, `rebalanceGroupPayments` và `recordGroupTransaction` (`src/lib/pmsActions.ts`).

## 5. Kết Quả Unit Test & Integration Test (JSON Fixture — 0 Network)
- Script: `scripts/test_payment_summary_offline.mjs`
- Kết quả: **`ALL_OFFLINE_UNIT_INTEGRATION_TESTS_PASSED (7/7)`**:
  1. `LIK00848` fixture: `16.480.128đ` tổng, `1.000.000đ` đã trả, `15.480.128đ` còn thiếu (0 cộng đúp).
  2. Trùng lặp `tx.id`: khử trùng còn `1` giao dịch (`400.000đ`).
  3. `refund` + `reversal`: trừ đúng vào `paid` (`700.000đ`).
  4. `reclassification_in/out` + `voided_by_undo`: triệt tiêu `0đ` & bỏ qua giao dịch void (`500.000đ`).
  5. `OTA debt` + thu tại quầy: tách bạch công nợ OTA (`1.927.800đ`) và tiền tại quầy (`20.000đ`, còn thiếu `0đ`).
  6. `post_checkout_adjustment` & kỳ khóa sổ `<= 2026-10-31`: tính chính xác `150.000đ` còn thiếu.
  7. Phòng thu dư trong đoàn (`overpaid = 3.000.000đ`, `hasImbalance = true`) & đa phương thức.

## 6. Kết Quả Firebase Local Emulator & Playwright E2E (`127.0.0.1`)
- Script: `scripts/qa_v223_payment_group_emulator.mjs` (có khóa chặn `FIRESTORE_EMULATOR_HOST === '127.0.0.1:8080'`).
- Kết quả (`ALL_V223_PAYMENT_QA_PASSED`):
  - **Trước thu thêm (`LIK00848`):**
    - Tab Thanh toán: `16.480.128đ` tổng | `1.000.000đ` đã trả | `15.480.128đ` còn thiếu.
    - Nút mặc định: `Cả đoàn (15.480.128đ)`.
    - Phiếu thanh toán (`PrintableFormModal`): `16.480.128đ` tổng | `1.000.000đ` đã trả | `15.480.128đ` còn thiếu.
    - Mã `VietQR`: `amount=15480128` (`ND: THANH TOAN LIK00848`).
  - **Sau khi thu `5.480.000đ` qua nút `Cả đoàn`:**
    - Cập nhật tức thì không cần F5 trên Tab Thanh toán & Phiếu thanh toán: `16.480.128đ` tổng | `6.480.000đ` đã trả | `10.000.128đ` còn thiếu.
    - `monthly_summaries`: `bankInDelta = +5.480.000đ`, `cashOutDelta = 0đ` (`0` giao dịch `refund`).

## 7. Kiểm Tra Responsive Mobile & Desktop (Playwright Local)
- **Desktop (`1440×900`):** `QA_REPORTS/V223_PAYMENT_GROUP/desktop_lik00848_before.png`, `desktop_lik00848_after_5480k.png` — hiển thị rõ, `0` lỗi console/page.
- **Mobile (`390×844`):** `QA_REPORTS/V223_PAYMENT_GROUP/mobile_lik00848_payment.png` — **`mobileOverflowPx: 0`**, **`0` lỗi console/page**.

## 8. Kết Quả Build & TypeScript
- `npx tsc -b`: **PASS (`0` lỗi)**.
- `npm run build`: **PASS (`0` lỗi, `6.77s`)**.

## 9. Thống Kê Truy Vấn Production Đã Dùng
- **Số lượt đọc Production (`Reads`):** **`0`** (trích xuất 100% từ snapshot local `backups/pre_m2_m4_release_2026-12-03/core_data.json`).

## 10. Thống Kê Ghi Production Đã Thực Hiện
- **Số lượt ghi/sửa/xóa Production (`Writes`):** **`0`** (100% khóa trên Emulator `127.0.0.1`).
- **Deploy Hosting / Rules / Indexes:** **Chưa thực hiện**.

## 11. Cơ Chế Chặn Kết Nối Nhầm Production
- Mọi script tích hợp (`qa_v223_payment_group_emulator.mjs`) đều kiểm tra bắt buộc `process.env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8080'` ở dòng đầu tiên và kết nối tường minh tới `127.0.0.1:8080` / `9099` — nếu sai lập tức `process.exit(1)` không fallback sang Production.

## 12. Kế Hoạch Đối Chiếu Read-Only Trên Production (Khi Được Phê Duyệt)
1. Chạy script Read-Only giới hạn hẹp (chỉ đọc đúng 4 document `bookings` + query `transactions` của `LIK00848`, ~5–8 reads) để đối chiếu số liệu `transactions` thực tế trên Production.
2. Không chạy migration hàng loạt; chỉ khi Chủ dự án duyệt Deploy mới phát hành `dist/` lên Firebase Hosting.

## 13. Kế Hoạch Rollback An Toàn
- Bản vá `v2.2.3` chỉ thay đổi logic tính toán hiển thị ở client (`utils.ts`, `BookingDetailModal.tsx`, `PrintableFormModal.tsx`) và đồng bộ `paidAmount` khi phát sinh giao dịch mới (`pmsActions.ts`).
- Nếu cần rollback sau khi deploy sau này: chỉ cần `git revert` commit `v2.2.3` và deploy lại bản build trước đó (`0fb040f`) trên Firebase Hosting (không làm hỏng dữ liệu Firestore).
