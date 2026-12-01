# Ví Ủy Quyền

Giao việc cho AI bằng tiếng Việt (vé xe, vé phim, tiền điện, tiền nước, gói data 4G/5G). AI lập giấy ủy quyền,
bộ kiểm tra bằng code đối chiếu đơn cuối, ví chỉ ghi nợ khi người dùng duyệt đơn KHỚP.

## Công nghệ

Next.js (App Router) + TypeScript, PostgreSQL trên Supabase, Drizzle ORM, Zod, Gemini qua `@google/genai`, Vitest, Vercel.

## Chạy trên máy (không cần Supabase)

Cần: **Node.js 20+**, **pnpm** (`corepack enable` hoặc `npm i -g pnpm`), **Docker Desktop** đang mở.

```bash
pnpm install
pnpm db:setup     # tạo .env.local, dựng PostgreSQL trong Docker (cổng 5434), tạo bảng
pnpm dev          # mở http://localhost:3000 (cổng bận thì: pnpm dev -p 3100)
pnpm test         # toàn bộ test, gồm cả test ghi nợ trên database test vi_test
```

- **Không cần khóa Gemini** để thử trọn luồng: 4 ô câu mẫu (vé xe, tiền điện/nước, vé phim, gói data) dùng kết quả tách lệnh
  lưu sẵn; câu tự gõ thì app báo và chuyển sang nhập điều kiện bằng tay. Muốn AI đọc câu tự do: điền `GEMINI_API_KEY` và `GEMINI_MODEL` trong `.env.local` (khóa miễn phí ở
  Google AI Studio), rồi chạy lại `pnpm dev`.
- Lần đầu mở trang app tạo một phiên (lưu trong trình duyệt): ví thử nghiệm 5.000.000đ cùng công nợ điện/nước mẫu. Nút **Công cụ**
  (biểu tượng ống nghiệm, góc trên bên phải) có **Đặt lại dữ liệu mẫu** (giữ phiên, nạp lại số dư, công nợ, ghế; xoá biên nhận
  và nhật ký chặn) và **Phiên mới** (một ví khác).
- Dừng database: `pnpm db:down` (dữ liệu giữ lại); xoá hẳn: `docker compose down -v`.
- Bộ đánh giá AI tách lệnh và bộ kiểm tra đơn: xem `eval/README.md`.

### Cách dùng

Luồng có bốn bước, thanh tiến trình ở đầu trang: **Giao việc** → **Xác nhận ủy quyền** → **Chọn kết quả** → **Duyệt thanh toán**.

1. Bấm một ô câu mẫu (chỉ điền câu, chưa gửi) hoặc tự gõ, rồi bấm **Giao việc**.
2. Kiểm tra giấy ủy quyền: ô đỏ là thiếu, ô vàng là AI tự hiểu. Sửa nếu cần rồi bấm **Xác nhận ủy quyền** (chưa trừ tiền;
   giấy ủy quyền có hiệu lực 60 phút, sửa điều kiện sau khi xác nhận thì phải xác nhận lại).
3. Chọn chuyến, suất chiếu (đổi ghế trên sơ đồ), hóa đơn hoặc gói data, rồi bấm **Tạo đơn cuối** / **Tiếp tục**.
4. Ví đối chiếu đơn cuối: **KHỚP** thì duyệt bằng ví thử nghiệm hoặc MoMo sandbox; **CẦN LÀM RÕ** / **CHẶN** thì ví nêu lý do,
   điều kiện và thực tế.

Thử gian lận: ở bước 4 bấm **Mở bảng** (Mô phỏng nhà cung cấp) để đổi đơn như một nhà cung cấp gian lận, đóng bảng rồi bấm
**Kiểm tra lại** hoặc duyệt để xem ví phát hiện. Biên nhận và nhật ký chặn ở cột bên phải (trên điện thoại: nút **Lịch sử**).

### Nhóm phát triển (Supabase)

Đặt `DATABASE_URL` (pooler 6543) và `DIRECT_URL` (cổng 5432) của Supabase trong `.env.local`; khi đó `pnpm db:setup` không đụng
tới Docker. Đổi schema: `pnpm db:generate` rồi `pnpm db:migrate` (một người chạy).

## Thanh toán qua MoMo sandbox

Ở bước duyệt chi, đơn KHỚP có thể trả qua cổng thanh toán MoMo môi trường thử nghiệm (`test-payment.momo.vn`, không dùng tiền thật):

1. Ví chạy lại bộ kiểm tra (`precheck`). Chỉ đơn KHỚP mới được tạo giao dịch MoMo.
2. Trang MoMo mở ở tab mới. Trang thử nghiệm cho chọn thẻ ATM nội địa với thẻ test trong tài liệu MoMo, hoặc quét QR bằng app MoMo bản test.
3. Tab ví hỏi trạng thái MoMo mỗi 3 giây; trang quay về (`/momo/return`) và IPN (`/api/pay/momo/ipn`) cũng chốt giao dịch. Cả ba gọi `pay()`
   nên bộ kiểm tra chạy lại lần cuối và không ghi biên nhận hai lần. Biên nhận ghi mã giao dịch MoMo; số dư thử nghiệm không bị trừ.
4. MoMo đã thu mà ví chặn (đơn đổi trong lúc trả, số tiền lệch) thì ví gọi API hoàn tiền của MoMo.

Lưu ý: cổng thử nghiệm của MoMo trả 403 cho máy chủ ngoài Việt Nam (đã thử Vercel vùng Mỹ và Singapore), nên bản trên Vercel
luôn rơi về ví thử nghiệm. Muốn thử MoMo thật thì chạy `pnpm dev` trên máy ở Việt Nam: tab ví tự hỏi trạng thái nên không cần IPN.

MoMo không trả lời được thì giao diện báo và người dùng vẫn trả bằng ví thử nghiệm như trước. Mặc định dùng khóa test công khai của MoMo;
đặt `MOMO_PARTNER_CODE`, `MOMO_ACCESS_KEY`, `MOMO_SECRET_KEY` để dùng khóa riêng. MoMo chỉ mở cổng thanh toán cho bên ngoài, nên vé, hóa đơn
và gói data vẫn là dữ liệu hư cấu theo đặc tả.
