import { sql } from "drizzle-orm";
import { createDatabase } from "./pool.js";

async function main() {
  const database = createDatabase(process.env);
  try {
    await database.db.execute(sql`SELECT 1`);
    console.log("Connected. No seed fixtures are defined for M01.");
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Seed failed");
  process.exitCode = 1;
});
