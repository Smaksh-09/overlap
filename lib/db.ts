import "server-only";
import { attachDatabasePool } from "@vercel/functions";
import { createDatabasePool } from "../db/pool.ts";

let pool: ReturnType<typeof createDatabasePool> | undefined;

export function getDatabasePool() {
  if (!pool) {
    pool = createDatabasePool();
    pool.on("error", () => console.error("An idle PostgreSQL connection failed."));
    if (process.env.VERCEL === "1") attachDatabasePool(pool);
  }
  return pool;
}
