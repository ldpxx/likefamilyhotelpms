# 06 — KIỂM TOÁN PHÂN TÍCH TÀI CHÍNH (`transactions`, `revenueMetrics.ts` & `monthly_summaries`)

- **Phạm vi:** `src/lib/revenueMetrics.ts`, `src/lib/postStayActions.ts`, `src/lib/cancellationActions.ts`, `src/components/FinanceReportsView.tsx`, `firestore.rules:232-258`
- **Trạng thái:** `[Đã xác minh bằng mã nguồn]` & `[Đã đo bằng dữ liệu thực tế]`

---

## 1. Kiểm Toán Sổ Cái Bất Biến (`transactions`) & Quy Tắc Kế Toán

- **Tính bất biến (Immutable Ledger):** `[Đã xác minh bằng mã nguồn]`
  - Tại `firestore.rules:235-239`, collection `transactions` khóa cứng `allow update, delete: if false;` và ép kiểm tra kỳ mở `isPeriodOpenForDate(request.resource.data.date)` (so với `hotel_config/main.accountingLockDate = '2026-10-31'`).
  - Các nghiệp vụ điều chỉnh đều tạo bút toán đối ứng thay vì sửa bản ghi gốc:
    - **Hoàn tác / Hủy (`reversal`):** `voidTransactionWithUndo` (`pmsActions.ts:2754`) tạo bút toán đảo chiều hoặc dùng `post_checkout_adjustments` (`postStayActions.ts:687`).
    - **Đổi phương thức thanh toán (`reclassification`):** `reclassifyPaymentMethod` (`postStayActions.ts:327`) tạo cặp `reclassification_out` (`-X`) và `reclassification_in` (`+X`) triệt tiêu nhau khi tính tổng thực thu (`computeNetGuestPaidFromTransactions` trong `src/lib/utils.ts`).
    - **Điều chỉnh OTA sau đối soát:** `ota_adjustments` (`postStayActions.ts:826`) khóa cứng `allow delete: if false;` tại `firestore.rules:251`.
- **Single Source of Truth (`src/lib/revenueMetrics.ts`):** `[Đã xác minh bằng mã nguồn]`
  - Phân bổ doanh thu phòng theo từng đêm trong `dailyRates` (`getRoomRevenueInRange`).
  - Phân bổ doanh thu dịch vụ theo `businessDate` bất biến (`resolveServiceBusinessDate`, không phụ thuộc ngày check-in/check-out — `BUG-01`).
  - Đối chiếu năm 2026 thực tế trên Production (`01_GOLIVE_HANDOVER_REPORT.md:59-68`): Tổng 12 tháng lẻ T01–T12 = Cả năm 2026 (**`878.261.389đ`**, **`0đ` lệch**). `[Đã đo bằng dữ liệu thực tế]`

---

## 2. Vấn Đề Hiệu Năng Khi Dữ Liệu Lớn & Thiết Kế `monthly_summaries` (M3)

### Phát hiện F-01: Báo cáo P&L năm & biểu đồ 12 tháng đang tính lại từ toàn bộ `bookings` + `transactions` trên Client
- **Vị trí:** `src/components/FinanceReportsView.tsx`, `src/components/DashboardView.tsx:141-195`
- **Hiện trạng:** Để vẽ biểu đồ 12 tháng hoặc tính P&L cả năm, client đang lặp qua toàn bộ `962` bookings (`2.930+` đêm `dailyRates`), `841` transactions, `post_checkout_adjustments` và `ota_adjustments`.
- **Vấn đề:** Khi tách Hot State ở M1 (chỉ tải đơn đang ở/sắp đến/7 ngày gần nhất), client **không còn sẵn 962+ đơn cũ trong RAM**. Nếu mỗi lần mở Dashboard hoặc Báo cáo Tài chính lại `getDocs` cả năm thì sẽ tốn hàng nghìn Firestore Reads/ngày.
- **Mức độ ưu tiên:** **P0 (Bắt buộc cho M1–M3)**
- **Phân nhóm ngân sách:** **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)**
- **Phương án xử lý (`monthly_summaries` Hybrid Spark Design):** `[Đề xuất kiến trúc]`
  - Tạo collection `monthly_summaries/{YYYY-MM}` (chỉ **12 documents/năm**, ~`1–2 KB/doc`), lưu tổng hợp theo tháng khớp 100% các nhóm chỉ tiêu của `revenueMetrics.ts`:
    - `roomRevenue`, `soldNights`, `hourlyCount`, `serviceRevenueByGroup` (`food`, `drink`, `service`, `surcharge`), `forfeitedFeeRevenue`, `cashIn`, `bankIn`, `cardIn`, `expenseOut`, `otaSettledAmount`.
    - Trường chống ghi trùng / truy vết: `lastProcessedTxIds` hoặc `reconciledAt`, `checksum`, `version`.
  - **Cơ chế cập nhật 2 lớp (0đ không cần Cloud Functions):**
    1. **Cập nhật nhanh tăng dần (Incremental Update):** Khi phát sinh giao dịch hoặc check-out mới trong tháng mở sổ, cập nhật cộng dồn vào `monthly_summaries/{YYYY-MM}` trong cùng `writeBatch` / `runTransaction` (có kiểm tra `idempotency` hoặc đánh dấu `appliedSummaryKey`).
    2. **Đối soát & Tái tạo chuẩn xác theo kỳ (Authoritative Rebuild):** Cung cấp nút **"Đối soát & Tái tạo tổng hợp tháng"** cho Owner/SuperAdmin (hoặc tự động khi chốt khóa sổ tháng): đọc `bookings` + `transactions` **duy nhất của tháng đó** (`where('date', '>=', 'YYYY-MM-01')`, `<= 'YYYY-MM-31'`) và tính lại bằng chính `revenueMetrics.ts`, bảo đảm **`0đ` lệch** với sổ cái gốc.
- **Rủi ro:** Cập nhật tăng dần ở phía client có thể lệch nhẹ nếu 2 thiết bị ghi đồng thời không qua transaction hoặc hủy/sửa đơn vắt qua 2 tháng. Việc chạy tái tạo theo tháng bằng `revenueMetrics.ts` khi đối soát sẽ triệt tiêu hoàn toàn rủi ro này.
- **Cách kiểm thử:** Chạy đối soát `monthly_summaries` năm 2026 trên Emulator và xác nhận tổng 12 doc khớp chính xác từng đồng với **`878.261.389đ`** doanh thu và **`66.442.512đ`** chi phí.
