import { readPoolEnv, readRelayEnv } from "@folio/config/env";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

/** Reports how long each statement took, also when it failed; never which statement it was. */
export type QueryObserver = (durationMs: number, failed: boolean) => void;

function observedClient(observe: QueryObserver) {
  return class extends pg.Client {
    // biome-ignore lint/suspicious/noExplicitAny: the driver overloads `query` with promises, callbacks and streams.
    override query(...args: any[]): any {
      const started = performance.now();
      const done = (failed: boolean) => observe(performance.now() - started, failed);
      const last = args.length - 1;
      const callback = args[last];
      if (typeof callback === "function") {
        args[last] = (...result: unknown[]) => {
          done(Boolean(result[0]));
          callback(...result);
        };
      }
      const pending = Reflect.apply(super.query, this, args);
      if (typeof callback !== "function" && typeof pending?.then === "function") {
        pending.then(() => done(false), () => done(true));
      }
      return pending;
    }
  };
}

/** A pool for the application's role, or for the outbox relay's own narrow role. */
export function createDatabase(env: NodeJS.ProcessEnv, role: "runtime" | "relay" = "runtime", observe?: QueryObserver) {
  const pool = new pg.Pool({
    ...(role === "relay" ? readRelayEnv(env) : readPoolEnv(env)),
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
    lock_timeout: 5000,
    ...(observe ? { Client: observedClient(observe) } : {}),
  });
  pool.on("error", () => console.error("Idle PostgreSQL connection lost"));
  const probe = { text: "SELECT 1", query_timeout: 2000 };
  return {
    db: drizzle(pool),
    /**
     * Connections in use, idle, and requests waiting for one. The pool also counts a request for the moment until it
     * gets a free or a new connection; only those beyond that are waiting.
     */
    connections: () => ({
      in_use: pool.totalCount - pool.idleCount,
      idle: pool.idleCount,
      waiting: Math.max(0, pool.waitingCount - pool.idleCount - (pool.options.max - pool.totalCount)),
    }),
    ping: () => pool.query(probe),
    close: () => pool.end(),
  };
}
