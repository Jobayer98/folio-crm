import "reflect-metadata";
import { createRequire } from "node:module";
import { cpus, totalmem } from "node:os";
import { freePort } from "../tests/free-port.mjs";
import { client, startStack } from "../tests/stack.mjs";
import { seedLarge } from "./dataset.mjs";
import { memoryOf, sleep, start as startService, summary } from "./service.mjs";

// The product under load, against the targets in docs/requirements.md and section K of each specification. Not part of
// `pnpm test`. Run it after `pnpm build` with
//   node apps/api/benchmarks/load.mjs
// It starts its own PostgreSQL and Redis, the API and the worker as processes of their own, and fills one workspace to
// the target size. First one person asks each question alone; then groups of people work at the same time.
// LOAD_POOLS lists DB_POOL_MAX values to try one after another on the same data; repeat them, as in 5,10,5,10, because the
// machine itself gets faster and slower. Nothing else may run meanwhile: the load of the machine is printed first.
// LOAD_STEPS lists "people:seconds between two actions"; LOAD_SECONDS is the time measured for each.
// A soak is one long step without the first part. LOAD_WINDOW, in seconds, then also prints each stretch of that length
// with the memory of the processes and the events waiting:
//   BENCH_ROUNDS=0 LOAD_STEPS=100:5 LOAD_SECONDS=3600 LOAD_WINDOW=300 node apps/api/benchmarks/load.mjs
const load = (process.env.LOAD_STEPS ?? "100:10,100:5,100:2,200:2").split(",").map((step) => step.split(":").map(Number));
const pools = (process.env.LOAD_POOLS ?? "5").split(",").map(Number);
const seconds = Number(process.env.LOAD_SECONDS ?? 60);
const window = Number(process.env.LOAD_WINDOW ?? 0);
const rounds = Number(process.env.BENCH_ROUNDS ?? 30);
const auditEntries = Number(process.env.BENCH_AUDIT ?? 1_000_000);
const argon2 = createRequire(new URL("../package.json", import.meta.url))("@node-rs/argon2");
const W = "/api/v1/workspaces/{workspaceId}";
const pick = (list) => list[Math.floor(Math.random() * list.length)];

const steps = [];
const stack = await startStack({ after: (step) => steps.push(step) }, "folio_load");
const { admin, user, workspace, redisCommand, cleanup } = stack;

