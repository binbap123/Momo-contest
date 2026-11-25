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
