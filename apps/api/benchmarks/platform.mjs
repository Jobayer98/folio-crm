import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { createApp } from "../dist/app.js";
import { append } from "../dist/audit/public.js";
import { Database } from "../dist/platform/public.js";
import { startStack } from "../tests/stack.mjs";
import { percentile } from "./dataset.mjs";

// What every change pays: the unit of work around it and its audit entry. Not part of `pnpm test`. Run it after
// `pnpm build` with
//   node apps/api/benchmarks/platform.mjs
const rounds = Number(process.env.BENCH_ROUNDS ?? 2_000);
const steps = [];
const { admin, user, workspace, cleanup } = await startStack({ after: (step) => steps.push(step) }, "folio_platform_bench");

async function measure(work) {
  const times = [];
  for (let i = -200; i < rounds; i += 1) {
    const begun = performance.now();
    const own = await work();
    if (i >= 0) times.push(own ?? performance.now() - begun);
  }
  times.sort((a, b) => a - b);
  const ms = (share) => Math.round(percentile(times, share) * 100) / 100;
  return { p50: ms(0.5), p95: ms(0.95), p99: ms(0.99) };
}

try {
  const owner = await user("Owner");
  const ws = await workspace("Bench", [{ user: owner, role: "OWNER" }]);
  const app = await createApp();
  await app.init();
  cleanup.push(() => app.close());
  const database = app.get(Database);
  const context = { workspaceId: ws.id, userId: owner.id };
  const result = {
    "one statement to PostgreSQL and back": await measure(async () => {
      await admin.query("select 1");
    }),
    "empty unit of work with both context values": await measure(() => database.run(context, async () => {})),
    "one audit entry inside a unit of work": await measure(() =>
      database.run({ workspaceId: ws.id }, async (tx) => {
        await tx.execute(sql`select 1`);
        const begun = performance.now();
        await append(tx, { type: "MEMBER", workspaceId: ws.id, membershipId: ws.memberships[0] }, {
          action: "lead.updated",
          entityType: "lead",
          entityId: randomUUID(),
          changes: { status: { old: "NEW", new: "CONTACTED" } },
        });
        return performance.now() - begun;
      }),
    ),
  };
  console.log(`${rounds} rounds each, one at a time, in milliseconds:`);
  console.table(result);
} finally {
  for (const step of steps.reverse()) await step();
}