async function seed() {
  const { large, people } = await seedLarge(stack, { leads: 30_000, contacts: 30_000, companies: 10_000, deals: 30_000 });
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  // A company with 500 related records and 20,000 activities.
  const { id: busy } = await one("select id from companies where workspace_id = $1 and archived_at is null limit 1", [large.id]);
  await admin.query("update contacts set company_id = $2 where id in (select id from contacts where workspace_id = $1 and archived_at is null limit 250)", [large.id, busy]);
  await admin.query("update deals set company_id = $2 where id in (select id from deals where workspace_id = $1 and archived_at is null limit 250)", [large.id, busy]);
  await admin.query(
    `insert into activities (workspace_id, type, subject, occurred_at, author_membership_id, company_id)
     select $1, 'CALL', 'Call ' || n, now() - n * interval '1 minute', $2, $3 from generate_series(1, 20000) n`, [large.id, large.memberships[0], busy]);
  // A pipeline with 5,000 open deals.
  const { id: board } = await one("insert into pipelines (workspace_id, name) values ($1, 'Busy board') returning id", [large.id]);
  const stages = [];
  for (const [i, [name, category, probability]] of [["New", "OPEN", 10], ["Qualified", "OPEN", 30], ["Proposal", "OPEN", 60], ["Won", "WON", 100], ["Lost", "LOST", 0]].entries()) {
    stages.push((await one("insert into pipeline_stages (workspace_id, pipeline_id, name, category, probability, position) values ($1, $2, $3, $4, $5, $6) returning id", [large.id, board, name, category, probability, i + 1])).id);
  }
  await admin.query(
    `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order)
     select $1, $2, ($3::uuid[])[1 + n % 3], 'Board deal ' || n, n, ($4::uuid[])[1 + n % 50], n * 1024 from generate_series(1, 5000) n`, [large.id, board, stages.slice(0, 3), large.memberships]);
  await admin.query(
    `insert into deal_history (workspace_id, deal_id, sequence, kind, pipeline_id, to_stage_id, to_category, to_probability, amount)
     select $1, id, 1, 'CREATED', $2, stage_id, 'OPEN', 10, amount from deals where pipeline_id = $2`, [large.id, board]);
  await admin.query(
    `insert into audit_logs (workspace_id, occurred_at, actor_type, actor_membership_id, action, entity_type, entity_id, changes)
     select $1, now() - n * interval '1 minute', 'MEMBER', ($2::uuid[])[1 + n % 50], (array['lead.updated', 'deal.moved', 'contact.created', 'company.updated'])[1 + n % 4],
       (array['lead', 'deal', 'contact', 'company'])[1 + n % 4], gen_random_uuid(), '{"status": {"old": "NEW", "new": "CONTACTED"}}'
     from generate_series(1, ${auditEntries}) n`, [large.id, large.memberships]);
  // Twenty small workspaces of five people, as most customers are.
  const small = [];
  for (let i = 0; i < 20; i += 1) {
    const members = [];
    for (let j = 0; j < 5; j += 1) members.push({ user: await user(`Small ${i} ${j}`), role: j ? "REP" : "OWNER" });
    small.push({ ...(await workspace(`Small ${i}`, members)), members });
    await admin.query("insert into leads (workspace_id, last_name, email, source, owner_membership_id) select $1, 'Lead ' || n, 'l' || n || '@example.test', 'REFERRAL', ($2::uuid[])[1 + n % 5] from generate_series(1, 300) n", [small[i].id, small[i].memberships]);
  }
  await admin.query("vacuum analyze");
  const ids = async (kind, workspaceId) => (await admin.query(`select id from ${kind} where workspace_id = $1 and archived_at is null limit 500`, [workspaceId])).rows.map((r) => r.id);
  for (const ws of [large, ...small]) ws.leads = await ids("leads", ws.id);
  large.contacts = await ids("contacts", large.id);
  large.companies = await ids("companies", large.id);
  const { rows: members } = await admin.query("select u.id, u.name, m.id as membership from workspace_memberships m join users u on u.id = m.user_id where m.workspace_id = $1", [large.id]);
  return { large, people, small, busy, board, stages, members };
}

const start = (script, ready, env) => startService(cleanup, script, ready, env);

