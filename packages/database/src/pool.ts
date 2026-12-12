import { readPoolEnv, readRelayEnv } from "@folio/config/env";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

/** A pool for the application's role, or for the outbox relay's own narrow role. */
export function createDatabase(env: NodeJS.ProcessEnv, role: "runtime" | "relay" = "runtime") {
  const pool = new pg.Pool({
    ...(role === "relay" ? readRelayEnv(env) : readPoolEnv(env)),
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
    lock_timeout: 5000,
  });
  pool.on("error", () => console.error("Idle PostgreSQL connection lost"));
  const probe = { text: "SELECT 1", query_timeout: 2000 };
  return {
    db: drizzle(pool),
    ping: () => pool.query(probe),
    close: () => pool.end(),
  };
}
