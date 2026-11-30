# Session Checkpoint — Like Family PMS (`v2.2.2`)

- **Timestamp:** `2026-11-28 12:15 (UTC+7)`
- **Active Branch:** `fix/v2.2.2` (GitHub: `ldpxx/likefamilyhotelpms`, HEAD: `79757d881b463c47b39dbbc2f992ad2c4601d725`)
- **Production URL:** `https://likefamilypms.web.app` (Firebase Project: `likefamilypms`, 0đ Spark — LIVE with real 2026 GoHost operational data, `accountingLockDate: '2026-10-31'`)
- **Status:** Clean stop after 60-minute Telegram Remote Bridge timeout (`[TIMEOUT]`). All 5 post-Go-Live Telegram upgrades are 100% implemented, Playwright-verified (Desktop `1440×900` & Mobile `390×844` on Local Emulator), deployed live, documented in `Progress.md` & `changelog.md`, and pushed to `fix/v2.2.2`.

## Completed in This Session (All Live on Production & Pushed to `fix/v2.2.2`)
1. **Image Upload & Multi-Photo Compression (`d0475826fd`):**
   - Removed forced `capture="environment"` lock on primary file inputs; split each slot in `OccupantOcrPanel.tsx` into side-by-side **Chọn ảnh / Chọn từ máy** (`accept="image/*"`, no `capture`) + **Chụp ảnh / Chụp lại** (`capture="environment"`), added **Chọn nhiều ảnh (`multiple`)**, upgraded `compressDocumentImage()` (`1280px`, JPEG `0.78`, strictly `< 150 KB/image`), standardized Logo upload in `SettingsAndAdminView.tsx` (`accept="image/*,.png,.jpg,.jpeg,.webp,.svg"`), ensured `e.target.value = ''` everywhere. Verified via `scripts/qa_image_upload_ux.mjs`.
2. **Searchable Country/Nationality Selector (`0853ad5b53`):**
   - Created `src/lib/countries.ts` (ISO-2, ISO-3 for ASM, 10 pinned priority countries `CN, RU, KR, VN, KZ, US, AU, JP, TW, HK` + full A–Z Vietnamese world list + `normalizeCountryCode()` for MRZ 3-letter codes from OCR) and `src/components/CountrySelect.tsx` (`>= 40px` rows, Mobile Bottom Sheet with Android Back support, Desktop auto-flip & right-edge alignment).
   - Wired across `OccupantOcrPanel.tsx`, `BookingCreateModal.tsx`, `BookingsAndGroupsView.tsx` (ASM & Guests tables + nationality filter + Guest edit modal), `geminiOcr.ts`, `pmsActions.ts`, and `backupExport.ts` (`MaQuocTich` + `MaQuocTichISO3`). Verified via `scripts/qa_country_select.mjs`.
3. **Guest CRM: `WALK_IN_DEFAULT` Consolidation & Manual `customer_groups` (`3074411c06`):**
   - Enforced single system profile `WALK_IN_DEFAULT` (`isSystemDefault: true`, undeletable in `firestore.rules`, pinned top of Guests table with `[Hệ thống]`) for all anonymous `"Khách lẻ"` bookings without phone/ID; added **"Gộp khách lẻ trùng"** 1-click merge button in `BookingsAndGroupsView.tsx` (preserving phone/ID-bearing guests).
   - Removed 100% of auto `"Khách hàng thân quen"` badging across all views & Excel exports; added `customer_groups` collection (5 defaults + **"Quản lý nhóm khách"** CRUD modal, inline row & modal assignment, colored badge only when manually assigned, and **"Tất cả nhóm khách"** filter). Deployed `firestore.rules` + Hosting. Verified via `scripts/qa_guest_crm_v222.mjs`.
4. **Tab "Khách đoàn" Filter Bar, Room Collapse & Pagination (`bfaf829465`):**
   - Added 5 status pills with live counts (default: **Đang ở & Sắp đến**), instant search (group code, name, leader, phone, room `P.202`), payment filter, `DateInputVN` range + Reset; smart sort (in-house → upcoming → history), collapse rooms `> 4` with **"Xem thêm X phòng..."**, and `10 / 20 / 50` pagination. Verified via `scripts/qa_groups_tab_v222.mjs`.
5. **Tab "Đơn đặt phòng" Sort & Multi-Filter Bar (`6023aac7e1`):**
   - Default sort **Đơn mới nhất** (`createdAt` DESC with numeric `bookingCode` fallback `LIK00852 → LIK00851...`) + 4 sort options; extended search (`P.202`, codes, guests, groups), Room / Rental Mode / Payment / 4-criteria Date Range + 3 quick chips (`Hôm nay`, `7 ngày qua`, `Tháng này`), count summary + Reset, and collapsible **Bộ lọc nâng cao** on Mobile. Verified via `scripts/qa_bookings_tab_v222.mjs`.
6. **Ultra-Dense GoHost-Style Mobile Calendar `< 768px` (`79757d881b`):**
   - Unified `48px` Mobile Top Bar (`[☰]` + `T11/2026 ▾` + Filter/Display Bottom Sheet + `+ Đặt phòng`), hid verbose mobile instructions, added `26px` sticky bottom legend bar; `56px` sticky room column, `46px` day columns, `44px` dual-line header (`28/11` / `T7·12tr`), `20px` group header, `34px` room rows (`15/15` rooms & `7–8` days visible on `390×844`), `26px` booking bars, continuous blue `1.5px` current-time indicator line with top dot, zero tap-to-create on empty cells. Verified via `scripts/qa_mobile_calendar_v222.mjs`.

## Guardrails & Reminders for Next Session
- **0đ Firebase Spark:** Never enable Billing/Blaze, Cloud Functions, Storage, or Google Sign-In.
- **Live Production Safety:** Always run automated/Playwright write tests strictly on **Firebase Local Emulator Suite** (`auth,firestore`), never polluting `likefamilypms`.
- **Optional One-Time Action for Owner on Production:** Click **"Gộp khách lẻ trùng"** once inside *Đơn, Đoàn & ASM → Hồ sơ Khách & ASM* to consolidate any legacy GoHost anonymous `"Khách lẻ"` records into `WALK_IN_DEFAULT`.
