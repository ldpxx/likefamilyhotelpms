# Payment Group QA Fixtures (`v2.2.3`)

- **Nguồn trích xuất:** `backups/pre_m2_m4_release_2026-12-03/core_data.json` (0 reads Production).
- **Thời điểm trích xuất & ẩn danh hóa:** 2026-12-03T18:31:48.796Z
- **Số lượng document:**
  - `lik00848.json`: `1` booking_group, `4` bookings (`P.202`, `P.302`, `P.304`, `P.502`), `1` transaction (`gh_tx_in_0008`).
  - `edge_cases.json`: 5 nhóm kịch bản đại diện (`duplicateTxId`, `refundAndReversal`, `reclassificationAndVoid`, `otaDebtAndDeskMix`, `postCheckoutAdjustmentAndLockedPeriod <= 2026-10-31`).
- **Các trường đã ẩn danh:** `primaryGuestName`, `leaderName`, `primaryGuestPhone`, `leaderPhone`, `guestEmail`, `primaryGuestIdNumber`, `occupants[].fullName/idNumber/phone`, `createdByName`, `note`.
- **Các trường giữ nguyên 100%:** `id`, `groupId`, `bookingId`, `bookingCode`, `roomNumber`, ngày tháng (`checkIn`, `checkOut`, `date`) và toàn bộ số tiền tài chính.
- **Cách tái tạo:** Chạy `node scripts/extract_payment_group_fixtures.mjs` từ thư mục gốc dự án.
