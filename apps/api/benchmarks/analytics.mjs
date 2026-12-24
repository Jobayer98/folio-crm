import "reflect-metadata";
import { writeFileSync } from "node:fs";
import { createApp } from "../dist/app.js";
import { freePort } from "../tests/free-port.mjs";
import { client, startStack } from "../tests/stack.mjs";
import { percentile, seedLarge } from "./dataset.mjs";

// TC-ANL-006: how long lists, filters, search and reports take on a large workspace, and the plans PostgreSQL chooses.
// Not part of `pnpm test`: it takes minutes and its numbers depend on the machine. Run it after `pnpm build` with
//   node apps/api/benchmarks/analytics.mjs [plans.txt]
// It starts its own PostgreSQL and Redis, fills one workspace to the target size and a second one beside it, asks
// every question through the API as an Owner, a Manager and a Rep, and prints percentiles. With a file name it also
// writes the plan of every statement, as run by the application role under row-level security.

// The target is 100,000 records in a workspace; BENCH_SCALE=3 shows what is left beyond it. BENCH_ONLY is a pattern of
// question names, BENCH_ROUNDS how often each is asked, and BENCH_SQL a statement to try before measuring.
const scale = Number(process.env.BENCH_SCALE ?? 1);
const size = Object.fromEntries(Object.entries({ leads: 30_000, contacts: 30_000, companies: 10_000, deals: 30_000 }).map(([kind, n]) => [kind, n * scale]));
const rounds = Number(process.env.BENCH_ROUNDS ?? 30);
const plansFile = process.argv[2];

const steps = [];
const stack = await startStack({ after: (step) => steps.push(step) }, "folio_bench");
const { appRole, redisCommand, postgresContainer, cleanup, exec } = stack;
const superuser = (statement) =>
  exec("docker", ["exec", postgresContainer.getId(), "psql", "-U", "postgres", "-d", "folio_bench", "-v", "ON_ERROR_STOP=1", "-c", statement]);

const W = "/api/v1/workspaces/{workspaceId}";

try {
  const started = Date.now();
  const { large, people } = await seedLarge(stack, size);
  console.log(`Seeded in ${Math.round((Date.now() - started) / 1000)} s: ${JSON.stringify(size)} in one workspace, three tenths of that in another.`);
  if (process.env.BENCH_SQL) await superuser(process.env.BENCH_SQL);
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const year = { from: "", to: "" };
  const today = new Date();
  year.to = today.toISOString().slice(0, 10);
  year.from = new Date(today.getTime() - 364 * 86_400_000).toISOString().slice(0, 10);
  const query = (entity, body) => ["POST", `/${entity}/query`, body];
  const leaf = (field, operator, value) => ({ field, operator, value });
  const all = (...children) => ({ filter: { op: "and", children } });
  const questions = {
    "List leads, newest first": ["GET", "/leads"],
    "List contacts, newest first": ["GET", "/contacts"],
    "List contacts by text": ["GET", "/contacts?q=hartwell"],
    "Filter leads: status and created": query("leads", all(leaf("status", "eq", "NEW"), leaf("createdAt", "gte", year.from))),
    "Filter leads: one owner": query("leads", all(leaf("owner", "eq", large.memberships[2]))),
    "Filter contacts: last name contains": query("contacts", all(leaf("lastName", "contains", "artwe"))),
    "Filter contacts: or, by name": query("contacts", { filter: { op: "or", children: [leaf("lastName", "eq", "Kim"), leaf("email", "contains", "person77")] }, sort: [{ field: "lastName", direction: "asc" }] }),
    "Filter deals: open, by amount": query("deals", { ...all(leaf("state", "eq", "open"), leaf("amount", "gte", "40000")), sort: [{ field: "amount", direction: "desc" }] }),
    "Filter deals: closed this year": query("deals", { ...all(leaf("state", "in", ["won", "lost"]), leaf("closedAt", "gte", year.from)), sort: [{ field: "closedAt", direction: "desc" }] }),
    "Search: common text": ["POST", "/search", { q: "an" }],
    "Search: one name": ["POST", "/search", { q: "lena hartwell" }],
    "Search: no match": ["POST", "/search", { q: "zzqx" }],
    "Dashboard, one year": ["GET", `/reports/dashboard?${new URLSearchParams(year)}`],
    "Funnel": ["GET", `/reports/funnel?pipelineId=${large.pipeline}`],
    "Stage duration, last 31 days": ["GET", `/reports/stage-duration?${new URLSearchParams({ from: new Date(today.getTime() - 30 * 86_400_000).toISOString().slice(0, 10), to: year.to, pipelineId: large.pipeline })}`],
    "Stage duration, one year": ["GET", `/reports/stage-duration?${new URLSearchParams({ ...year, pipelineId: large.pipeline })}`],
  };
  const ask = async ([method, path, body], as) => {
    const begun = performance.now();
    const res = await call(method, `${W}${path.split("?")[0]}`, { path: `/api/v1/workspaces/${large.id}${path}`, as, body });
    const took = performance.now() - begun;
    if (res.status !== 200) throw new Error(`${path}: ${res.status} ${JSON.stringify(res.body)}`);
    return took;
  };

  const only = process.env.BENCH_ONLY ? new RegExp(process.env.BENCH_ONLY) : /./;
  const rows = [];
  for (const [name, question] of Object.entries(questions).filter(([key]) => only.test(key))) {
    for (const [role, as] of Object.entries(people)) {
      const times = [];
      for (let i = 0; i < rounds + 2; i += 1) {
        // The report limit would stop the count; emptying Redis is not part of the time.
        if (path(question).startsWith("/reports")) await redisCommand("FLUSHALL");
        const took = await ask(question, as);
        if (i >= 2) times.push(took);
      }
      times.sort((a, b) => a - b);
      rows.push({ question: name, role, p50: Math.round(percentile(times, 0.5)), p95: Math.round(percentile(times, 0.95)), max: Math.round(times.at(-1)) });
    }
  }
  console.table(rows);

  if (plansFile) {
    // New connections of the application role log every statement with its plan.
    // The helper's own connection is cut together with the pool's.
    appRole.on("error", () => {});
    await superuser("alter role folio_app set session_preload_libraries = 'auto_explain'");
    for (const setting of ["log_min_duration = 0", "log_analyze = on", "log_buffers = on", "log_nested_statements = off"]) {
      await superuser(`alter role folio_app set auto_explain.${setting}`);
    }
    await superuser("select pg_terminate_backend(pid) from pg_stat_activity where usename = 'folio_app' and state = 'idle'");
    let text = "";
    for (const [name, question] of Object.entries(questions).filter(([key]) => only.test(key))) {
      for (const [role, as] of Object.entries(people)) {
        const since = new Date().toISOString();
        await redisCommand("FLUSHALL");
        await ask(question, as);
        await new Promise((resolve) => setTimeout(resolve, 300));
        const { stderr } = await exec("docker", ["logs", "--since", since, postgresContainer.getId()], { maxBuffer: 1 << 28 });
        text += `\n######## ${name} (${role})\n${stderr}`;
      }
    }
    writeFileSync(plansFile, text);
    console.log(`Plans written to ${plansFile}`);
  }
} finally {
  for (const step of steps.reverse()) await step();
}

function path([, value]) {
  return value;
}
