import { readErasureEnv, readOperatorEnv, readPoolEnv, readRelayEnv } from "@folio/config/env";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

/** Reports how long each statement took, also when it failed; never which statement it was. */
export type QueryObserver = (durationMs: number, failed: boolean) => void;

export interface DatabaseObservers {
  query?: QueryObserver;
  /** A connection ended from the other side: PostgreSQL restarted, or an administrator closed it. */
  connectionLost?: () => void;
}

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

const settings = { runtime: readPoolEnv, relay: readRelayEnv, erasure: readErasureEnv, operator: readOperatorEnv };

/** A pool for the application's role, or for the narrow role of the outbox relay, the erasure runner or the operator console. */
export function createDatabase(env: NodeJS.ProcessEnv, role: keyof typeof settings = "runtime", observers: DatabaseObservers = {}) {
  const pool = new pg.Pool({
    ...settings[role](env),
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
    lock_timeout: 5000,
    // Row security and visibility rules make the planner overrate the cost of short queries. Compiling them took over
    // half a second where running them took a tenth.
    options: "-c jit=off",
    ...(observers.query ? { Client: observedClient(observers.query) } : {}),
  });
  const lost = observers.connectionLost ?? (() => console.error("PostgreSQL connection lost"));
  // The pool listens to idle connections only. One lost in the middle of a transaction would raise an error nobody
  // handles and end the process; with a listener only that transaction fails, and the pool opens a new connection.
  pool.on("connect", (client) => client.on("error", lost));
  pool.on("error", () => {});
  const probe = { text: "SELECT 1", query_timeout: 2000 };
  const db = drizzle(pool);
  // The library takes the connection itself but forgets it when BEGIN fails. Each PostgreSQL interruption would then
  // cost connections until none is left, so the connection is taken and given back here.
  db.transaction = async (work, config) => {
    const client = await pool.connect();
    try {
      return await drizzle(client).transaction(work, config);
    } finally {
      client.release(); // The pool drops one that is no longer usable.
    }
  };
  return {
    db,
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
