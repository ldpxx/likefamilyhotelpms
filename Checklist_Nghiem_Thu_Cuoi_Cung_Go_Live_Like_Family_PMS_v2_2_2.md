# CHECKLIST NGHIỆM THU CUỐI CÙNG TRƯỚC GO-LIVE
## LIKE FAMILY PMS v2.2.2

- **Dự án:** Like Family Hotel PMS
- **Phiên bản dự kiến:** `v2.2.2`
- **Múi giờ nghiệp vụ:** `Asia/Ho_Chi_Minh`
- **Ngày lập:** 27/11/2026
- **Mục đích:** Kiểm tra cuối cùng trước khi cho phép triển khai lên môi trường vận hành thật.
- **Nguyên tắc:** Evidence-Based Go-Live Gate — không có bằng chứng thì không được đánh dấu PASS.

---

# PHẦN A — CHỈ THỊ BẮT BUỘC CHO ANTIGRAVITY

Bạn đóng vai trò **Senior QA Lead, Firebase Security Reviewer, Release Manager và Financial-System Auditor**. Hãy thực hiện checklist này trên mã nguồn Like Family PMS v2.2.2.

## A1. Quy tắc tuyệt đối

1. **Không tự ý deploy** Hosting, Firestore Rules hoặc bất kỳ thành phần nào lên Firebase thật.
2. **Không xóa, reset, ghi đè hoặc di chuyển dữ liệu** trên Firebase thật trong quá trình kiểm tra.
3. Không thay đổi Firebase Project ID, Firestore database, Authentication, Hosting target, Billing hoặc cấu hình môi trường.
4. Không bật Blaze, không tạo Cloud Functions, không thêm dịch vụ tính phí và không sử dụng Firebase Storage nếu chưa có phê duyệt riêng.
5. Không sửa mã nguồn trong đợt kiểm tra nghiệm thu này. Nếu phát hiện lỗi, lập issue và đề xuất bản vá riêng. Chỉ sửa khi chủ dự án yêu cầu.
6. Không được dùng kết quả Local Emulator để tuyên bố đã kiểm thử thành công trên Production.
7. Không được đánh dấu PASS dựa trên việc đọc mã nguồn đơn thuần nếu mục tiêu yêu cầu kiểm thử runtime.
8. Mọi kết quả phải ghi rõ: lệnh đã chạy, môi trường, thời gian, dữ liệu đầu vào, kết quả đầu ra, log hoặc ảnh chụp có thể kiểm tra lại.
9. Nếu không thể kiểm tra vì thiếu quyền, thiếu môi trường, thiếu dữ liệu hoặc công cụ lỗi, đánh dấu **BLOCKED**, ghi rõ lý do và cách gỡ chặn. Không được chuyển BLOCKED thành PASS.
10. Không giả định `https://likefamilypms.web.app` là Staging. Phải xác minh danh tính môi trường bằng bằng chứng trực tiếp.
11. Chỉ được đề xuất triển khai khi toàn bộ điều kiện GO-LIVE bắt buộc đạt PASS và có phê duyệt rõ ràng của chủ dự án.
12. Trong nhiệm vụ này, **chỉ kiểm tra và lập báo cáo**. Không thực hiện bước triển khai thật.

## A2. Trạng thái được phép sử dụng

- `PASS`: Đã kiểm tra đúng phạm vi, có bằng chứng đầy đủ và kết quả đạt tiêu chí.
- `FAIL`: Đã kiểm tra và kết quả không đạt.
- `BLOCKED`: Không thể kiểm tra hoặc không đủ quyền/bằng chứng.
- `NOT RUN`: Chưa thực hiện.
- `N/A`: Không áp dụng, phải giải thích lý do và được chủ dự án chấp thuận.

**Quy tắc:** `FAIL`, `BLOCKED`, `NOT RUN` ở bất kỳ mục bắt buộc nào đều khiến kết quả tổng thể là **NO-GO**.

## A3. Cấu trúc bằng chứng bắt buộc

Tạo thư mục:

`QA_REPORTS/GO_LIVE_GATE_v2.2.2/`

Trong đó tối thiểu có:

```text
QA_REPORTS/GO_LIVE_GATE_v2.2.2/
├── 00_EXECUTIVE_SUMMARY.md
├── 01_ENVIRONMENT_IDENTITY.md
├── 02_SOURCE_AND_BUILD.md
├── 03_FIREBASE_SECURITY.md
├── 04_OCCUPANCY_CONCURRENCY.md
├── 05_FINANCIAL_RECONCILIATION.md
├── 06_BOOKING_LIFECYCLE.md
├── 07_BACKUP_RESTORE.md
├── 08_DATA_CLEANUP_PLAN.md
├── 09_DEPLOYMENT_ROLLBACK_PLAN.md
├── 10_POST_DEPLOY_SMOKE_TEST.md
├── 11_GO_LIVE_DECISION.md
├── evidence/
│   ├── command_logs/
│   ├── screenshots/
│   ├── test_results/
│   ├── config_redacted/
│   └── checksums/
└── manifests/
    ├── data_inventory.csv
    ├── qa_cleanup_dry_run.csv
    └── release_manifest.txt
```

