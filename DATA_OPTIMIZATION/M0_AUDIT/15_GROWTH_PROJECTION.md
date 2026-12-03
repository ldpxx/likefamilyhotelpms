# 15 — DỰ BÁO TĂNG TRƯỞNG DỮ LIỆU 1 – 3 – 5 NĂM (H5: GROWTH PROJECTION)

- **Mục tiêu:** Phân biệt rạch ròi giữa **số liệu đo thực tế** và **số liệu dự báo** cho quy mô Like Family Hotel (`15 phòng`, ước tính vận hành ~`600` đơn/tháng theo định hướng tại `docs/phuong_an_toi_uu_data.md:4` — hoặc ~`1.000` đơn/năm theo tốc độ lịch sử GoHost 2026).

---

## 1. Số Liệu Nền Đo Thực Tế (`[Đã đo bằng dữ liệu thực tế]`)

- **Dữ liệu Production Go-Live (`28/11/2026`, nguồn `01_GOLIVE_HANDOVER_REPORT.md`):**
  - `bookings`: **`962`** (~11 tháng năm 2026) · kích thước Avg **`1,936 B`**
  - `booking_groups`: **`91`** · kích thước Avg **`435 B`**
  - `guests`: **`663`** · kích thước Avg **`497 B`**
  - `transactions`: **`841`** · kích thước Avg **`412 B`**
  - `room_occupancy`: **`432`** (active) · kích thước Avg **`294 B`**
  - `audit_logs`: **`38`** (sẽ tăng đều theo thao tác vận hành) · kích thước Avg **`722 B`**
  - `guest_documents`: chưa đo live sau Go-Live (`[Chưa thể xác minh]`); tối đa thiết kế `< 150 KB/ảnh`, trung bình thực tế ~`100 KB` nhị phân (~`135 KB` Base64 string) × 1.5 ảnh/hồ sơ ≈ **`200 KB/hồ sơ`**.

---

## 2. Bảng Dự Báo Quy Mô 1 Năm – 3 Năm – 5 Năm (`[Đề xuất kiến trúc]` — Số liệu dự báo)

Xét theo **2 kịch bản**:
- **Kịch bản Cơ sở (theo dữ liệu GoHost 2026):** ~`1.050` bookings/năm (~`90` đơn/tháng).
- **Kịch bản Cao điểm (theo định hướng `600` đơn/tháng trong phương án):** ~`7.200` bookings/năm (tương đương nghỉ giờ + qua đêm quay vòng nhanh trên 15 phòng).

### 2.1. Dự báo Số lượng Bản ghi (Documents) — Kịch bản Cao điểm (`600 đơn/tháng`)

| Collection | Hiện tại (Đo thực tế) | Sau 1 Năm | Sau 3 Năm | Sau 5 Năm |
|---|---:|---:|---:|---:|
| `bookings` | `962` | ~`8,160` | ~`22,560` | ~`36,960` |
| `booking_groups` | `91` | ~`600` | ~`1,600` | ~`2,600` |
| `guests` (đã khử trùng) | `663` | ~`4,200` | ~`11,400` | ~`18,600` |
| `transactions` | `841` | ~`8,000` | ~`22,400` | ~`36,800` |
| `audit_logs` | `38` | ~`12,000` | ~`36,000` | ~`60,000` |
| `guest_documents` (nếu không dọn) | — | ~`4,000` | ~`11,000` | ~`18,000` |
| `room_occupancy` (chỉ giữ active + lịch sử gần) | `432` | ~`500`–`5,000` | ~`500`–`15,000` | ~`500`–`25,000` |

### 2.2. Dự báo Dung lượng Lưu trữ & Reads Hàng Ngày

| Chỉ tiêu | Hiện tại | Sau 1 Năm (Kịch bản cao) | Sau 3 Năm (Kịch bản cao) | Sau 5 Năm (Kịch bản cao) | Ngưỡng giới hạn Firebase Spark |
|---|---|---|---|---|---|
| **Core Data (không tính ảnh)** | ~`1.7 MB` | ~`29 MB` | ~`81 MB` | ~`133 MB` | `1 GiB` (`1,024 MB`) → **Rất an toàn** |
| **Ảnh `guest_documents` (nếu KHÔNG dọn)** | Chưa đo | ~`800 MB` | ~**`2.2 GB` (Vượt trần!)** | ~**`3.6 GB` (Vượt trần!)** | `1 GiB` (`1,024 MB`) → **Vượt ở cuối năm 1–2** |
| **Ảnh `guest_documents` (CÓ Safe Pruning giữ 90 ngày gần nhất)** | — | ~`200 MB` | ~`200 MB` | ~`200 MB` | **Ổn định dưới `25%` ngưỡng Spark 5+ năm** |
| **Reads / 1 lần mở app (Kiến trúc cũ)** | ~`2,600` | ~`21,000` | **~`58,000` (Chạm trần 1 người mở!)** | **~`95,000` (Ngừng hoạt động!)** | `50,000 Reads/ngày` |
| **Reads / 1 lần mở app (Sau M1–M3)** | — | ~`80–150` | ~`80–150` | ~`80–150` | **Giảm >99% Reads khởi động; dư sức Spark 5+ năm** |

---

## 3. Kết Luận Ngưỡng Chuyển Hạ Tầng (Blaze / Storage)

1. **Nếu triển khai đầy đủ M1–M4 (`0đ` Firebase Spark):** Hệ thống hoàn toàn có thể vận hành ổn định **3–5 năm** trên gói miễn phí `0đ` (Core Data ở năm 5 chỉ ~`133 MB` / `1 GiB`, Reads khởi động ~`100` / `50,000` ngày), **với điều kiện** SuperAdmin định kỳ xuất **Media Archive** và dọn ảnh `guest_documents` cũ >90 ngày (`Safe Pruning`).
2. **Ngưỡng bắt buộc nâng cấp sang Blaze + Cloud Storage (Nhóm 3):**
   - Khi muốn **giữ trực tuyến toàn bộ ảnh giấy tờ >1 năm mà không dọn** (tổng dung lượng Firestore > `750 MB`), hoặc
   - Khi mở rộng quy mô chuỗi nhiều cơ sở (>50–100 phòng) khiến lưu lượng ghi vượt `20,000 Writes/ngày` hoặc `50,000 Reads/ngày`.
