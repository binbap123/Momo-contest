# Ví Ủy Quyền

Giao việc cho AI bằng tiếng Việt (vé xe, vé phim, tiền điện, tiền nước, gói data 4G/5G). AI lập giấy ủy quyền,
bộ kiểm tra bằng code đối chiếu đơn cuối, ví chỉ ghi nợ khi người dùng duyệt đơn KHỚP.

## Công nghệ

Next.js (App Router) + TypeScript, PostgreSQL trên Supabase, Drizzle ORM, Zod, Gemini qua `@google/genai`, Vitest, Vercel.

## Chạy trên máy

```bash
pnpm install
cp .env.example .env.local   # điền DATABASE_URL, DIRECT_URL, GEMINI_API_KEY...
pnpm db:generate             # sinh SQL migration từ src/db/schema.ts
pnpm drizzle-kit migrate     # áp vào Supabase (một người chạy sau mỗi lần đổi schema)
pnpm dev
pnpm test                    # vitest; xem tests/README.md để chạy test ghi nợ song song
```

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