Không đưa mật khẩu, token, private key, service-account JSON hoặc dữ liệu cá nhân nhạy cảm vào báo cáo. Phải che/redact thông tin bí mật.

Mỗi mục checklist phải có các trường:

| Trường | Nội dung |
|---|---|
| ID | Mã mục kiểm tra |
| Trạng thái | PASS / FAIL / BLOCKED / NOT RUN / N/A |
| Môi trường | Local / Emulator / Staging / Production |
| Cách kiểm tra | Lệnh, thao tác hoặc test case |
| Kết quả thực tế | Giá trị thực tế, không ghi chung chung |
| Tiêu chí đạt | Điều kiện để PASS |
| Bằng chứng | Đường dẫn log, ảnh, test report, checksum |
| Người xác nhận | Antigravity / Chủ dự án |
| Ghi chú | Lỗi, rủi ro, giới hạn |

---

# PHẦN B — CHECKLIST CỔNG 1: XÁC MINH MÔI TRƯỜNG

## B1. Xác minh danh tính Firebase — BẮT BUỘC

| ID | Hạng mục | Tiêu chí PASS | Bằng chứng bắt buộc |
|---|---|---|---|
| ENV-01 | Firebase Project ID | Xác định chính xác Project ID đang dùng ở từng môi trường | Output Firebase CLI/config đã redact |
| ENV-02 | Firestore database ID | Xác định đúng database ID; không chỉ ghi tên project | Config và kết quả truy vấn metadata phù hợp |
| ENV-03 | Firebase Auth | Xác định đúng project/Auth tenant và nguồn người dùng | Config đã redact, kiểm tra đăng nhập trong môi trường an toàn |
| ENV-04 | Hosting target/site | Xác định site/target thực tế, domain đang trỏ tới đâu | `firebase hosting:sites:list`, `.firebaserc` và deploy config |
| ENV-05 | Storage | Xác minh có/không sử dụng Storage; xác định bucket nếu tồn tại | Rà soát config và imports |
| ENV-06 | Environment variables | Đối chiếu `.env*`, Vite config, Firebase init, CI/CD | Báo cáo tên biến và giá trị đã che bí mật |
| ENV-07 | Staging/Production separation | Chứng minh Staging và Production là hai môi trường tách biệt hoặc ghi rõ hiện chỉ có Production | Bảng đối chiếu Project ID, database, Auth, Hosting |
| ENV-08 | CLI context | Firebase CLI đang chọn đúng project/alias; không dựa vào alias mơ hồ | Output `firebase use`, `.firebaserc` |
| ENV-09 | Git branch/commit | Nhánh release và commit dự kiến triển khai được xác định chính xác | `git status`, `git branch --show-current`, `git rev-parse HEAD` |
| ENV-10 | Billing/plan | Xác nhận vẫn ở Firebase Spark nếu đó là ràng buộc bắt buộc | Bằng chứng Console hoặc cấu hình có thể xác minh; không thay đổi Billing |

**Điều kiện dừng:** Nếu không thể chứng minh URL `likefamilypms.web.app` đang thuộc môi trường nào, đánh dấu `BLOCKED` cho ENV-07 và **NO-GO**. Không triển khai thử để “xem nó là môi trường nào”.

## B2. Xác minh trạng thái dữ liệu

| ID | Hạng mục | Tiêu chí PASS | Bằng chứng |
|---|---|---|---|
| DATA-01 | Kiểm kê collections | Có danh sách collection và số lượng document tại môi trường mục tiêu | `data_inventory.csv` |
| DATA-02 | QA data | Xác định chính xác phạm vi các document `QA2M_*` | Truy vấn chỉ đọc, danh sách document |
| DATA-03 | Dữ liệu thật | Có phương án nhận diện và bảo vệ booking/guest/transaction thật | Quy tắc phân loại và mẫu kết quả |
| DATA-04 | Audit logs | Xác định dữ liệu audit nào phải giữ | Inventory và retention policy |
| DATA-05 | Tài khoản nhân viên | Xác định tài khoản thật, QA, tài khoản quản trị | Danh sách ID đã che dữ liệu nhạy cảm |
| DATA-06 | Cấu hình khách sạn | Ghi nhận config, room types, rooms, OTA, bookingSources | Snapshot chỉ đọc và checksum |
| DATA-07 | Xung đột dữ liệu hiện hữu | Có báo cáo xung đột booking/maintenance/occupancy | Kết quả audit, không chỉ số lượng document |

---

# PHẦN C — CHECKLIST CỔNG 2: MÃ NGUỒN VÀ BẢN BUILD

| ID | Hạng mục | Tiêu chí PASS | Bằng chứng |
|---|---|---|---|
| SRC-01 | Git working tree | Không có thay đổi ngoài dự kiến; mọi thay đổi được giải thích | `git status --short` |
| SRC-02 | Release commit | Commit triển khai được chốt và ghi trong release manifest | Commit SHA |
| SRC-03 | Dependency lock | Lockfile tồn tại, nhất quán; không cài dependency ngẫu nhiên | `package-lock.json`/lockfile và diff |
| SRC-04 | TypeScript | `tsc -b` hoàn tất, 0 lỗi | Full command log |
| SRC-05 | Vite build | `vite build` hoàn tất, 0 lỗi | Full command log |
| SRC-06 | Lint/static checks | Các lệnh lint/typecheck hiện có đạt; nếu không có phải ghi rõ | Logs |
| SRC-07 | Secrets scan | Không có secret/token/private key bị commit hoặc đóng gói | Kết quả scan đã redact |
| SRC-08 | PWA assets | Manifest, service worker, precache và asset paths hợp lệ | Build output và test |
| SRC-09 | Source map | Xác định source map có được phát hành công khai không; phù hợp chính sách | Build config |
| SRC-10 | Reproducibility | Có thể build lại từ cùng commit và lockfile | Hai lần build hoặc checksum artifact |

