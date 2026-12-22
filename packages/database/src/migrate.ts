import { fileURLToPath } from "node:url";
import { readDatabaseEnv } from "@folio/config/env";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

async function main() {
  const client = new pg.Client({
    ...readDatabaseEnv(process.env, "migration"),
    connectionTimeoutMillis: 5000,
    statement_timeout: 60000,
  });
  await client.connect();
  try {
    // Serialize migration runners on this database until the connection closes. Another runner may hold the lock for
    // its whole run, so only the statement timeout bounds this wait.
    await client.query("SELECT pg_advisory_lock(187411, 1)");
    // Migration statements give up quickly rather than queue behind live traffic.
    await client.query("SET lock_timeout = '5s'");
    await migrate(drizzle(client), {
      migrationsFolder: fileURLToPath(new URL("../migrations/", import.meta.url)),
    });
    console.log("Database migrations are current.");
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Migration failed");
  process.exitCode = 1;
});
