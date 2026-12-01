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
    lock_timeout: 5000,
  });
  await client.connect();
  try {
    // Serialize migration runners on this database until the connection closes.
    await client.query("SELECT pg_advisory_lock(187411, 1)");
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