**Lưu ý:** Build thành công không đồng nghĩa nghiệp vụ đúng hoặc đủ điều kiện triển khai.

---

# PHẦN D — CHECKLIST CỔNG 3: FIRESTORE RULES, RBAC VÀ BẢO MẬT

| ID | Hạng mục | Tiêu chí PASS | Bằng chứng |
|---|---|---|---|
| SEC-01 | Authentication required | Người chưa đăng nhập không đọc/ghi dữ liệu được bảo vệ | Emulator test logs |
| SEC-02 | Role matrix | Owner, SuperAdmin, Receptionist có quyền đúng ma trận | Ma trận quyền và test results |
| SEC-03 | Staff data | Receptionist không đọc danh sách nhạy cảm `staff_users` | Permission-denied test |
| SEC-04 | Immutable ledger | Không được sửa/xóa giao dịch đã ghi theo quy tắc nghiệp vụ | Negative tests |
| SEC-05 | Accounting lock | Không ghi giao dịch vào kỳ đã khóa | Test trước/sau ngày khóa |
| SEC-06 | Hotel config | Receptionist không sửa cấu hình; Owner chỉ sửa trường được phép | Rules tests |
| SEC-07 | Room occupancy | Client không thể tùy ý tạo/sửa/xóa khóa phòng trái quy tắc | Positive/negative Rules tests |
| SEC-08 | Schema validation | Document occupancy phải đúng schema, kiểu dữ liệu và giới hạn | Invalid payload tests |
| SEC-09 | Privilege escalation | Người dùng không tự nâng role hoặc sửa quyền | Negative tests |
| SEC-10 | Sensitive data | Không lưu passwordHash/token/secret không cần thiết trong Firestore | Data scan |
| SEC-11 | App-side bypass | Tất cả đường ghi nghiệp vụ đều áp dụng kiểm tra quyền và occupancy | Call graph/code review |
| SEC-12 | Rules deployment diff | Có diff Rules hiện tại và Rules dự kiến; không deploy trong nhiệm vụ này | Diff report |

**Bắt buộc:** Kiểm thử Rules bằng Firebase Emulator Rules Unit Testing hoặc phương pháp tương đương có log tái lập. Chỉ đọc file `firestore.rules` không đủ để đánh dấu PASS.

---

# PHẦN E — CHECKLIST CỔNG 4: LỊCH PHÒNG VÀ CHỐNG OVERBOOKING

## E1. Xung đột P.502 đã được phát hiện

| ID | Hạng mục | Tiêu chí PASS | Bằng chứng |
|---|---|---|---|
| OCC-01 | QA2M_BKG_0433 và QA2M_MNT_0014 | Xác định nghiệp vụ nào đúng và xử lý có audit trail | Booking/maintenance IDs, quyết định và log |
| OCC-02 | Rebuild dry-run | Chạy audit/rebuild ở chế độ dry-run, báo cáo đầy đủ xung đột | JSON/CSV output |
| OCC-03 | Rebuild final | Sau khi xử lý, chạy lại audit; `conflicts=0`, `missing=0`, `mismatch=0` | Output đầy đủ |
| OCC-04 | Room coverage | Kiểm tra tất cả phòng đang hoạt động, không chỉ 78 document mẫu | Danh sách phòng và ngày kiểm tra |
| OCC-05 | Maintenance | Maintenance chặn booking trong đúng khoảng thời gian | Test report |

## E2. Kiểm thử logic khoảng thời gian

Công thức kỳ vọng với khoảng nửa mở:

`existing.startAt < requested.endAt && requested.startAt < existing.endAt`

Phải xác minh cách áp dụng buffer 5 phút nhất quán trong mọi luồng.

| ID | Test case | Tiêu chí PASS |
|---|---|---|
| OCC-06 | Hai booking trùng hoàn toàn | Booking thứ hai bị chặn |
| OCC-07 | Booking giao nhau một phần | Booking xung đột bị chặn |
| OCC-08 | Booking nối tiếp không có buffer | Bị chặn nếu chưa đủ 5 phút |
| OCC-09 | Booking bắt đầu đúng sau buffer 5 phút | Được phép nếu đúng quy tắc đã chốt |
| OCC-10 | Booking qua nửa đêm | Không bỏ sót ngày tiếp theo |
| OCC-11 | Booking qua cuối tháng/năm | Chỉ mục ngày được tạo đầy đủ |
| OCC-12 | Booking theo giờ | Xung đột dựa trên khoảng giờ, không khóa cả ngày sai nghiệp vụ |
| OCC-13 | Booking qua đêm | Khoảng check-in/check-out được tính nhất quán |
| OCC-14 | Buffer giữa hai booking | Không cộng buffer hai lần ngoài quy tắc đã định |
| OCC-15 | Múi giờ Việt Nam | Không lệch ngày do UTC/local conversion |

