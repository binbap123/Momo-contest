# Test

```bash
pnpm test            # = pnpm vitest run
```

`normalize.test.ts` và `verify.test.ts` chạy không cần database.

## Test ghi nợ song song (`wallet.test.ts`)

Test này cần một PostgreSQL **riêng cho test** (không dùng database Supabase đang chạy demo). Không có
`TEST_DATABASE_URL` thì test tự bỏ qua (skip).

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
