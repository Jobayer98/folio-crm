import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { readDatabaseEnv } from "@folio/config/env";
import { and, eq, isNotNull, notInArray, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { type PlanRow, readPlanFile } from "./billing-plans.js";
import { billingPlanVersions as versions, billingPlans, type PlanModule } from "./schema/billing.js";
import { platformSettings } from "./schema/platform.js";

/** What is sold until someone chooses otherwise: every module that is built. */
const modules: PlanModule[] = ["contacts", "leads", "deals", "activities", "reports", "customization", "imports", "files", "conversations", "lead_capture", "automation", "sales_operations", "api", "calendar", "marketing", "support"];
const NOTE = "From the plan file";

const versionOf = ({ name, interval, priceMinor, entitlements, sample, providerPriceId }: PlanRow) => ({
  name, entitlements, sample,
  monthlyMinor: interval === "MONTH" ? priceMinor : null,
  yearlyMinor: interval === "YEAR" ? priceMinor : null,
  monthlyPriceId: interval === "MONTH" ? providerPriceId : null,
  yearlyPriceId: interval === "YEAR" ? providerPriceId : null,
});

/**
 * Makes the plans what the plan file says: `BILLING_PLANS_FILE`, or the samples. It is for the first setup: once someone
 * wrote a plan or chose the default one in the platform admin, plans are changed there and this stops. A plan with other
 * contents gets a new version, and workspaces keep the one they have. A plan that is no longer in the file is not offered
 * any more. Runs as the migration role. Repeating it changes nothing.
 */
async function main() {
  const path = process.env.BILLING_PLANS_FILE || fileURLToPath(new URL("../billing-plans.sample.json", import.meta.url));
  const plans = readPlanFile(JSON.parse(await readFile(path, "utf8")));
  const client = new pg.Client({ ...readDatabaseEnv(process.env, "migration"), connectionTimeoutMillis: 5000, statement_timeout: 60000 });
  await client.connect();
  try {
    await drizzle(client).transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(187411, 2)`);
      const [own] = await tx.select({ code: versions.planCode }).from(versions).where(or(isNotNull(versions.publishedBy), eq(versions.state, "DRAFT"))).limit(1);
      const [chosen] = await tx.select({ values: platformSettings.values }).from(platformSettings).where(eq(platformSettings.section, "subscriptions"));
      if (own || chosen?.values?.defaultPlan) throw new Error("Plans are managed in the platform admin on this server. Change them there; the plan file is only for the first setup.");
      const known = new Map((await tx.select().from(billingPlans)).map((plan) => [plan.code, plan]));
      const inUse = new Map((await tx.select().from(versions).where(eq(versions.state, "PUBLISHED"))).map((version) => [version.planCode, version]));
      // Only one plan may be the default at any moment, so the old one gives way first.
      await tx.update(billingPlans).set({ isDefault: false }).where(eq(billingPlans.isDefault, true));
      await tx.update(billingPlans).set({ active: false, updatedAt: sql`now()` }).where(and(eq(billingPlans.active, true), notInArray(billingPlans.code, plans.map(({ code }) => code))));
      for (const plan of plans) {
        const { code, name, currency, isDefault } = plan;
        const before = known.get(code);
        // Every version and every figure of a plan is in one currency.
        if (before && before.currency !== currency) throw new Error(`${code} is sold in ${before.currency}. Give the plan in ${currency} another code.`);
        const set = { name, isDefault, active: true, updatedAt: sql`now()` };
        await tx.insert(billingPlans).values({ code, currency, ...set }).onConflictDoUpdate({ target: billingPlans.code, set });
        const current = inUse.get(code);
        const { monthlyPriceId, yearlyPriceId, ...contents } = versionOf(plan);
        if (current && Object.entries(contents).every(([key, value]) => isDeepStrictEqual(current[key as keyof typeof contents], value))) {
          await tx.update(versions).set({ monthlyPriceId, yearlyPriceId }).where(eq(versions.id, current.id));
          continue;
        }
        if (current) await tx.update(versions).set({ state: "SUPERSEDED" }).where(eq(versions.id, current.id));
        await tx.insert(versions).values({ planCode: code, number: (current?.number ?? 0) + 1, state: "PUBLISHED", note: NOTE, modules, ...contents, monthlyPriceId, yearlyPriceId, publishedAt: sql`now()` });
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