## E3. Kiểm thử đồng thời và vòng đời

| ID | Test case | Tiêu chí PASS |
|---|---|---|
| OCC-16 | 12 yêu cầu tạo cùng phòng/cùng giờ | Chính xác 1 thành công, còn lại bị chặn hoặc retry rồi bị chặn |
| OCC-17 | Hai người cùng gia hạn một booking | Không tạo trạng thái occupancy sai |
| OCC-18 | Hai người cùng đổi phòng | Không chiếm hai phòng ngoài ý muốn |
| OCC-19 | Group booking all-or-nothing | Một phòng xung đột thì toàn bộ giao dịch rollback |
| OCC-20 | Split-stay | Khóa phòng cũ/mới đúng từng chặng |
| OCC-21 | Cancel/restore nhiều lần | Idempotent; không sinh khóa trùng/mồ côi |
| OCC-22 | Check-in reverse | Trạng thái booking và occupancy nhất quán |
| OCC-23 | Reopen checked-out | Chỉ mở lại khi lịch phòng hợp lệ |
| OCC-24 | Early checkout | Giải phóng đúng khoảng thời gian theo nghiệp vụ |
| OCC-25 | Maintenance create/update/complete | Khóa phòng đồng bộ với trạng thái bảo trì |
| OCC-26 | Transaction retry/abort | Không để booking và occupancy lệch nhau |
| OCC-27 | Orphan occupancy | Có phát hiện và quy trình sửa có audit |
| OCC-28 | Direct write bypass | Không có đường ghi trực tiếp bỏ qua occupancy service |

**Tiêu chí bắt buộc:** Không còn xung đột chưa giải quyết; tất cả test case bắt buộc đạt; không có booking tồn tại mà thiếu occupancy tương ứng hoặc ngược lại.

---

# PHẦN F — CHECKLIST CỔNG 5: TÀI CHÍNH VÀ SỔ CÁI

## F1. Đối chiếu P&L

Dùng các con số báo cáo v2.2.2 làm baseline tham chiếu, nhưng phải chạy lại trên commit và dữ liệu đang nghiệm thu:

| Chỉ tiêu baseline | Giá trị báo cáo |
|---|---:|
| Room revenue | 362.750.000đ |
| Sold nights | 730 đêm |
| Service & surcharge revenue | 58.525.000đ |
| Cancellation forfeiture | 1.500.000đ |
| Total P&L revenue | 422.775.000đ |
| Chênh lệch tháng + kỳ gộp | 0đ |

| ID | Hạng mục | Tiêu chí PASS |
|---|---|---|
| FIN-01 | P&L tháng 10 | Đối chiếu được với dữ liệu nguồn |
| FIN-02 | P&L tháng 11 | Đối chiếu được với dữ liệu nguồn |
| FIN-03 | P&L gộp 2 tháng | Bằng tổng hai tháng, sai lệch 0đ |
| FIN-04 | P&L 61 ngày | Khớp kỳ gộp, sai lệch 0đ |
| FIN-05 | Room revenue | Đối chiếu booking/transaction, không đếm trùng |
| FIN-06 | Service revenue | Mỗi dịch vụ được hạch toán đúng một lần |
| FIN-07 | Business date | Không đổi ngày theo bộ lọc báo cáo |
| FIN-08 | Legacy service dates | Không còn mục chưa giải quyết; nếu có phải được chủ dự án chấp thuận xử lý |
| FIN-09 | Early check-in | Hạch toán đúng ngày theo quy tắc đã chốt |
| FIN-10 | Late checkout | Hạch toán đúng ngày theo quy tắc đã chốt |
| FIN-11 | Cancel fee/forfeited deposit | Không ghi nhận trùng hoặc sai trạng thái |
| FIN-12 | Held deposits | Không ghi nhận tiền cọc đang giữ thành doanh thu khi chưa đủ điều kiện |
| FIN-13 | Refund | Hoàn tiền làm giảm đúng khoản doanh thu/công nợ |
| FIN-14 | Service cancellation | Hủy dịch vụ không để lại doanh thu sai |
| FIN-15 | Post-checkout adjustment | Có audit, ngày hạch toán và liên kết giao dịch rõ ràng |
| FIN-16 | OTA receivable/payable | Đối chiếu đúng từng kênh và từng trạng thái |
| FIN-17 | Rounding/currency | Tiền VNĐ không phát sinh sai số làm tròn bất thường |
| FIN-18 | Accounting lock | Không sửa sổ kỳ đã khóa trái phép |

**Bắt buộc kiểm thử:** hủy đơn, hoàn cọc, giữ cọc, hoàn tiền một phần/toàn phần, thêm/hủy dịch vụ, phụ thu, điều chỉnh sau checkout và thao tác lặp lại do người dùng bấm nhiều lần.

Không được chỉ đối chiếu tổng cuối cùng. Phải có bảng đối chiếu theo từng booking, transaction và loại nghiệp vụ.

---

# PHẦN G — CHECKLIST CỔNG 6: VÒNG ĐỜI ĐẶT PHÒNG VÀ NGHIỆP VỤ LỄ TÂN

