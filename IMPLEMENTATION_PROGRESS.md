# Tiến độ: Thiết kế dữ liệu, bộ dữ liệu theo phiên, kiểm tra khi bấm thanh toán

Nhánh: `khoi/data-designer` (tách từ `khoi/minimal-ui`). Cập nhật sau mỗi chặng.

## Mục tiêu

1. "Thiết kế dữ liệu": giám khảo thêm/sửa/nhân bản dữ liệu mẫu 4 nhóm dịch vụ (vé xe, điện/nước, vé phim, gói data) bằng biểu mẫu, lưu nháp, xuất bản rồi mở phiên mới dùng bộ đó.
2. Bộ dữ liệu mặc định đa dạng hơn (soạn lúc phát triển, không gọi AI khi chạy).
3. Bấm thanh toán (ví thử nghiệm, MoMo sandbox): máy chủ đọc đơn mới nhất, kiểm tra, trả kết quả của phiên bản mới nhất (CHẶN / CẦN LÀM RÕ / cần xác nhận lại).
4. Mô phỏng nhà cung cấp vẫn ở trang Công cụ, không đưa lại bước 4.

## Ràng buộc phải giữ

- Không đổi luật kiểm tra, không làm lại đợt UI tối giản; giữ idempotency, khoá ví, chống trả hai lần, MoMo IPN/đối soát/hoàn tiền.
- Không cho người dùng đánh dấu người nhận "đã xác minh" hay sửa kết quả MATCH/BLOCK/CLARIFY.
- Dữ liệu tùy chỉnh phải đi vào toàn bộ luồng (catalog, chuẩn hoá, tìm, tạo đơn, mô phỏng nhà cung cấp, verify, live check, fulfil, reset).
- Phiên đã xuất bản không bị sửa; phiên cũ (không gắn bộ dữ liệu) dùng bộ mặc định. Migration chỉ thêm, không xoá dữ liệu.
- Không gọi AI/MoMo thật trong test. Không deploy.

## Quyết định kiến trúc

- **Danh mục cố định của hệ thống (không sửa)**: nhà xe, rạp, đơn vị thu điện/nước, nhà mạng (gắn người nhận đã xác minh),
  mẫu sơ đồ giường (`sleeper_2_1`, `sleeper_1_2`) và phòng chiếu (`P1`, `P2`). Người dùng chỉ chọn từ đây.
- **Dữ liệu sửa được**: thành phố, chuyến, phim, suất chiếu, combo, địa điểm + mã khách, hóa đơn mẫu, gói data, danh bạ, thuê bao.
- **Bộ dữ liệu theo phiên**: `AsyncLocalStorage` giữ bộ dữ liệu của phiên trong một request. Các mảng trong `services/*/data.ts`
  (`trips`, `places`, `packages`...) là proxy đọc bộ dữ liệu hiện hành; ngoài ngữ cảnh (test, script) dùng bộ mặc định.
  Route nào làm việc với phiên thì bọc trong `withSessionData(sessionId, ...)`.
- **Lưu trữ**: bảng `dataset_drafts` (nháp theo phiên sở hữu), `dataset_versions` (bất biến sau khi xuất bản),
  cột `sessions.dataset_version_id` (null = bộ mặc định). Xuất bản + tạo phiên mới trong một transaction.

## Chặng

