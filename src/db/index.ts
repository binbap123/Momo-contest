import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

// Transaction pooler không hỗ trợ prepared statement -> prepare: false.
// Tạo kết nối lười: `next build` import module này mà không cần DATABASE_URL.
type Db = ReturnType<typeof drizzle<typeof schema>>;
let instance: Db | undefined;

export function getDb(): Db {
  if (!instance) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("Thiếu biến môi trường DATABASE_URL.");
    instance = drizzle(postgres(url, { prepare: false }), { schema });
  }
  return instance;
}

export const db = new Proxy({} as Db, {
  get: (_t, prop) => {
    const real = getDb();
    const value = Reflect.get(real, prop);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

/** Kiểu của `tx` trong db.transaction(async (tx) => ...). */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