| ID | Tình huống | Tiêu chí PASS |
|---|---|---|
| LIFE-01 | Tạo booking ngày/đêm | Booking, khách, phòng, giá và occupancy nhất quán |
| LIFE-02 | Tạo booking theo giờ | Thời lượng, giá và occupancy chính xác |
| LIFE-03 | Check-in đúng | Không tạo transaction hoặc occupancy trùng |
| LIFE-04 | Bấm nhầm Check-in | Có quy trình đảo thao tác, audit và khôi phục đúng |
| LIFE-05 | Check-out đúng | Chốt đúng tiền phòng, dịch vụ, phụ thu và công nợ |
| LIFE-06 | Check-out sớm nhầm | Có thể đảo/khôi phục theo quyền, không làm sai sổ cái |
| LIFE-07 | Mở lại booking đã checkout | Kiểm tra xung đột phòng và kỳ kế toán trước khi cho phép |
| LIFE-08 | Sửa phụ thu sau checkout | Có audit trail, transaction điều chỉnh; không sửa ledger cũ trái phép |
| LIFE-09 | Thêm dịch vụ sau checkout | Ngày hạch toán và khoản thu đúng |
| LIFE-10 | Hủy booking | Xử lý tiền cọc, phí hủy, occupancy và audit nhất quán |
| LIFE-11 | No-show | Trạng thái, phí và công nợ đúng |
| LIFE-12 | Restore cancelled booking | Kiểm tra lại availability; không tự khôi phục nếu phòng đã bị đặt |
| LIFE-13 | Group booking | Tất cả phòng và giao dịch nhất quán |
| LIFE-14 | Đổi phòng | Giá, lịch phòng, lịch sử phòng và giao dịch đúng |
| LIFE-15 | Split-stay | Các chặng không trùng và không mất dịch vụ/công nợ |
| LIFE-16 | Bàn giao ca | Tiền thu, tiền chi, tồn quỹ và người bàn giao khớp |
| LIFE-17 | OTA | Booking, hoa hồng/đối soát và công nợ đúng |
| LIFE-18 | Nhân viên thao tác đồng thời | Không ghi đè dữ liệu mới bằng state cũ |

Các tình huống tài chính hoặc booking không thể kiểm thử trên Production phải được chạy ở Emulator/Staging và ghi rõ môi trường. Không tạo dữ liệu giả trên Production chỉ để hoàn thành checklist.

---

# PHẦN H — CHECKLIST CỔNG 7: BACKUP, RESTORE VÀ PHỤC HỒI

| ID | Hạng mục | Tiêu chí PASS | Bằng chứng |
|---|---|---|---|
| BAK-01 | Backup trước deploy | Tạo bản sao lưu mới ngay trước cửa sổ triển khai | File, timestamp, checksum |
| BAK-02 | Backup inventory | Ghi số document theo collection và tổng số | Manifest |
| BAK-03 | Backup integrity | Kiểm tra file đọc được, cấu trúc hợp lệ, checksum khớp | Validation log |
| BAK-04 | Restore rehearsal | Khôi phục lên Local Emulator/ môi trường cô lập | Full restore log |
| BAK-05 | Restore count | Số document khôi phục khớp manifest | Before/after inventory |
| BAK-06 | Financial restore check | P&L sau restore khớp bản trước backup | Reconciliation report |
| BAK-07 | Occupancy rebuild | Tái tạo occupancy sau restore và audit không lỗi | Rebuild report |
| BAK-08 | Auth recovery | Có quy trình khôi phục/quản trị tài khoản Auth độc lập với Firestore | Runbook; không cần xuất mật khẩu |
| BAK-09 | Config recovery | Có phương án khôi phục config, Rules, Hosting và env | Recovery runbook |
| BAK-10 | Restore ownership | Chỉ rõ người có quyền quyết định và thực hiện restore | RACI/approval |
| BAK-11 | RPO/RTO | Chủ dự án xác định RPO/RTO chấp nhận được; kết quả thực tế đáp ứng | Measured report |

**Lưu ý:** Khôi phục thành công trên Emulator không được mô tả là đã diễn tập khôi phục Production. Không thử restore/overwrite Production trong checklist này.

---

# PHẦN I — CHECKLIST CỔNG 8: DỌN DỮ LIỆU QA AN TOÀN

## I1. Nguyên tắc

- Không restore toàn bộ bản nền 109 tài liệu để ghi đè Firestore hiện tại.
- Không xóa collection hàng loạt chỉ dựa vào tên collection.
- Chỉ xem xét xóa document được xác định chắc chắn là dữ liệu QA.
- Giữ audit log và dữ liệu cần thiết để truy vết, trừ khi chủ dự án phê duyệt riêng.
- Không xóa tài khoản quản trị/nhân viên thật.
- Không thực hiện thao tác xóa trong đợt kiểm tra này.

## I2. Kiểm tra cleanup manifest

