# Test

```bash
pnpm test            # = pnpm vitest run
```

`normalize.test.ts`, `verify.test.ts` và `utility.test.ts` chạy không cần database.

`utility.db.test.ts` chạy luồng điện/nước từ đầu đến cuối (tra, tạo đơn, sửa đơn, kiểm tra, ghi nợ) cho các ca
OK-03, OK-04, DI-01, DI-02, NU-01, NU-02, CH-02. Cũng cần `TEST_DATABASE_URL` như dưới đây.

## Test trên database (`wallet.test.ts`, `utility.db.test.ts`)

Test này cần một PostgreSQL **riêng cho test** (không dùng database Supabase đang chạy demo). Không có
`TEST_DATABASE_URL` thì test tự bỏ qua (skip).

**Cách nhanh:** `pnpm db:setup` dựng Postgres trong Docker kèm database `vi_test` đã tạo bảng, và `.env.example` điền sẵn
`TEST_DATABASE_URL`; `pnpm test` tự đọc biến này từ `.env.local`. Tự dựng thì làm như sau:

1. Tạo database test, ví dụ Postgres trên máy: `createdb vi_test`, hoặc một dự án Supabase thứ hai.
2. Áp schema vào database test (chỉ database test):

   ```bash
   DIRECT_URL="postgresql://postgres@localhost:5432/vi_test" pnpm drizzle-kit migrate
   ```

3. Chạy test:

   ```bash
   TEST_DATABASE_URL="postgresql://postgres@localhost:5432/vi_test" pnpm vitest run
   ```

   Trên Windows PowerShell: `$env:TEST_DATABASE_URL="..."; pnpm vitest run`.

Test tạo phiên mới mỗi lần nên chạy lại nhiều lần được; dữ liệu test là hư cấu.