try {
  console.log(`Machine: ${cpus()[0].model.trim()}, ${cpus().length} threads, ${Math.round(totalmem() / 2 ** 30)} GB. PostgreSQL, Redis, the services and this driver share it.`);
  const busyFor = (cpu) => cpu.times.user + cpu.times.sys + cpu.times.irq;
  const before = cpus();
  await sleep(5_000);
  const shares = cpus().map((cpu, i) => (busyFor(cpu) - busyFor(before[i])) / (busyFor(cpu) - busyFor(before[i]) + cpu.times.idle - before[i].times.idle));
  console.log(`The processor was ${Math.round((shares.reduce((a, b) => a + b, 0) / shares.length) * 100)} % busy with the containers just started and nothing asked of them.`);
  const started = Date.now();
  const data = await seed();
  console.log(`Seeded in ${Math.round((Date.now() - started) / 1000)} s: 100,000 records, 20,000 activities on one company, 5,000 open deals on one board, ${auditEntries} audit entries.`);
  const { large, people, small } = data;
  const metricsPort = 19_464;
  const startApi = async (pool) => start("apps/api/dist/main.js", /listening at (http:\S+)/, { API_PORT: String(await freePort()), METRICS_PORT: String(metricsPort), DB_POOL_MAX: String(pool), NODE_ENV: "test" });
  let api = await startApi(pools[0]);
  const worker = await start("apps/worker/dist/main.js", /Worker (running)/, { WORKER_HEALTH_PORT: "0", NODE_ENV: "test" });
  let call = await client(api.url);
  const ask = async (as, ws, method, path, { body, ids = {}, query = "", headers, contract = false } = {}) => {
    const begun = performance.now();
    const at = `${W}${path}`.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...ids })[key]);
    const res = await call(method, `${W}${path}`, { path: at + query, as, body, headers, contract });
    return { ms: performance.now() - begun, status: res.status, data: res.body?.data, code: res.body?.error?.code, details: res.body?.error };
  };
  const need = (res, ...allowed) => {
    if (!allowed.includes(res.status)) throw new Error(`${res.status} ${res.code} ${JSON.stringify(res.details ?? "")}`);
    return res;
  };

  // One person at a time.
  const alone = [];
  const measure = async (name, target, question) => {
    const times = [];
    for (let i = -3; i < rounds; i += 1) {
      const res = await question(i);
      if (i >= 0) times.push(res.ms);
    }
    const { n: _n, ...row } = summary(times);
    alone.push({ question: name, ...row, target, met: row.p95 <= target });
  };
  const owner = people.Owner;
  let serial = 0;
  const unique = () => {
    serial += 1;
    return `${serial}-${Math.random().toString(36).slice(2, 8)}`;
  };
  for (const kind of ["leads", "contacts", "companies"]) {
    const id = { leads: "leadId", contacts: "contactId", companies: "companyId" }[kind];
    await measure(`${kind}: first page`, 300, async () => need(await ask(owner, large, "GET", `/${kind}`), 200));
    await measure(`${kind}: one record`, 300, async () => need(await ask(owner, large, "GET", `/${kind}/{${id}}`, { ids: { [id]: pick(large[kind]) } }), 200));
  }
  await measure("contact duplicate hints", 150, async (i) => {
    if (i % 25 === 0) await redisCommand("FLUSHALL");
    return need(await ask(owner, large, "GET", "/contacts/duplicates", { query: `?email=person${1 + Math.floor(Math.random() * 30_000)}@example.test` }), 200);
  });
  await measure("timeline of a busy company", 300, async () => need(await ask(owner, large, "GET", "/timeline", { query: `?targetType=company&targetId=${data.busy}` }), 200));
  await measure("board with 5,000 open deals", 500, async () => need(await ask(owner, large, "GET", "/pipelines/{pipelineId}/board", { ids: { pipelineId: data.board } }), 200));
  const { rows: cards } = await admin.query("select id from deals where pipeline_id = $1 limit 200", [data.board]);
  await measure("move a deal", 300, async () => {
    const deal = need(await ask(owner, large, "GET", "/deals/{dealId}", { ids: { dealId: pick(cards).id } }), 200).data;
    return need(await ask(owner, large, "POST", "/deals/{dealId}/move", { ids: { dealId: deal.id }, body: { expectedVersion: deal.version, targetStageId: data.stages.slice(0, 3).find((s) => s !== deal.stage.id) } }), 200);
  });
  await measure("convert a lead with a deal", 500, async () => {
    const tag = unique();
    const made = need(await ask(owner, large, "POST", "/leads", { body: { lastName: "Convert", email: `${tag}@example.test`, source: "REFERRAL" } }), 201).data;
    const lead = need(await ask(owner, large, "POST", "/leads/{leadId}/transition", { ids: { leadId: made.id }, body: { expectedVersion: made.version, toStatus: "QUALIFIED" } }), 200).data;
    return need(await ask(owner, large, "POST", "/leads/{leadId}/convert", {
      ids: { leadId: lead.id }, headers: { "Idempotency-Key": tag },
      body: { contact: { mode: "create", fields: { lastName: "Convert", email: `${tag}@example.test` } }, company: { mode: "create", fields: { name: `Firm ${tag}` } }, deal: { title: "Converted", amount: "10", pipelineId: data.board, stageId: data.stages[0] } },
    }), 200, 201);
  });
  await measure("audit log: first page", 300, async () => need(await ask(owner, large, "GET", "/audit"), 200));
  await measure("audit log: one member", 300, async () => need(await ask(owner, large, "GET", "/audit", { query: `?actorMembershipId=${pick(large.memberships)}` }), 200));
  await measure("audit log: one kind, one month", 300, async () => {
    const from = new Date(Date.now() - 60 * 864e5);
    return need(await ask(owner, large, "GET", "/audit", { query: `?entityType=deal&from=${from.toISOString().slice(0, 10)}&to=${new Date(from.getTime() + 30 * 864e5).toISOString().slice(0, 10)}` }), 200);
  });
  // A member who never acted: nothing matches, so every entry may have to be looked at.
  const quiet = await user("Quiet");
  const { rows: [{ id: quietId }] } = await admin.query("insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, 'REP') returning id", [large.id, quiet.id]);
  await measure("audit log: a member without entries", 300, async () => need(await ask(owner, large, "GET", "/audit", { query: `?actorMembershipId=${quietId}` }), 200));
  await measure("smallest signed-in request", 50, async () => need(await ask(owner, large, "GET", "/me"), 200));
  const password = `load-${unique()}-password`;
  await admin.query("update users set password_hash = $1 where id = $2", [await argon2.hash(password, { algorithm: 2, memoryCost: 65_536, timeCost: 2, parallelism: 1 }), quiet.id]);
  const signIn = async () => {
    const begun = performance.now();
    const res = await call("POST", "/api/v1/auth/login", { body: { email: quiet.email, password }, contract: false });
    if (res.status !== 200) throw new Error(`login ${res.status}`);
    return { ms: performance.now() - begun };
  };
  await measure("sign in", 1_000, async () => {
    await redisCommand("FLUSHALL");
    return signIn();
  });
  if (rounds > 0) {
    console.log("\nOne person at a time, in milliseconds:");
    console.table(alone);
  }

  // Many at once. Half of them work in the large workspace, the others in the small ones.
  const { rows: sessions } = await admin.query("select m.id, m.user_id from workspace_memberships m where m.workspace_id = $1 and m.role in ('REP', 'MANAGER', 'OWNER') limit 50", [large.id]);
  const { createHash, randomBytes, randomUUID } = await import("node:crypto");
  const digest = (value) => createHash("sha256").update(value).digest("hex");
  const workers = [];
  for (const row of sessions) {
    const access = randomBytes(32).toString("base64url");
    await admin.query("insert into auth_sessions (user_id, family_id, access_hash, refresh_hash, expires_at) values ($1, $2, $3, $4, now() + interval '1 day')", [row.user_id, randomUUID(), digest(access), digest(randomBytes(32).toString("base64url"))]);
    workers.push({ ws: large, as: { cookie: `folio_access=${access}` } });
  }
  // An access token lives 15 minutes and the browser renews it; here every session outlives the run.
  await admin.query("update auth_sessions set created_at = now() + interval '12 hours'");
  const others = small.flatMap((ws) => ws.members.map((m) => ({ ws, as: m.user })));
  const crowd = Array.from({ length: 400 }, (_, i) => (i % 2 ? others[((i - 1) / 2) % others.length] : workers[(i / 2) % workers.length]));
  // What one action asks of the API, as counted in the browser: a list, a record with its timeline, and so on.
  const actions = [
    [30, "list", ["GET", "/leads"]],
    [25, "open a record", (ws) => [["GET", "/leads/{leadId}", { ids: { leadId: pick(ws.leads) } }], ["GET", "/timeline", { query: `?targetType=lead&targetId=${pick(ws.leads)}` }]]],
    [8, "search", () => [["POST", "/search", { body: { q: pick(["lena", "hart", "coffee", "lead 1"]) } }]]],
    [5, "dashboard", () => [["GET", "/reports/dashboard", { query: `?from=${new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}` }]]],
    [7, "board or tasks", (ws) => [ws === large ? ["GET", "/pipelines/{pipelineId}/board", { ids: { pipelineId: data.board } }] : ["GET", "/tasks", { query: "?assignee=me" }]]],
    [15, "create a lead", () => [["POST", "/leads", { body: { lastName: "Load", email: `${unique()}@example.test`, source: "WEBSITE" } }]]],
    [10, "log an activity", (ws) => [["POST", "/activities", { body: { type: "CALL", subject: "Load", target: { type: "lead", id: pick(ws.leads) } } }]]],
  ].map(([weight, name, what]) => ({ weight, name, requests: typeof what === "function" ? what : () => [what] }));
  const total = actions.reduce((sum, a) => sum + a.weight, 0);
  const choose = () => {
    let at = Math.random() * total;
    for (const action of actions) {
      at -= action.weight;
      if (at < 0) return action;
    }
    return actions[0];
  };
  const scrape = async () => (await fetch(`http://127.0.0.1:${metricsPort}/metrics`)).text();
  for (const [round, [pool, count, pause]] of pools.flatMap((pool) => load.map((step) => [pool, ...step])).entries()) {
    if (round > 0 && round % load.length === 0) {
      await api.stop();
      api = await startApi(pool);
      call = await client(api.url);
      // A new process is slow until its code has been used.
      for (let i = 0; i < 100; i += 1) await ask(owner, large, "GET", "/leads");
    }
    const results = new Map();
    const bad = new Map();
    let stretch = { times: [], failed: 0 };
    let measuring = false;
    let stop = false;
    let waiting = 0;
    let inUse = 0;
    const person = async ({ ws, as }) => {
      await sleep(Math.random() * pause * 1000);
      while (!stop) {
        const action = choose();
        for (const [method, path, options] of action.requests(ws)) {
          const res = await ask(as, ws, method, path, options).catch((error) => ({ ms: 0, status: 0, code: error.cause?.code ?? error.message }));
          if (!measuring) continue;
          // A Rep may open a record only within their scope; that 404 is a normal answer.
          if (![200, 201, 404].includes(res.status)) {
            stretch.failed += 1;
            bad.set(`${action.name}: ${res.status} ${res.code}`, (bad.get(`${action.name}: ${res.status} ${res.code}`) ?? 0) + 1);
          } else {
            stretch.times.push(res.ms);
            if (!results.has(action.name)) results.set(action.name, []);
            results.get(action.name).push(res.ms);
          }
        }
        // Between half and one and a half times the pause, as people do not keep step.
        await sleep(pause * 1000 * (0.5 + Math.random()));
      }
    };
    const crowdWork = crowd.slice(0, count).map(person);
    await sleep(pause * 1000 + 3_000);
    measuring = true;
    const from = Date.now();
    const until = from + seconds * 1000;
    let next = from + window * 1000;
    const report = async () => {
      const { times, failed } = stretch;
      stretch = { times: [], failed: 0 };
      const { rows: [events] } = await admin.query("select count(*)::int as waiting, coalesce(extract(epoch from now() - min(occurred_at)), 0)::int as oldest from outbox_events where status = 'PENDING'");
      const [apiMb, workerMb] = [await memoryOf(api.pid), await memoryOf(worker.pid)];
      console.log(JSON.stringify({ minute: Math.round((Date.now() - from) / 60_000), ...summary(times), failed, apiMb, workerMb, eventsWaiting: events.waiting, oldestSeconds: events.oldest }));
    };
    while (Date.now() < until) {
      const text = await scrape();
      const value = (state) => Number(new RegExp(`folio_db_pool_connections\\{[^}]*pool="app"[^}]*state="${state}"[^}]*\\} (\\d+)`).exec(text)?.[1] ?? 0);
      waiting = Math.max(waiting, value("waiting"));
      inUse = Math.max(inUse, value("in_use"));
      if (window && Date.now() >= next) {
        next += window * 1000;
        await report();
      }
      await sleep(500);
    }
    measuring = false;
    stop = true;
    await Promise.all(crowdWork);
    const all = [...results.values()].flat();
    const failed = [...bad.values()].reduce((a, b) => a + b, 0);
    console.log(`\nPool of ${pool}: ${count} people, one action every ${pause} s each, ${seconds} s: ${(all.length / seconds).toFixed(1)} requests a second; ${failed} of ${all.length + failed} failed ${JSON.stringify(Object.fromEntries(bad))}; connections in use up to ${inUse}, requests waiting for one up to ${waiting}.`);
    console.table({ ...Object.fromEntries([...results].map(([name, times]) => [name, summary(times)])), "all requests": summary(all) });
  }
  // Twenty people who see the whole board move its deals, one a second each: a move locks rows that the others want.
  const moves = [];
  const answers = new Map();
  const movedUntil = Date.now() + 20_000;
  await Promise.all(Array.from({ length: 20 }, async () => {
    while (Date.now() < movedUntil) {
      await sleep(500 + Math.random() * 1_000);
      const ids = { dealId: pick(cards).id };
      const deal = await ask(owner, large, "GET", "/deals/{dealId}", { ids });
      const target = pick(data.stages.slice(0, 3).filter((s) => s !== deal.data.stage.id));
      const res = await ask(owner, large, "POST", "/deals/{dealId}/move", { ids, body: { expectedVersion: deal.data.version, targetStageId: target } });
      moves.push(res.ms);
      const answer = `${res.status} ${res.code ?? ""}`.trim();
      answers.set(answer, (answers.get(answer) ?? 0) + 1);
    }
  }));
  console.log(`\n20 people moving deals on one board, one a second each, 20 s: ${JSON.stringify(Object.fromEntries(answers))}`);
  console.table({ "move a deal": summary(moves) });
  const { rows: [queue] } = await admin.query("select count(*)::int as pending from outbox_events where status = 'PENDING'");
  console.log(`Events not yet queued at the end: ${queue.pending}`);
} finally {
  for (const step of steps.reverse()) await step();
}