| ID | Hạng mục | Tiêu chí PASS |
|---|---|---|
| CLN-01 | Danh sách document QA | Có ID, collection, lý do phân loại, liên kết nghiệp vụ |
| CLN-02 | Phân biệt dữ liệu thật | Không có document thật trong manifest xóa |
| CLN-03 | Dependency | Xác định document liên quan booking, transaction, guest, audit, OTA |
| CLN-04 | Dry-run | Chỉ đọc, xuất danh sách chính xác sẽ xóa |
| CLN-05 | Count reconciliation | Tổng số dự kiến xóa khớp manifest; không có document ngoài phạm vi |
| CLN-06 | Backup before cleanup | Có backup mới trước khi xóa |
| CLN-07 | Retention | Xác định dữ liệu cần giữ theo yêu cầu quản trị và kế toán |
| CLN-08 | Approval | Chủ dự án phê duyệt manifest trước khi thực hiện |
| CLN-09 | Post-cleanup verification | Có kế hoạch kiểm tra số lượng, tham chiếu và P&L sau xóa |

**Cấm:** chạy lệnh xóa thật, `delete all`, reset database hoặc restore snapshot lên môi trường thật khi chưa có phê duyệt riêng.

---

# PHẦN J — CHECKLIST CỔNG 9: UI, PWA VÀ THIẾT BỊ

| ID | Hạng mục | Tiêu chí PASS |
|---|---|---|
| UI-01 | Desktop 1440×900 | Không vỡ layout, không tràn ngang ngoài chủ ý |
| UI-02 | Tablet 768×1024 | Điều hướng và lưới phòng sử dụng được |
| UI-03 | Mobile 390×844 | Menu, form và thao tác lễ tân sử dụng được |
| UI-04 | Booking drawer | Tạo/sửa booking không che mất trường bắt buộc |
| UI-05 | Room timeline | Thể hiện đúng thời gian, buffer và trạng thái phòng |
| UI-06 | P&L | Bộ lọc tháng/kỳ gộp cho kết quả nhất quán |
| UI-07 | Forms | Validation rõ ràng; lỗi không làm mất dữ liệu nhập |
| UI-08 | Loading/error states | Có trạng thái tải, lỗi mạng và retry phù hợp |
| UI-09 | Duplicate click | Nút nghiệp vụ quan trọng không tạo thao tác trùng |
| UI-10 | Browser console | 0 lỗi JS nghiêm trọng và 0 lỗi không giải thích được |
| UI-11 | PWA refresh/offline | Không hiển thị dữ liệu cũ gây hiểu nhầm; đồng bộ lại an toàn |
| UI-12 | Session expiry | Hết phiên đăng nhập không để người dùng tiếp tục ghi dữ liệu |

Bằng chứng: ảnh chụp theo viewport, video ngắn nếu cần, Playwright logs và console logs.

---

# PHẦN K — CỔNG 10: KẾ HOẠCH TRIỂN KHAI VÀ ROLLBACK

## K1. Release manifest

Phải chốt và ghi rõ:

- Git commit SHA.
- Branch.
- Phiên bản ứng dụng.
- Hash/checksum build artifact.
- Phiên bản Firestore Rules.
- Firebase Project ID.
- Firestore database ID.
- Hosting site/target.
- Danh sách biến môi trường theo tên, giá trị bí mật phải che.
- Người thực hiện và người phê duyệt.
- Cửa sổ triển khai và thời điểm rollback hết hiệu lực.

## K2. Thứ tự triển khai đề xuất — CHỈ SAU PHÊ DUYỆT

1. Tạm dừng thay đổi dữ liệu trong cửa sổ triển khai theo kế hoạch.
2. Xác nhận lại đúng Firebase project và database.
3. Tạo backup mới và xác minh checksum.
4. Xử lý xung đột dữ liệu đã được phê duyệt.
5. Chạy audit occupancy và yêu cầu 0 conflict.
6. Deploy Firestore Rules theo kế hoạch đã phê duyệt.
7. Chạy kiểm tra quyền truy cập và smoke test phù hợp.
8. Deploy Hosting đúng target.
9. Kiểm tra phiên bản đang phục vụ và tài nguyên tải về.
10. Chạy smoke test nghiệp vụ với tài khoản được phê duyệt.
11. Theo dõi log, lỗi, booking, occupancy và đối chiếu tài chính.
12. Chỉ mở lại vận hành bình thường khi người phụ trách xác nhận.

Không mặc định phải deploy Rules trước hay Hosting trước trong mọi trường hợp. Phải phân tích tương thích ngược giữa mã mới và Rules mới, sau đó đề xuất thứ tự an toàn. Chủ dự án phê duyệt thứ tự cuối cùng.

## K3. Rollback plan

| ID | Hạng mục | Tiêu chí PASS |
|---|---|---|
| RB-01 | Hosting rollback | Xác định cách quay về release trước và đã thử trong môi trường cô lập |
| RB-02 | Rules rollback | Có bản Rules trước, diff và quy trình deploy lại |
| RB-03 | Data rollback | Có quyết định rõ trường hợp nào restore dữ liệu, trường hợp nào dùng migration ngược |
| RB-04 | Compatibility | Release trước có tương thích với schema dữ liệu đã ghi bởi release mới không |
| RB-05 | Trigger | Có điều kiện định lượng để kích hoạt rollback |
| RB-06 | Authority | Xác định người được quyền ra quyết định rollback |
| RB-07 | Communication | Có thông báo nội bộ khi dừng hệ thống/rollback |

