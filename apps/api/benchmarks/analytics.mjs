import "reflect-metadata";
import { writeFileSync } from "node:fs";
import { createApp } from "../dist/app.js";
import { client, startStack } from "../tests/stack.mjs";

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
const { admin, appRole, user, workspace, redisCommand, postgresContainer, cleanup, exec } = stack;
const superuser = (statement) =>
  exec("docker", ["exec", postgresContainer.getId(), "psql", "-U", "postgres", "-d", "folio_bench", "-v", "ON_ERROR_STOP=1", "-c", statement]);

const words = {
  first: "Amara Ben Chloe Dan Elena Farah George Hana Ivan Julia Kwame Lena Marco Nadia Oscar Priya Quinn Rosa Sam Tara Umar Vera Will Xenia Yusuf Zoe Anders Beatriz Carlos Dina",
  last: "Okafor Smith Garcia Mueller Rossi Tanaka Ahmed Novak Silva Johnson Kim Dubois Andersson Kowalski Brown Petrov Hartwell Nguyen Costa Fischer Ali Moreau Larsen Haddad Walker Ivanova Santos Weber Cohen Murphy",
  trade: "Freight Print Coffee Garden Harbor Marine Dental Travel Textile Glass Solar Timber Music Bakery Fitness Legal Media Design Storage Electric",
  form: "Partners Studio Supply Works Group Trading Services Labs Collective Company",
};
/** A random word of a list; the row number keeps PostgreSQL from picking once for all rows. */
const pick = (list) => `(string_to_array('${words[list]}', ' '))[1 + floor(random() * ${words[list].split(" ").length})::int + 0 * n]`;

async function seed() {
  const owner = await user("Olga Owner");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const others = [];
  for (let i = 0; i < 47; i += 1) others.push(await user(`Member ${i}`));
  const members = [
    { user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
    ...others.map((one) => ({ user: one, role: "REP" })),
  ];
  const large = await workspace("Large", members);
  const beside = await workspace("Beside", [{ user: others[0], role: "OWNER" }]);
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [large.id]);
  for (const [i, id] of large.memberships.slice(1, 11).entries()) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [large.id, team.id, id, i === 0]);
  }
  for (const [ws, share] of [[large, 1], [beside, 0.3]]) {
    const n = (kind) => Math.round(size[kind] * share);
    // One record in fifty has no owner, one in ten is archived, and times spread over two years.
    const owned = `case when random() < 0.02 then null else ($2::uuid[])[1 + floor(random() * ${ws.memberships.length})::int + 0 * n] end`;
    const archived = "case when random() < 0.1 then now() end";
    const created = "now() - random() * interval '730 days'";
    const args = [ws.id, ws.memberships];
    await admin.query("set statement_timeout = 0");
    await admin.query(
      `insert into companies (workspace_id, name, domain, owner_membership_id, archived_at, created_at, updated_at)
       select $1, ${pick("last")} || ' ' || ${pick("trade")} || ' ' || ${pick("form")}, 'company' || n || '.example.test', ${owned}, ${archived}, ${created}, ${created}
       from generate_series(1, ${n("companies")}) n`, args);
    await admin.query(
      `insert into contacts (workspace_id, first_name, last_name, email, job_title, company_id, owner_membership_id, archived_at, created_at, updated_at)
       select $1, ${pick("first")}, ${pick("last")}, 'person' || n || '@example.test', 'Buyer', c.ids[1 + floor(random() * cardinality(c.ids))::int + 0 * n], ${owned}, ${archived}, ${created}, ${created}
       from generate_series(1, ${n("contacts")}) n, (select array_agg(id) ids from companies where workspace_id = $1) c`, args);
    await admin.query(
      `insert into leads (workspace_id, first_name, last_name, company_name, email, source, status, owner_membership_id, archived_at, created_at, updated_at)
       select $1, ${pick("first")}, ${pick("last")}, ${pick("trade")} || ' ' || ${pick("form")}, 'lead' || n || '@example.test', 'REFERRAL', (array['NEW', 'CONTACTED', 'QUALIFIED'])[1 + n % 3], ${owned}, ${archived}, ${created}, ${created}
       from generate_series(1, ${n("leads")}) n`, args);
    const { rows: [pipeline] } = await admin.query("insert into pipelines (workspace_id, name) values ($1, 'Sales') returning id", [ws.id]);
    const stages = [];
    for (const [i, [name, category, probability]] of [["New", "OPEN", 10], ["Qualified", "OPEN", 30], ["Proposal", "OPEN", 50], ["Negotiation", "OPEN", 75], ["Won", "WON", 100], ["Lost", "LOST", 0]].entries()) {
      const { rows: [stage] } = await admin.query(
        "insert into pipeline_stages (workspace_id, pipeline_id, name, category, probability, position) values ($1, $2, $3, $4, $5, $6) returning id",
        [ws.id, pipeline.id, name, category, probability, i + 1]);
      stages.push(stage.id);
    }
    ws.pipeline = pipeline.id;
    ws.stages = stages;
    // Nine deals in ten are closed. Every deal entered the open stages in turn, a day or more apart.
    await admin.query(
      `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, archived_at, created_at, updated_at, sort_order, closed_at, closing_amount)
       select $1, $3, ($4::uuid[])[place], title, amount, owner, archived, created, created, n * 1024, case when place > 4 then created + interval '30 days' end, case when place > 4 then amount end
       from (
         select n, case when random() < 0.1 then 1 + n % 4 else 5 + n % 2 end place, ${pick("trade")} || ' ' || ${pick("form")} || ' ' || n title,
           round((random() * 50000)::numeric, 2) amount, ${owned} owner, ${archived} archived, ${created} - interval '30 days' created
         from generate_series(1, ${n("deals")}) n
       ) d`, [...args, pipeline.id, stages]);
    await admin.query(
      `insert into deal_history (workspace_id, deal_id, sequence, kind, pipeline_id, from_stage_id, to_stage_id, to_category, to_probability, amount, closing_amount, lost_reason, changed_at)
       select $1, d.id, s.n, case when s.n = 1 then 'CREATED' when s.n <= 4 then 'STAGE_CHANGED' else p.category end, $2, case when s.n > 1 then ($3::uuid[])[s.n - 1] end, p.id, p.category, p.probability, d.amount,
         case when s.n = 5 then d.amount end, case when s.n = 5 and p.category = 'LOST' then 'Price' end, d.created_at + (s.n - 1) * interval '7 days'
       from deals d cross join generate_series(1, 5) s(n)
       join pipeline_stages p on p.id = case when s.n < 5 then ($3::uuid[])[s.n] else d.stage_id end
       where d.workspace_id = $1 and s.n <= case when d.closed_at is null then array_position($3::uuid[], d.stage_id) else 5 end`, [ws.id, pipeline.id, stages]);
  }
  await admin.query("vacuum analyze");
  return { large, people: { Owner: owner, Manager: manager, Rep: rep } };
}

const percentile = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)];
const W = "/api/v1/workspaces/{workspaceId}";

try {
  const started = Date.now();
  const { large, people } = await seed();
  console.log(`Seeded in ${Math.round((Date.now() - started) / 1000)} s: ${JSON.stringify(size)} in one workspace, three tenths of that in another.`);
  if (process.env.BENCH_SQL) await superuser(process.env.BENCH_SQL);
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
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
