# 14 — KIỂM TOÁN CAPACITOR ANDROID WEBVIEW & PERSISTENT CACHE (H4)

- **Phạm vi:** `src/lib/firebase.ts:62-86`, `src/context/PmsContext.tsx:450-780`, `vite.config.ts`, thư mục dự án
- **Trạng thái chung:** **`[Chưa thể xác minh trên thiết bị thật]`** (Workspace hiện tại chưa có thư mục `android/` hoặc `capacitor.config.*` và M0 không chạy kiểm thử trên thiết bị Android vật lý).

---

## 1. Kiểm Tra Cấu Hình Firebase SDK Hiện Dùng (`[Đã xác minh bằng mã nguồn]`)

- **Phiên bản Firebase SDK:** `firebase@^11.1.0` (`package.json:12`).
- **Cấu hình Persistent Cache tại `src/lib/firebase.ts:67-84`:**
  1. Thử khởi tạo `persistentLocalCache({ tabManager: persistentMultipleTabManager() })`.
  2. Nếu lỗi (thường gặp trong môi trường WebView / trình duyệt hạn chế BroadcastChannel hoặc SharedWorker), fallback sang `persistentLocalCache({ tabManager: persistentSingleTabManager({ forceOwnership: true }) })`.
  3. Nếu tiếp tục lỗi, fallback sang `getFirestore(app)` (memory-only cache).
- **Thiếu sót cấu hình:** Chưa khai báo tường minh `cacheSizeBytes` trong `persistentLocalCache(...)` (SDK mặc định ~`40 MB`). Nếu để cache tăng quá lớn hoặc không kiểm soát trên Android WebView khi có hàng nghìn đơn cũ, IndexedDB có thể bị hệ điều hành thu hồi hoặc chậm lúc khởi động.

---

## 2. Đánh Giá Hành Vi Trên Capacitor Android WebView (`[Chưa thể xác minh trên thiết bị thật]`)

Các điểm dưới đây cần được kiểm chứng thực tế trên thiết bị Android trước khi chốt cấu hình ở M1 (**Nhóm 2 — Cần kiểm chứng kỹ thuật**):

1. **Duy trì cache sau khi đóng/mở app, cập nhật APK, mất mạng hoặc khởi động lại:**
   - Android System WebView lưu IndexedDB trong `/data/data/<app_id>/app_webview/Default/IndexedDB/`. Dữ liệu thường được giữ qua các lần đóng/mở và cập nhật APK cùng chữ ký, nhưng **có thể bị Android OS dọn khi bộ nhớ trong thiết bị gần đầy** hoặc khi người dùng bấm *Clear Storage*.
2. **Thu hồi bộ nhớ WebView khi chạy nền (Background Kill):**
   - Nếu đang ở chế độ offline và người dùng quay lại app sau khi Android OS kill WebView, cần kiểm tra tốc độ hydrate lại từ IndexedDB và khả năng tự đồng bộ các ghi đang chờ (`waitForPendingWrites`).
3. **Đăng xuất, đổi tài khoản & dùng chung thiết bị tại quầy lễ tân:**
   - Hiện tại `logout()` (`PmsContext.tsx:825-832`) gọi `signOut(auth)` và xóa `localStorage`, **nhưng không xóa IndexedDB của Firestore**. Nếu nhân viên A (Owner) đăng xuất và nhân viên B (Lễ tân) đăng nhập trên cùng máy/trình duyệt, dữ liệu từng tải trong IndexedDB vẫn tồn tại cục bộ trên máy (dù bị lọc lại qua listener mới sau khi đăng nhập).

---

## 3. Quy Trình Làm Sạch Cache Cục Bộ An Toàn (`[Đề xuất kiến trúc]`)

Nếu triển khai nút **"Làm sạch bộ nhớ đệm cục bộ"** (trong *Cài đặt / Khắc phục sự cố*) ở M1–M4, **bắt buộc** tuân thủ 3 quy tắc an toàn sau:
1. **Tuyệt đối không xóa dữ liệu trên Cloud Firestore.**
2. **Chặn dọn cache khi còn thao tác ghi offline chưa đồng bộ:** Kiểm tra `waitForPendingWrites(db)` (hoặc trạng thái `snapshot.metadata.hasPendingWrites` / `navigator.onLine`). Nếu còn pending writes chưa lên server, cảnh báo và chặn xóa để không mất dữ liệu lễ tân vừa nhập lúc mất mạng.
3. **Trình tự an toàn:** `await terminate(db)` → `await clearIndexedDbPersistence(db)` → tải lại ứng dụng (`window.location.reload()`).
