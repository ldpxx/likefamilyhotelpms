# BÁO CÁO NGHIỆM THU MILESTONE 2 — RELEASE GATE REPORT (`M2.0` → `M2.7`)

- **Nhánh phát triển:** `feat/m2-server-pagination-search` (tách từ commit `2b73e0d`)
- **Chế độ kiểm thử:** **Emulator-Only** (`127.0.0.1:8080` & `127.0.0.1:9099`) — **KHÔNG** ghi/deploy Production.
- **Trạng thái hiện tại:** **PASS 10/10 TIÊU CHÍ TRÊN EMULATOR — READY FOR RELEASE GATE REVIEW (Chưa đụng Production).**

---

## CHẶNG M2.0 — XÁC MINH BACKUP & CÔ LẬP EMULATOR

- **Xác minh SHA-256 (`backups/prod_snapshot_2026-12-03/manifest.json`):** `coreOk: true`, `mediaOk: true`, `totalDocuments: 3,057` (`mediaParts: 1`).
- **Restore Emulator (`127.0.0.1`):** `RESTORE_COMPLETE (emulator): restored 3059 documents` (`3,057` tài liệu gốc + `2` tài khoản auth QA trên Emulator). Không có kết nối ghi nào tới Production `likefamilypms`.

---

## CHẶNG M2.1 — KIỂM TOÁN MÃ NGUỒN PHÂN TRANG & SCHEMA THẬT SAU M1

1. **Tình trạng phân trang hiện tại (`usePagination` + `PaginationBar.tsx`):**
   - `BookingsAndGroupsView.tsx` (Đơn đặt phòng, Khách đoàn, Hồ sơ khách), `FinanceReportsView.tsx` (Sổ quỹ Thu-Chi), `OtaReconciliationView.tsx` (Đối soát OTA) và `StaffAndAuditView.tsx` (Nhật ký hệ thống) đều đang dùng phân trang client-side (`items.slice(...)`) trên mảng đã tải về RAM.
   - Sau M1, các hàm `ensure*Loaded` đang giới hạn cứng `limit(500)` (hoặc `limit(250)` cho `audit_logs`), nên các bản ghi cũ hơn thứ tự `500` chưa xem/lật trang được ở quy mô `10.000+` bản ghi.
2. **Bảo toàn luồng `transactions` trong `BookingDetailModal.tsx`:**
   - `BookingDetailModal.tsx:355-361` lọc `transactions` theo `siblingIdSet`. Nếu `FinanceReportsView` chuyển sang phân trang `transactions` theo khoảng ngày, một đơn cũ (ví dụ năm 2024) mở từ kết quả tìm kiếm sẽ thiếu giao dịch nếu không truy vấn riêng theo `bookingId`.
   - **Giải pháp M2:** Bổ sung hàm `loadTransactionsForBookings(bookingIds)` trong `PmsContext.tsx` gọi `getDocs(query(collection(db, 'transactions'), where('bookingId', 'in', chunk)))` khi mở `BookingDetailModal.tsx` để bảo đảm đủ 100% phiếu thu/chi của đơn đó.
3. **Đối chiếu Schema `otaSettlementStatus` & `firestore.rules`:**
   - Trong `src/types/pms.ts:405`, `otaSettlementStatus` nhận các giá trị `'not_applicable' | 'unsettled' | 'pending_ota' | 'settled'`. Truy vấn OTA chưa đối soát phải dùng `where('otaSettlementStatus', 'in', ['unsettled', 'pending_ota'])`.
   - Trong `firestore.rules:178-192`, cả `bookings` và `guests` đều chỉ kiểm tra `isActiveStaff()` (không dùng `hasOnly(...)` khóa danh sách trường), do đó việc bổ sung mảng `searchTokens?: string[]` tương thích 100% với `firestore.rules` hiện hành.
4. **Bảo toàn P&L 2026 (`878.261.389đ`):**
   - Sổ quỹ Thu-Chi (`FinanceReportsView.tsx` Tab `cashbook`) phân trang `transactions` theo khoảng ngày trên server (`limit(30)` + `startAfter`), trong khi phần tổng hợp P&L/KPI theo kỳ tiếp tục dùng truy vấn theo khoảng ngày (cho tới khi M3 bổ sung `monthly_summaries`) để không làm sai lệch số liệu `revenueMetrics.ts`.

---

## CHẶNG M2.2 — HOOK `useFirestoreCursorPagination` & `ServerCursorPaginationBar`

