# BÁO CÁO NGHIỆM THU MILESTONE 3 — `monthly_summaries` & ĐỐI SOÁT P&L (`Emulator-Only`)

- **Nhánh phát triển:** `feat/m3-monthly-summaries` (tách trực tiếp từ `feat/m2-server-pagination-search`)
- **Chế độ kiểm thử:** **100% Emulator-Only (`127.0.0.1:8080` & `127.0.0.1:9099`)** — **KHÔNG** merge `main`, **KHÔNG** backfill, **KHÔNG** deploy Hosting / Rules / Indexes lên Production `likefamilypms`.
- **Trạng thái hiện tại:** **ALL_M3_TESTS_PASSED — READY FOR RELEASE GATE REVIEW.**

---

## 1. Kiến trúc `monthly_summaries` & Sổ Chống Ghi Trùng Độc Lập (`src/lib/monthlySummaries.ts`)

1. **`monthly_summaries/{YYYY-MM}` (gọn nhẹ `759–831 bytes/doc`, tối đa `831 bytes`):**
   - Lưu đầy đủ các nhóm chỉ tiêu khớp 100% với `src/lib/revenueMetrics.ts`: `revenue` (`room`, `servicesByGroup: { food, drink, service, surcharge }`, `surcharges`, `cancellationFees`, `total`), `expenses` (`operating`, `maintenance`, `other`, `total`), `occupancy` (`soldNights`, `hourlyCount`, `availableNights`, `occupancyRate`, `adr`, `revpar`), `cashFlow` (`cashIn`, `bankIn`, `cardIn`, `cashOut`, `bankOut`, `netCashFlow`), `ota` (`receivable`, `settled`, `adjustments`), `reconciliation` (`status: 'reconciled' | 'incremental'`, `sourceBookingCount`, `sourceTxCount`, `lastRebuiltAt`, `lastRebuiltBy`, `checksum`).
   - **Tuyệt đối không lưu mảng `idempotencyKeys` bên trong `monthly_summaries/{YYYY-MM}`** (`hasIdempotencyArray: false`).

2. **Sổ Chống Ghi Trùng Độc Lập (`monthly_summary_events/{eventKey}`):**
   - Sử dụng `runTransaction()` đọc `monthly_summary_events/{eventKey}` trước khi cập nhật `monthly_summaries/{YYYY-MM}`.
   - Nếu `eventKey` đã tồn tại → bỏ qua ngay (`duplicate_event`, chống cộng đúp 100%).
   - Bảo vệ khóa sổ kế toán (`accountingLockDate = '2026-10-31'`): mọi ghi tăng dần cho ngày `<= accountingLockDate` bị chặn (`locked_period`), chỉ tái tạo qua quy trình Đối soát Lớp 2.

---

## 2. Cơ chế 2 Lớp & Tích hợp UI (`FinanceReportsView.tsx`)

- **Lớp 1 (Incremental Update):** Tích hợp vào `pmsActions.ts` (`recordTransaction`, `createOtaPayoutBatch`, `createRoomMaintenance`), `postStayActions.ts` (`recordPostCheckoutAdjustment`, `createOtaPostReconciledAdjustment`), `cancellationActions.ts` (`resolvePendingDeposit`).
- **Lớp 2 (Reconcile & Rebuild):** `rebuildMonthlySummary`, `rebuildMonthsBatch`, `rebuildYearSummaries` đọc 1 lần theo cửa sổ tháng và tính lại toàn bộ chỉ tiêu qua `getRoomRevenueInRange()` (`revenueMetrics.ts` — Single Source of Truth).
- **UI `Báo cáo 12 tháng` (`FinanceReportsView.tsx`):** Tải `monthly_summaries` (`~12` reads cho cả năm thay vì quét 10.962+ bookings & 15.850+ transactions), hiển thị badge `Đã đối soát` / `Tăng dần` và nút **Đối soát** cho Chủ khách sạn / SuperAdmin.

---

## 3. Kết quả kiểm thử tải lớn & E2E trên Emulator (`qa_m3_monthly_summaries_emulator.mjs`)

- **Dữ liệu kiểm thử:** Restore `prod_snapshot_2026-12-03` (`3,059` docs) + seed `10,962` bookings, `15,850` transactions, `5,580` guests, `302` guest_documents.
- **Tái tạo 12 tháng 2026 (`rebuild_monthly_summaries.mjs`):** `12` docs `monthly_summaries/2026-01..2026-12`, kích thước tối đa **`831 bytes`**, `hasIdempotencyArray: false`.
- **Kiểm thử Chống ghi trùng & Khóa sổ:**
  - Sự kiện mới `tx_qa_m3_idem_1` (`2026-12-03`, `+500.000đ`): `applied: true`.
  - Gửi lại cùng `tx_qa_m3_idem_1`: `applied: false, reason: 'duplicate_event'`, tổng biến động `cashInDeltaObserved === 500.000đ` (0 cộng đúp).
  - Gửi vào kỳ khóa sổ `2026-10-15` (`<= 2026-10-31`): `applied: false, reason: 'locked_period'`.
- **Playwright Desktop `1440×900` & Mobile `390×844`:**
  - `Báo cáo 12 tháng` hiển thị đúng 11 badge `Đã đối soát` + 1 badge `Tăng dần` (`12/2026`), bấm nút **Đối soát** tái tạo thành công 12/12 tháng (`rebuildBtnWorked: true`).
  - `mobileOverflowPx: 0`, `consoleErrorsCount: 0`, `pageErrorsCount: 0`.
  - `npx tsc -b` & `npm run build`: **PASS (0 lỗi)**.