**Cảnh báo:** Rollback Hosting không tự động rollback Firestore data. Không khôi phục snapshot cũ một cách mù quáng vì có thể xóa booking/giao dịch mới phát sinh sau backup.

## K4. Trigger rollback tối thiểu

Phải dừng và đánh giá rollback nếu xảy ra một trong các trường hợp:

- Người không có quyền đọc/ghi được dữ liệu nhạy cảm.
- Lễ tân không thể tạo booking hợp lệ hoặc có thể tạo booking trùng phòng.
- Booking và occupancy không nhất quán.
- Giao dịch bị ghi trùng, mất hoặc sai số tiền.
- P&L sai khác không giải thích được.
- Không thể đăng nhập hoặc các chức năng vận hành cốt lõi bị gián đoạn.
- Dữ liệu thật bị ghi đè/xóa ngoài kế hoạch.

Ngưỡng thời gian và mức độ ảnh hưởng cụ thể phải được chủ dự án phê duyệt trước triển khai.

---

# PHẦN L — CỔNG 11: POST-DEPLOY SMOKE TEST

Phần này chỉ được thực hiện **sau khi có phê duyệt triển khai riêng**. Trong nhiệm vụ checklist hiện tại, Antigravity chỉ chuẩn bị test plan, không chạy trên Production.

| ID | Kiểm tra sau deploy | Tiêu chí PASS |
|---|---|---|
| POST-01 | URL và release version | Đúng domain, commit/version dự kiến |
| POST-02 | Authentication | Tài khoản được phép đăng nhập |
| POST-03 | RBAC | Owner và Receptionist thấy đúng chức năng |
| POST-04 | Room map | Trạng thái phòng đúng |
| POST-05 | Timeline | Dữ liệu lịch phòng đúng |
| POST-06 | Booking smoke | Có thể thực hiện luồng booking thử được phê duyệt |
| POST-07 | Occupancy | Không tạo xung đột hoặc khóa mồ côi |
| POST-08 | Financial smoke | Giao dịch thử được đối chiếu đúng; không tạo dữ liệu giả nếu chưa có phê duyệt |
| POST-09 | Config migration | `bookingSources` migration đúng, không ghi đè tùy chỉnh |
| POST-10 | Console/network | Không có lỗi nghiêm trọng |
| POST-11 | Monitoring | Có người theo dõi và kênh báo sự cố |
| POST-12 | Sign-off | Người phụ trách xác nhận hệ thống sẵn sàng mở vận hành |

---

# PHẦN M — GO-LIVE GATE: ĐIỀU KIỆN PHÊ DUYỆT CUỐI CÙNG

## M1. Các điều kiện bắt buộc

Tất cả các mục sau phải `PASS`:

- [ ] G1 — Đã xác minh chính xác Firebase Project ID, database, Auth và Hosting target.
- [ ] G2 — Đã phân biệt rõ Staging và Production; không còn nhầm lẫn môi trường.
- [ ] G3 — Source commit, dependency lock và build artifact đã chốt.
- [ ] G4 — Firestore Rules và RBAC đã được kiểm thử bằng test có thể tái lập.
- [ ] G5 — Không còn xung đột occupancy chưa giải quyết; `conflicts=0`, `missing=0`, `mismatch=0`.
- [ ] G6 — Các luồng tạo, sửa, đổi, gia hạn, hủy, khôi phục booking đều đồng bộ occupancy.
- [ ] G7 — Kiểm thử đồng thời và kiểm thử retry/abort đạt.
- [ ] G8 — P&L, transaction và các tình huống hoàn tiền/điều chỉnh được đối chiếu, không có sai lệch chưa giải thích.
- [ ] G9 — Backup mới có checksum và restore rehearsal đạt trong môi trường cô lập.
- [ ] G10 — Có cleanup manifest, DRY RUN và không có lệnh xóa thật chưa được phê duyệt.
- [ ] G11 — UI/PWA và các thiết bị mục tiêu đạt.
- [ ] G12 — Có kế hoạch triển khai, rollback và người chịu trách nhiệm.
- [ ] G13 — Không còn lỗi `FAIL`, `BLOCKED`, `NOT RUN` trong nhóm bắt buộc.
- [ ] G14 — Chủ dự án đã xem báo cáo bằng chứng và ký phê duyệt triển khai riêng.

## M2. Quy tắc quyết định

| Tình trạng | Quyết định |
|---|---|
| Tất cả điều kiện bắt buộc PASS, có chủ dự án phê duyệt | `GO — được phép triển khai theo kế hoạch đã duyệt` |
| Có ít nhất 1 FAIL | `NO-GO — phải sửa và kiểm thử lại` |
| Có ít nhất 1 BLOCKED | `NO-GO — phải gỡ chặn và cung cấp bằng chứng` |
| Có ít nhất 1 NOT RUN ở mục bắt buộc | `NO-GO — phải thực hiện kiểm tra` |
| Không xác minh được môi trường | `NO-GO — cấm deploy và cấm xóa dữ liệu` |
| Không có phê duyệt của chủ dự án | `NO-GO — không được triển khai` |

Không được dùng tỷ lệ PASS trung bình để bù cho một điều kiện bắt buộc bị FAIL/BLOCKED.

---

# PHẦN N — MẪU BÁO CÁO KẾT QUẢ ANTIGRAVITY PHẢI TRẢ VỀ