- **`src/hooks/useFirestoreCursorPagination.ts`:** Triển khai cursor stack (`pageCursors`), truy vấn `limit(pageSize + 1)` + `startAfter(cursor)` để xác định chính xác `hasNextPage`, cache RAM theo `(filterHash, pageSize, page)`, cung cấp `goNext`, `goPrev`, `goFirst`, `setPageSize`, `refresh`, `invalidateCache`, và bắt lỗi thiếu composite index (`isIndexError`).
- **`src/components/PaginationBar.tsx`:** Bổ sung `ServerCursorPaginationBar` (hiển thị trang hiện tại, số dòng/trang `20/25/30/50`, nút `Trang trước` / `Trang sau`, badge trạng thái đang tải).

---

## CHẶNG M2.3 — CHUYỂN ĐỔI 6 DANH SÁCH DÀI SANG SERVER-SIDE CURSOR PAGINATION

1. **`BookingsAndGroupsView.tsx` (3 danh sách):**
   - `bookings` (`bookingsServerPag`, `limit(25)`): lọc server-side theo `status`, `source`, `roomNumber`, `depositResolutionStatus`, `searchTokens`, sắp xếp theo `createdAt` / `checkIn` / `checkOut`.
   - `booking_groups` (`groupsServerPag`, `limit(20)`): lọc theo cursor + nạp `bookings` của từng trang bằng `where('groupId', 'in', chunk)`.
   - `guests` (`guestsServerPag`, `limit(25)`): lọc server-side theo `nationality`, `customerGroupId`, `searchTokens`.
2. **`FinanceReportsView.tsx` (Sổ Quỹ Thu – Chi):**
   - `cashbookPag` (`limit(30)`): `where('date', '>=', fromDate)`, `where('date', '<=', toDate)`, tùy chọn `where('method', '==', method)`, `orderBy('date', 'desc')`.
3. **`OtaReconciliationView.tsx` (Lịch sử lô đối soát OTA):**
   - `otaBatchesPag` (`limit(20)`): `orderBy('createdAt', 'desc')`.
4. **`StaffAndAuditView.tsx` (Nhật ký thao tác & Hoàn tác — Toàn bộ hoạt động):**
   - `auditLogsServerPag` (`limit(25)`): `orderBy('timestamp', 'desc')`, gỡ bỏ giới hạn cứng 250 bản ghi.
5. **Bảo toàn `BookingDetailModal.tsx`:**
   - Gọi `loadTransactionsForBookings(bookingIds)` trong `PmsContext.tsx` để tải đầy đủ giao dịch lịch sử của từng đơn (kể cả đơn 2024–2025) khi mở chi tiết.

---

## CHẶNG M2.4 — `searchTokens` & SCRIPT BACKFILL AN TOÀN

- **`src/lib/searchTokens.ts`:** Tạo `8–24` token chuẩn hóa không dấu cho `bookings` (mã đơn `lik00842`, hậu tố số, số phòng `202`/`p202`/`p.202`, họ tên không dấu, SĐT + 4 số cuối, CCCD, mã OTA, tên đoàn) và `6–20` token cho `guests`. Tuyệt đối không tạo n-gram để tránh phình index.
- **`src/lib/pmsActions.ts`:** Tự động ghi `searchTokens` khi tạo/sửa `guests` và `bookings` (`upsertGuestProfile`, `createBooking`, `createGroupBooking`, `updateBookingGeneralInfo`, `saveBookingOccupants`).
- **`scripts/backfill_search_tokens.mjs`:** Mặc định `--dry-run`; chỉ ghi lên Emulator khi truyền `--target=emulator --confirm=true`; khóa cứng Production (chỉ mở khi có `--target=production --confirm-backfill=2026-12-03`, **không chạy trong M2**).

---

## CHẶNG M2.5 — COMPOSITE INDEXES (`firestore.indexes.json`)

- Đã bổ sung **12 Composite Indexes** mới (cùng 2 index sẵn có = **14 indexes**):
  - `bookings`: `searchTokens + createdAt`, `status + createdAt`, `source + createdAt`, `roomNumber + createdAt`, `status + source + createdAt`, `depositResolutionStatus + createdAt`, `status + checkIn (DESC)`, `status + checkOut (DESC)`.
  - `guests`: `searchTokens + updatedAt`, `nationality + updatedAt`, `customerGroupId + updatedAt`.
  - `transactions`: `method + date (DESC)`.

---

## CHẶNG M2.6 — KIỂM THỬ TẢI LỚN & E2E TRÊN EMULATOR (`127.0.0.1`)

