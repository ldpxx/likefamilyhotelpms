# 11 — KIỂM TOÁN KHẢ NĂNG MỞ RỘNG DÀI HẠN & GIỚI HẠN KÍCH THƯỚC (H1: LONG-TERM SCALABILITY)

- **Mục tiêu:** Đánh giá nguy cơ chạm giới hạn cứng **1 MiB (1,048,576 bytes) / document** của Firestore và phân biệt 4 loại dung lượng trong vòng đời 3–5 năm.
- **Trạng thái:** `[Đã đo bằng dữ liệu thực tế]` (từ `backups/firestore_backup_pre_golive_2026-11-28.json`) & `[Đã xác minh bằng mã nguồn]`

---

## 1. Bảng Đo Kích Thước Document Hiện Tại (Min / Avg / P95 / Max)

| Collection | Số doc đo | Avg (Bytes) | P95 (Bytes) | Max (Bytes) | % so với ngưỡng 1 MiB (`1,048,576 B`) | Nguy cơ chạm 1 MiB |
|---|---:|---:|---:|---:|---:|---|
| `form_templates` | 3 | `90,630 B` | `270,359 B` | **`270,359 B`** | **25.78%** | **Cảnh báo nhẹ** — chứa `logoBase64` cũ; nên gỡ vì đã chuyển sang `hotel_config/main` |
| `hotel_config` | 1 | `32,314 B` | `32,314 B` | `32,314 B` | 3.08% | An toàn — `validHotelLogo()` chặn `< 150 KB` (`firestore.rules:96`) |
| `bookings` | 500 | `1,936 B` | `2,162 B` | **`2,258 B`** | 0.22% | Rất an toàn (~`5 KB` ngay cả với đơn 90 đêm + 10 dịch vụ) |
| `audit_logs` | 37 | `722 B` | `1,011 B` | `1,045 B` | 0.10% | An toàn — chỉ cần tránh lưu mảng `dailyRates` quá lớn nếu không cần |
| `ota_payout_batches` | 5 | `628 B` | `911 B` | `911 B` | 0.09% | **Cần theo dõi** nếu 1 lô OTA gộp > 1.000 `bookingIds` (~35–40 KB, vẫn xa 1 MiB) |
| `guests` | 260 | `497 B` | `531 B` | `544 B` | 0.05% | An toàn |
| `transactions` | 682 | `412 B` | `441 B` | `506 B` | 0.05% | An toàn |
| `booking_groups` | 14 | `435 B` | `448 B` | `448 B` | 0.04% | An toàn (mỗi đoàn tối đa 15 phòng tại Like Family) |
| `room_occupancy` | 86 | `294 B` | `416 B` | `416 B` | 0.04% | An toàn (chỉ lưu các khoảng active trên 1 phòng/1 ngày) |
| `guest_documents` | 0 (backup) | — | — | Tối đa lý thuyết ~**`600 KB`** (3 ảnh × `<150 KB` binary = ~`200 KB` Base64 string/ảnh) | **~57% / 1 MiB** | **Trung bình-Cao nếu nới giới hạn**; hiện bị khóa chặt bởi `MAX_DOCUMENT_STORAGE_BYTES = 150 KB` (`imageCompression.ts:7`) |

---

## 2. Phân Biệt Rõ 4 Loại Dung Lượng Khác Nhau `[Đã xác minh bằng mã nguồn]`

1. **Kích thước Document Firestore (Giới hạn cứng `1 MiB`):**
   - Bao gồm tên collection, ID document, tên các trường, kiểu dữ liệu + độ dài chuỗi UTF-8 (Data URL Base64 dài hơn file nhị phân gốc khoảng **+33% đến +37%**).
   - *Ví dụ:* 1 ảnh JPEG sau nén `140 KB` → chuỗi Data URL Base64 dài ~`190 KB`. Nếu 1 hồ sơ `guest_documents` có cả 3 mặt (Mặt trước + Mặt sau + Dấu nhập cảnh), tổng chuỗi ~`570 KB`, vẫn dưới `1 MiB` nhưng **chiếm ~57% trần**.
2. **Kích thước File JSON Backup:**
   - Khi dùng `JSON.stringify(bundle, null, 2)` (`backupExport.ts:199`), khoảng trắng thụt lề (`indent = 2`) làm tăng thêm **25–35% dung lượng** so với kích thước thô trên Firestore.
3. **Dung lượng Ảnh sau nén (`imageCompression.ts`):**
   - Là dung lượng nhị phân sau `estimateBase64Bytes()` (`maxWidth: 1280px`, JPEG `0.78`, ép `< 150 KB/ảnh`). Đây là mức nền để tính toán ngân sách lưu trữ `1 GiB` của Spark.
4. **Dung lượng Cache cục bộ (IndexedDB / WebView):**
   - Lưu bản sao dữ liệu đã tải + metadata index nội bộ của Firestore SDK (`persistentLocalCache`), thường lớn hơn **1.5×–2.5×** kích thước JSON thô do lưu cấu trúc chỉ mục B-tree của IndexedDB.

---

## 3. Đề Xuất Ngưỡng Cảnh Báo & Tách Trường (Không sửa schema ở M0)

- **Phân nhóm ngân sách:** **Nhóm 1 — Tối ưu ngay trên Firebase Spark (0đ)** (`[Đề xuất kiến trúc]`).
- **Ngưỡng cảnh báo đề xuất:**
  - Cảnh báo vàng khi `guest_documents` vượt **`650 KB`** (hoặc `> 3` ảnh/doc); chặn ghi ở UI nếu tổng chuỗi Base64 + metadata vượt **`850 KB`**.
  - Nếu về sau cần lưu >3 ảnh/khách (VD: nhiều visa gia hạn), tách mỗi ảnh thành 1 document `guest_documents` riêng thay vì nhét thêm mảng vào 1 doc.
  - Gỡ trường `logoBase64` cũ khỏi 3 doc `form_templates` (`270.4 KB` → `< 1 KB/doc`).
