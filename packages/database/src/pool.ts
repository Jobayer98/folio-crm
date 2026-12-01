import { readPoolEnv } from "@folio/config/env";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

export function createDatabase(env: NodeJS.ProcessEnv) {
  const pool = new pg.Pool({
    ...readPoolEnv(env),
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
    lock_timeout: 5000,
  });
  pool.on("error", () => console.error("Idle PostgreSQL connection lost"));
  return { db: drizzle(pool), close: () => pool.end() };
}