Tạo `00_EXECUTIVE_SUMMARY.md` và `11_GO_LIVE_DECISION.md`.

## N1. Executive summary

```text
LIKE FAMILY PMS v2.2.2 — FINAL GO-LIVE GATE

Ngày/giờ kiểm tra:
Commit SHA:
Branch:
Build checksum:

Environment:
- Firebase Project ID:
- Firestore database:
- Auth project:
- Hosting site:
- Domain:
- Staging/Production determination:

Checklist:
- Total:
- PASS:
- FAIL:
- BLOCKED:
- NOT RUN:
- N/A:

Critical findings:
1.
2.
3.

Occupancy:
- conflicts:
- missing:
- mismatch:

Financial reconciliation:
- P&L difference:
- unresolved legacy dates:
- duplicate transactions:
- unexplained differences:

Backup:
- backup file:
- checksum:
- restore rehearsal environment:
- restored document count:
- restore result:

Decision:
GO / NO-GO

Reason:
Evidence folder:
```

## N2. Danh sách issue

Mỗi issue phải có:
- ID và mức độ Critical/High/Medium/Low.
- Mục checklist liên quan.
- Mô tả và bước tái hiện.
- Môi trường.
- Bằng chứng.
- Ảnh hưởng nghiệp vụ/tài chính/bảo mật.
- Phương án xử lý.
- Test cần chạy lại.
- Người chịu trách nhiệm.
- Trạng thái.

## N3. Sign-off

```text
QA Lead:
- Họ tên:
- Kết luận:
- Ngày:

Technical Reviewer:
- Họ tên:
- Kết luận:
- Ngày:

Financial Reviewer:
- Họ tên:
- Kết luận:
- Ngày:

Project Owner:
- Quyết định: APPROVE / REJECT
- Phạm vi được phê duyệt:
- Firebase Project ID được phép triển khai:
- Hosting target được phép triển khai:
- Cửa sổ triển khai:
- Ngày/giờ:
```

---

# PHẦN O — MASTER PROMPT THỰC THI CHO ANTIGRAVITY

**Bắt đầu thực hiện kiểm tra theo checklist này trên Like Family PMS v2.2.2.**

Yêu cầu:

1. Đọc mã nguồn, tài liệu QA v2.2.2 và các báo cáo test hiện có trước khi chạy kiểm tra.
2. Xác định commit/branch hiện tại và ghi lại trạng thái working tree.
3. Tạo thư mục `QA_REPORTS/GO_LIVE_GATE_v2.2.2/` theo cấu trúc quy định.
4. Thực hiện từng checklist theo đúng thứ tự. Ưu tiên kiểm tra read-only và Emulator.
5. Chỉ chạy các test có thể gây ghi dữ liệu trên Local Emulator hoặc môi trường cô lập đã được xác minh.
6. Không được tự kết nối/ghi/xóa dữ liệu trên Firebase Production.
7. Đặc biệt điều tra xung đột `QA2M_BKG_0433` và `QA2M_MNT_0014` tại P.502 ngày 28/11/2026. Không tự chọn xóa booking hoặc maintenance. Báo cáo bằng chứng và đề xuất phương án xử lý.
8. Kiểm tra tất cả đường ghi occupancy, Firestore Rules, transaction retry, idempotency và các luồng booking lifecycle.
9. Chạy lại đối chiếu tài chính và giải thích mọi khác biệt với baseline báo cáo. Không tự điều chỉnh số liệu để ép khớp.
10. Kiểm tra quy trình backup/restore trên Emulator; không gọi đây là Production DR drill.
11. Lập cleanup manifest và DRY RUN chỉ đọc; tuyệt đối không xóa dữ liệu thật.
12. Chuẩn bị deployment/rollback plan nhưng không thực hiện deploy.
13. Lưu đầy đủ logs, screenshots, test outputs, checksums và báo cáo.
14. Nếu thiếu quyền hoặc không có môi trường cần thiết, đánh dấu BLOCKED, không giả lập bằng chứng.
15. Kết thúc bằng quyết định `GO` hoặc `NO-GO` dựa trên Mục M. Nếu có bất kỳ điều kiện bắt buộc nào chưa PASS, kết luận phải là `NO-GO`.

**CẤM THỰC HIỆN TRONG NHIỆM VỤ NÀY:**
- `firebase deploy`
- Deploy Firestore Rules/Hosting
- Xóa hoặc reset Firestore thật
- Restore snapshot lên Production
- Thay đổi Billing/upgrade Blaze
- Xóa tài khoản nhân viên/QA trên hệ thống thật
- Thay đổi dữ liệu khách, booking, transaction thật
- Tự phê duyệt Go-Live

Sau khi hoàn tất, chỉ báo cáo kết quả và chờ chủ dự án ra lệnh riêng. Không tự chuyển từ kiểm tra sang triển khai.

---

## KẾT LUẬN NGUYÊN TẮC

**Antigravity có quyền kiểm tra và đề xuất; không có quyền tự phê duyệt triển khai.**

**Chỉ chủ dự án mới được phê duyệt Go-Live.**

**Không có bằng chứng = Không PASS. Một điều kiện bắt buộc chưa đạt = NO-GO.**
