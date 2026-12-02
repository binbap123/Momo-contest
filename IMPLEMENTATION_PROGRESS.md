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
| 4 | Kiểm tra hợp lệ bộ dữ liệu (schema + tham chiếu) + API nháp/xuất bản | đang làm |
| 5 | Trang Thiết kế dữ liệu (biểu mẫu, tìm/lọc, nhân bản, ngừng dùng, lỗi tại trường, lưu nháp, áp dụng) | chưa |
| 6 | Bộ dữ liệu mặc định đa dạng hơn | chưa |
| 7 | Kiểm thử đầu-cuối, cập nhật hướng dẫn/README | chưa |

## Migration

- `drizzle/0002_datasets.sql`: thêm bảng `dataset_versions`, `dataset_drafts`, cột `sessions.dataset_version_id` (nullable, khóa ngoại).
  Chỉ thêm, không xoá. **Đã chạy** trên database Docker ở máy: `vi_uy_quyen` (14 phiên giữ nguyên) và `vi_test`.
  **Chưa chạy** trên Supabase (`.env.local` DATABASE_URL trỏ Supabase: không chạy `pnpm db:migrate` mặc định).
  Lệnh đã dùng: `DIRECT_URL="postgresql://postgres:postgres@localhost:5434/<db>" pnpm exec drizzle-kit migrate`.

## Kiểm tra đã chạy

- Chặng 1: `pnpm test` 498/498 (thêm 5 test ngữ cảnh bộ dữ liệu; proxy chặn ghi).
- Chặng 3: `pnpm test` 510/510; kịch bản trình duyệt paylatest 9/9 (CHẶN khi tăng giá, CẦN LÀM RÕ khi bỏ mã giường qua MoMo, đơn mới hợp lệ phải duyệt lại rồi trả được).
- Chặng 2: `pnpm test` 503/503 (thêm 5 test database: bộ tùy chỉnh đi qua search/order/verify/pay, cô lập phiên, catalog, reset, phiên cũ).

## Bước tiếp theo

Chặng 4: `core/dataset-schema.ts` (Zod + kiểm tra tham chiếu, lỗi theo đường dẫn trường), API `/api/dataset/draft` (đọc/lưu nháp theo phiên), `/api/dataset/publish` (kiểm tra, tạo phiên bản bất biến + phiên mới trong một transaction).