- **Dữ liệu kiểm thử (`scripts/qa_m2_pagination_search_emulator.mjs`):** Restore `prod_snapshot_2026-12-03` (`3,059` docs) + seed `+10,000` bookings (`10,962` tổng), `+15,000` transactions (`15,850` tổng), `+5,000` guests (`5,580` tổng), `+300` guest_documents (`302` tổng) + backfill `searchTokens` trên Emulator (`10,962` bookings, `5,580` guests).
- **Kết quả đo Firestore Reads & Tính toàn vẹn:**
  - Cold-start Reads: **`101` reads** (mục tiêu `< 120` reads).
  - Hydration Desktop sau đăng nhập: **`868 ms`**.
  - Phân trang từng trang: `bookings` Trang 1 = **`26` reads**, Trang 2 = **`26` reads**; `guests` = **`26` reads**; `booking_groups` = **`21` reads**; `cashbook` = **`31` reads**; `ota_payout_batches` = **`4` reads**; `audit_logs` = **`26` reads**.
  - Tìm kiếm `searchTokens` (`array-contains`): `lik00842` (`1` hit), `daria` (`1` hit), `loadcm2406` (`1` hit), lọc `status+source` (`26` hits), `transactions method+date` (`31` hits) — **0 lỗi thiếu Index**.
  - Đối chiếu dòng tiền thực tế với `manifest.json`: Thu thực tế **`712.928.181đ`** (chênh lệch **`0đ`**), Chi thực tế **`66.462.512đ`** (chênh lệch **`0đ`**).
- **Kết quả Playwright E2E (Desktop `1440×900` & Mobile `390×844`):**
  - Tạo đơn mới `Khách M2 QA Test`, mở Trang 1 → bấm `Trang sau` → Trang 2, tìm `LIK00842`, mở `BookingDetailModal` nạp lịch sử giao dịch, tìm `daria` trên tab Khách hàng, kiểm tra cursor pagination tại `Sổ Quỹ Thu – Chi`, `Đối soát OTA`, `Nhật ký thao tác → Tất cả hoạt động`: **PASS 100%**.
  - Mobile `390×844` tràn ngang: **`0 px`**.
  - Console Errors: **`0`**, Page Errors: **`0`**.
  - `npx tsc -b` & `npm run build`: **0 lỗi** (`5.79s`).

---

## CHẶNG M2.7 — BẢNG ĐỐI CHIẾU 10 TIÊU CHÍ RELEASE GATE (EMULATOR-ONLY)

| # | Tiêu chí Release Gate | Mục tiêu | Kết quả đo thực tế (Emulator) | Trạng thái |
|---|---|---|---|---|
| 1 | Cold-start Reads trên dữ liệu 11.000+ đơn | `< 120` reads | `101` reads (`868 ms`) | **PASS** |
| 2 | Cursor Pagination 6 danh sách dài | `<= pageSize + 1` reads/trang | `26` / `21` / `31` / `4` / `26` reads | **PASS** |
| 3 | Không tải full collection khi mở tab phụ | Server-side cursor + `limit` | Đã xác minh trên cả 6 danh sách | **PASS** |
| 4 | Tìm kiếm `searchTokens` chính xác (không n-gram) | `array-contains` 8–24 tokens | `lik00842`, `daria`, `loadcm2406` đều trúng | **PASS** |
| 5 | Composite Indexes đầy đủ, 0 lỗi thiếu index | 14 indexes hoạt động trên Emulator | 0 lỗi index trên tất cả tổ hợp lọc | **PASS** |
| 6 | Chi tiết đơn cũ đủ 100% lịch sử thanh toán | `loadTransactionsForBookings` | Mở `LIK00842` tải đủ giao dịch | **PASS** |
| 7 | Toàn vẹn tài chính vs `manifest.json` | Chênh lệch `0đ` | Inflow `0đ`, Outflow `0đ` | **PASS** |
| 8 | Responsive Desktop `1440×900` & Mobile `390×844` | `0px` tràn ngang | `0px` tràn ngang | **PASS** |
| 9 | Độ ổn định Runtime & Build | `0` console/page error, build sạch | `0` lỗi console/page, `tsc` + `vite build` 0 lỗi | **PASS** |
| 10 | An toàn Production (Emulator-Only Gate) | 0 ghi/backfill/deploy Production | Chỉ chạy trên Emulator `127.0.0.1` | **PASS** |

---

## CỔNG DỪNG CUỐI M2 — CHỜ PHÊ DUYỆT TỪ CHỦ DỰ ÁN

- Nhánh `feat/m2-server-pagination-search` đã sẵn sàng nghiệm thu trên Emulator.
- **Chưa** chạy backfill `searchTokens` trên Production, **chưa** deploy `firestore.indexes.json` hay Hosting lên Production.
- Vui lòng phản hồi để phê duyệt bước tiếp theo (deploy M2 hoặc chuyển sang M3).