| # | Chặng | Trạng thái |
|---|---|---|
| 1 | Mô hình bộ dữ liệu + ngữ cảnh + proxy, bộ mặc định = dữ liệu hiện có (không đổi hành vi) | xong: `core/dataset-context.ts`, `core/dataset.ts`, 4 file `services/*/data.ts`; test `tests/dataset.test.ts`; 498/498 |
| 2 | Migration + nạp bộ dữ liệu theo phiên ở mọi route + reset/tạo phiên theo bộ dữ liệu + catalog theo phiên | xong: `core/session-data.ts` (`withSessionData`), route search/order/verify/parse/manual/utility bọc ngữ cảnh, `pay()`/`precheck()` tự nạp; `db/seed.ts` theo bộ dữ liệu; `core/catalog.ts` + `/api/catalog`; WalletApp tải danh mục theo phiên; test `tests/dataset.db.test.ts` |
| 3 | Thanh toán: kiểm tra phiên bản mới nhất khi bấm trả (ví + MoMo), UI hiện đúng CHẶN / CẦN LÀM RÕ / xác nhận lại | xong: `core/wallet.ts` (`checkVersion`, `changedResult`, ORDER_CHANGED kèm `order` + `check`, BLOCKED kèm `verdict` + `orderVersion`, nhật ký một dòng mỗi phiên bản), `core/block-log.ts`, `components/types.ts`, `OrderPanel.tsx` (settle dùng kết quả máy chủ, một chỗ hiện verdict); test `tests/pay-latest.db.test.ts` (7) + kịch bản trình duyệt `paylatest` (9 kiểm tra) |
| 4 | Kiểm tra hợp lệ bộ dữ liệu (schema + tham chiếu) + API nháp/xuất bản | xong: `core/dataset-schema.ts` (mô tả trường + Zod + tham chiếu/nghiệp vụ, lỗi theo đường dẫn), `core/dataset-refs.ts`, `disabled` (ngừng dùng) lọc trong proxy + công nợ, `/api/dataset/draft` (POST đọc, PUT lưu / bắt đầu lại), `/api/dataset/publish` (một transaction); test `dataset-schema.test.ts` (18), `dataset-publish.db.test.ts` (5) |
| 5 | Trang Thiết kế dữ liệu (biểu mẫu, tìm/lọc, nhân bản, ngừng dùng, lỗi tại trường, lưu nháp, áp dụng) | xong: `components/DataDesigner.tsx`, route `(wallet)/thu-nghiem/du-lieu`; WalletApp context thêm `switchSession`, `momoPending` (từ OrderPanel `onMomoWait`), `designer` (giữ nháp đang sửa khi chuyển trang); ToolsPage bật nút, chặn Đặt lại/Phiên mới khi chờ MoMo; `api()` nhận PUT; kịch bản trình duyệt `designer` 9/9 (thêm thành phố, nhân bản + sửa chuyến, lỗi giá âm tại trường, lưu nháp, áp dụng, nhập tay + tìm + trả chuyến mới 320.000đ) |
| 6 | Bộ dữ liệu mặc định đa dạng hơn | xong: thêm Vũng Tàu, Cần Thơ + 6 chuyến (dưới/bằng/trên mốc 400k, cùng giá khác nhà xe/sơ đồ, hết tầng dưới, hết chỗ, chiều về); phim Gió Bấc + 3 suất (phụ đề/lồng tiếng/3D gần kín) + combo; Nhà bố + 3 hóa đơn (chưa trả trên 500k, đã trả); gói VTL_ST15K_GH tự gia hạn; liên hệ Em gái (VinaPhone). Mọi mã cũ giữ nguyên; test cập nhật danh sách lựa chọn; `pnpm eval:verify` giống báo cáo đã commit; `pnpm eval:intent` 86/86 |
| 7 | Kiểm thử đầu-cuối, cập nhật hướng dẫn/README | xong: 13 kịch bản trình duyệt qua (nav 25, scenarios 42, urlstate 19, busmap 7, expiry 5, whyfits 5, guide 5, datareceipt 2, intent-ui 17, paylatest 9, designer 10, header 4, bàn phím 3) + designer trên điện thoại 360/390px; `/huong-dan` và README cập nhật; tsc, lint, build sạch; `pnpm test` 533/533 |

## Migration

- `drizzle/0002_datasets.sql`: thêm bảng `dataset_versions`, `dataset_drafts`, cột `sessions.dataset_version_id` (nullable, khóa ngoại).
  Chỉ thêm, không xoá. **Đã chạy** trên database Docker ở máy: `vi_uy_quyen` (14 phiên giữ nguyên) và `vi_test`.
  **Chưa chạy** trên Supabase (`.env.local` DATABASE_URL trỏ Supabase: không chạy `pnpm db:migrate` mặc định).
  Lệnh đã dùng: `DIRECT_URL="postgresql://postgres:postgres@localhost:5434/<db>" pnpm exec drizzle-kit migrate`.

## Kiểm tra đã chạy

- Chặng 1: `pnpm test` 498/498 (thêm 5 test ngữ cảnh bộ dữ liệu; proxy chặn ghi).
- Chặng 4: `pnpm test` 533/533; thêm 18 test kiểm tra bộ dữ liệu, 5 test database nháp/xuất bản (đã sửa một kiểm tra đếm tổng không an toàn khi các file test chạy song song).
- Chặng 3: `pnpm test` 510/510; kịch bản trình duyệt paylatest 9/9 (CHẶN khi tăng giá, CẦN LÀM RÕ khi bỏ mã giường qua MoMo, đơn mới hợp lệ phải duyệt lại rồi trả được).
- Chặng 2: `pnpm test` 503/503 (thêm 5 test database: bộ tùy chỉnh đi qua search/order/verify/pay, cô lập phiên, catalog, reset, phiên cũ).

## Giới hạn còn lại

- Chưa chạy migration 0002 trên Supabase (cần `pnpm db:migrate` một lần trước khi deploy); chưa deploy.
- MoMo chỉ kiểm bằng giả lập (chặn fetch / phản hồi giả trong trình duyệt), chưa thử cổng sandbox thật.
- Mỗi phiên có một bản nháp; không có lịch sử nhiều phiên bản để quay lại một phiên bản đã xuất bản cụ thể (có "Lấy lại bộ của phiên", "Bắt đầu từ bộ mặc định").
- Không sửa được danh mục cố định (nhà xe, rạp, đơn vị thu, nhà mạng, sơ đồ ghế) theo thiết kế.
- Danh mục trên giao diện được tải lại khi đổi phiên; tab đang mở ở phiên cũ (tab khác) không tự cập nhật.

## Bước tiếp theo

Tất cả chặng đã xong và đã kiểm chứng. Chờ người dùng xem, push và tạo PR.
