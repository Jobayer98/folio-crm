import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { readDatabaseEnv } from "@folio/config/env";
import { notInArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { readPlanFile } from "./billing-plans.js";
import { billingPlans } from "./schema/billing.js";

/**
 * Makes the plan table what the plan file says: `BILLING_PLANS_FILE`, or the samples. A plan that is no longer in the
 * file is not offered any more; workspaces that have it keep it. Runs as the migration role, because the application
 * may only read plans. Repeating it changes nothing.
 */
async function main() {
  const path = process.env.BILLING_PLANS_FILE || fileURLToPath(new URL("../billing-plans.sample.json", import.meta.url));
  const plans = readPlanFile(JSON.parse(await readFile(path, "utf8")));
  const client = new pg.Client({ ...readDatabaseEnv(process.env, "migration"), connectionTimeoutMillis: 5000, statement_timeout: 60000 });
  await client.connect();
  try {
    await drizzle(client).transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(187411, 2)`);
      // Only one row may be the default or have a given price at any moment, so the old ones give way first.
      await tx.update(billingPlans).set({ isDefault: false, providerPriceId: null });
      await tx.update(billingPlans).set({ active: false, updatedAt: sql`now()` }).where(notInArray(billingPlans.code, plans.map(({ code }) => code)));
      for (const { code, ...values } of plans) {
        const set = { ...values, active: true, updatedAt: sql`now()` };
        await tx.insert(billingPlans).values({ code, ...set }).onConflictDoUpdate({ target: billingPlans.code, set });
      }
    });
    console.log(`Plans are current: ${plans.map(({ code }) => code).join(", ")}${plans[0]?.sample ? " (samples)" : ""}.`);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "The plans could not be written.");
  process.exitCode = 1;
});
