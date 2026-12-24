import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { fakeScanner } from "../tests/file-samples.mjs";
import { freePort } from "../tests/free-port.mjs";
import { client, startStack } from "../tests/stack.mjs";
import { seedConversations, seedLarge } from "./dataset.mjs";
import { memoryOf, sleep, start as startService, summary } from "./service.mjs";

// The features after the MVP on full data, against section K of their specifications: conversations, notifications,
// automation, quote PDFs and imports. Not part of `pnpm test`. Run it after `pnpm build` with
//   node apps/api/benchmarks/post-mvp.mjs
// The API and the worker are processes of their own; virus checks and email go to stand-ins. Nothing else may run.
// BENCH_ONLY names parts to run, as in "conversations,imports"; BENCH_ROUNDS is the number of requests per question,
// BENCH_IMPORTS the number of imports of 10,000 rows, about ten minutes each on a laptop.
const rounds = Number(process.env.BENCH_ROUNDS ?? 30);
const only = process.env.BENCH_ONLY?.split(",");
const wanted = (part) => !only || only.includes(part);
const W = "/api/v1/workspaces/{workspaceId}";
const pick = (list) => list[Math.floor(Math.random() * list.length)];

const steps = [];
const blobDir = mkdtempSync(join(tmpdir(), "folio-bench-"));
steps.push(() => rmSync(blobDir, { recursive: true, force: true }));
const scanner = await fakeScanner();
steps.push(() => scanner.close());
Object.assign(process.env, { BLOB_DIR: blobDir, CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(scanner.port), ERASURE_LEDGER_FILE: join(blobDir, "erasures.jsonl") });

const rowsOut = [];
const result = (question, times, target) => {
  const row = { question, ...summary(times), target };
  row.met = row.p95 <= target;
  rowsOut.push(row);
  console.log(JSON.stringify(row));
};

try {
  const stack = await startStack({ after: (step) => steps.push(step) }, "folio_post_mvp", { mail: true });
  const { admin, workspace, user, cleanup } = stack;
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  console.log(`Machine: ${cpus()[0].model.trim()}, ${cpus().length} threads; everything shares it.`);
  const { large, people } = await seedLarge(stack, { leads: 30_000, contacts: 30_000, companies: 10_000, deals: 30_000 });
  const [ownerId, , repId] = large.memberships;

  if (wanted("conversations")) await seedConversations(admin, large);
  if (wanted("notifications")) {
    // 5,000 notifications for each of the 50 members, the newest 30 unread.
    await admin.query(
      `insert into notifications (workspace_id, recipient_membership_id, kind, subject_type, subject_id, actor_kind, actor_id, event_id, created_at, read_at)
       select $1, m, 'LEAD_ASSIGNED', 'lead', l.ids[1 + (n * 7) % cardinality(l.ids)], 'MEMBER', $3, gen_random_uuid(), now() - n * interval '3 hours', case when n > 30 then now() end
       from unnest($2::uuid[]) m, generate_series(1, 5000) n, (select array_agg(id) ids from leads where workspace_id = $1 and archived_at is null) l`, [large.id, large.memberships, ownerId]);
  }
  // An access token lives 15 minutes and the browser renews it; here every session outlives the run.
  await admin.query("update auth_sessions set created_at = now() + interval '12 hours'");
  await admin.query("vacuum analyze");
  console.log("Seeded.");

  const start = (script, ready, env) => startService(cleanup, script, ready, env);
  const api = await start("apps/api/dist/main.js", /listening at (http:\S+)/, { API_PORT: String(await freePort()), METRICS_PORT: "0", DB_POOL_MAX: "5", NODE_ENV: "test" });
  const worker = await start("apps/worker/dist/main.js", /Worker (running)/, { WORKER_HEALTH_PORT: "0", METRICS_PORT: "0", NODE_ENV: "test" });
  const call = await client(api.url);
  const ask = async (as, method, path, { ids = {}, query = "", ws = large, ...rest } = {}) => {
    const begun = performance.now();
    const at = `${W}${path}`.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...ids })[key]);
    const res = await call(method, `${W}${path}`, { path: at + query, as, contract: false, ...rest });
    if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(res.body?.error)}`);
    return { ms: performance.now() - begun, data: res.body?.data };
  };
  const once = () => ({ headers: { "Idempotency-Key": randomUUID() } });
  const measure = async (name, target, question) => {
    const times = [];
    for (let i = -3; i < rounds; i += 1) {
      const { ms } = await question();
      if (i >= 0) times.push(ms);
    }
    result(name, times, target);
  };
  /** Milliseconds since `begun` until `look` finds something. */
  const until = async (begun, look, limitMs = 60_000) => {
    while (performance.now() - begun < limitMs) {
      if (await look()) return performance.now() - begun;
      await sleep(50);
    }
    throw new Error("Waited too long.");
  };

  if (wanted("conversations")) {
    const inbox = await one("select id from inboxes where workspace_id = $1 and name = 'Inbox 1'", [large.id]);
    for (const [role, as] of Object.entries(people)) {
      const list = (name, query) => measure(`conversations, ${role}: ${name}`, 200, () => ask(as, "GET", "/conversations", { query: `?limit=50${query}` }));
      await list("all", "");
      await list("open", "&status=OPEN");
      await list("assigned to me", "&assignee=me");
      await list("unmatched", "&matched=false");
      await list("one inbox", `&inboxId=${inbox.id}`);
      await list("word search", "&q=coffee");
      await list("search without a match", "&q=zzzz");
      await measure(`conversations, ${role}: counts`, 200, () => ask(as, "GET", "/conversations/counts"));
    }
    const { rows } = await admin.query("select id from conversations where workspace_id = $1 and inbox_id = $2 limit 200", [large.id, inbox.id]);
    await measure("conversations, Rep: open one", 300, () => ask(people.Rep, "GET", "/conversations/{conversationId}", { ids: { conversationId: pick(rows).id } }));
  }

  if (wanted("notifications")) {
    for (const [role, as] of Object.entries(people)) await measure(`notifications, ${role}: 20 of 5,000`, 150, () => ask(as, "GET", "/me/notifications", { query: "?limit=20" }));
    const times = [];
    for (let i = 0; i < 20; i += 1) {
      const begun = performance.now();
      const { data: lead } = await ask(people.Owner, "POST", "/leads", { body: { lastName: "Assigned", email: `${randomUUID()}@example.test`, ownerMembershipId: repId } });
      times.push(await until(begun, async () => JSON.stringify((await ask(people.Rep, "GET", "/me/notifications", { query: "?limit=20" })).data).includes(lead.id)));
    }
    result("notifications: event to visible", times, 5_000);
  }

  if (wanted("automation")) {
    const tag = (await ask(people.Owner, "POST", "/tags", { body: { name: "Hot", color: "GREEN" } })).data;
    const ruleSteps = [{ action: "add-tag", tagId: tag.id }, { action: "create-task", title: "Call back", dueInDays: 2, assignee: { type: "owner" }, priority: "HIGH" }, { action: "add-note", subject: "By a rule" }];
    const condition = { op: "and", children: [{ field: "source", operator: "eq", value: "WEBSITE" }] };
    const rule = (await ask(people.Owner, "POST", "/automation-rules", { body: { name: "Follow up", trigger: { kind: "lead.created" }, condition, steps: ruleSteps, ceiling: ["leads.read", "leads.update", "tasks.create", "activities.log"] } })).data;
    await ask(people.Owner, "POST", "/automation-rules/{ruleId}/activate", { ids: { ruleId: rule.id }, body: { expectedVersion: rule.version } });
    const lead = async () => (await ask(people.Owner, "POST", "/leads", { body: { lastName: "Ruled", email: `${randomUUID()}@example.test`, source: "WEBSITE", ownerMembershipId: repId } })).data;
    const finished = async (id) => (await one("select status from automation_runs where record_id = $1", [id]))?.status === "SUCCEEDED";
    const times = [];
    for (let i = 0; i < 20; i += 1) {
      const begun = performance.now();
      const { id } = await lead();
      times.push(await until(begun, () => finished(id)));
    }
    result("automation: event to completed run of 3 steps", times, 10_000);
    // Beyond the idle queue of the target: 100 leads in one go.
    const begun = performance.now();
    const made = await Promise.all(Array.from({ length: 100 }, lead));
    const burst = await until(begun, async () => (await one("select count(*)::int n from automation_runs where record_id = any($1) and status = 'SUCCEEDED'", [made.map((l) => l.id)])).n === made.length, 300_000);
    console.log(`automation: 100 leads at once, all runs completed after ${(burst / 1000).toFixed(1)} s`);
  }

  if (wanted("quotes")) {
    const times = [];
    let quote;
    for (let i = 0; i < 10; i += 1) {
      const deal = (await ask(people.Rep, "POST", "/deals", { body: { title: `Quoted ${i}`, amount: "10", pipelineId: large.pipeline, stageId: large.stages[0] } })).data;
      const lines = Array.from({ length: 50 }, (_, n) => ({ name: `Line ${n}`, description: "Delivery and installation on site. ".repeat(4), quantity: "2", unitPrice: "125.50" }));
      const draft = (await ask(people.Rep, "POST", "/deals/{dealId}/quotes", { ids: { dealId: deal.id }, body: { lines }, ...once() })).data;
      const begun = performance.now();
      await ask(people.Rep, "POST", "/quotes/{quoteId}/send", { ids: { quoteId: draft.id }, body: { expectedVersion: draft.rowVersion } });
      times.push(await until(begun, async () => {
        quote = (await ask(people.Rep, "GET", "/quotes/{quoteId}", { ids: { quoteId: draft.id } })).data;
        return quote.pdf?.status === "READY";
      }));
    }
    result("quotes: PDF of 50 lines, from sending", times, 10_000);
    const link = (await ask(people.Rep, "POST", "/quotes/{quoteId}/links", { ids: { quoteId: quote.id }, body: {} })).data;
    const token = link.url.slice(link.url.lastIndexOf("/") + 1);
    await measure("quotes: shared page", 300, async () => {
      const begun = performance.now();
      const res = await fetch(`${api.url}/public/quotes/${token}`);
      await res.arrayBuffer();
      if (res.status !== 200) throw new Error(`shared quote ${res.status}`);
      return { ms: performance.now() - begun };
    });
  }

  if (wanted("imports")) {
    // 10,000 rows in nearly 5 MiB, the largest file allowed.
    const file = (tag, rows) => ["First name,Last name,Email,Company name,Source,Note", ...Array.from({ length: rows }, (_, n) => `Ada,Row ${n},${tag}-${n}@example.test,Firm ${n},Website,${"x".repeat(430)}`)].join("\n");
    const imported = async (tag, ws, as, rows = 10_000) => {
      const body = new FormData();
      body.set("entity", "LEAD");
      const text = file(tag, rows);
      body.set("file", new Blob([text], { type: "text/csv" }), `${tag}.csv`);
      const up = await ask(as, "POST", "/imports", { ws, body, ...once() });
      const ids = { jobId: up.data.id };
      const mapped = (await ask(as, "PUT", "/imports/{jobId}/mapping", { ws, ids, body: { expectedVersion: up.data.version, columns: up.data.suggestedMapping.columns } })).data;
      return { ms: up.ms, id: up.data.id, ws, as, version: mapped.version, mib: text.length / 2 ** 20 };
    };
    const run = async (job, step, done) => {
      const begun = performance.now();
      const ids = { jobId: job.id };
      await ask(job.as, "POST", `/imports/{jobId}/${step}`, { ws: job.ws, ids, body: { expectedVersion: job.version } });
      let seen;
      const ms = await until(begun, async () => {
        seen = await one("select status, version, ready_count, created_count, failure_code from import_jobs where id = $1", [job.id]);
        if (seen.status === "FAILED") throw new Error(`import failed: ${seen.failure_code}`);
        await sleep(200);
        return seen.status === done;
      }, 30 * 60_000);
      job.version = seen.version;
      return { ms, seen };
    };
    const uploads = [];
    const checks = [];
    const commits = [];
    for (let i = 0; i < Number(process.env.BENCH_IMPORTS ?? 3); i += 1) {
      const job = await imported(`solo${i}`, large, people.Owner);
      if (i === 0) console.log(`File of ${job.mib.toFixed(2)} MiB`);
      uploads.push(job.ms);
      const checked = await run(job, "validate", "VALIDATED");
      if (checked.seen.ready_count !== 10_000) throw new Error(`only ${checked.seen.ready_count} rows are ready`);
      checks.push(checked.ms);
      const committed = await run(job, "commit", "COMPLETED");
      if (committed.seen.created_count !== 10_000) throw new Error(`only ${committed.seen.created_count} rows were created`);
      commits.push(committed.ms);
      console.log(`Import ${i + 1}: staged ${uploads[i].toFixed(0)}, checked ${checks[i].toFixed(0)}, committed ${commits[i].toFixed(0)} ms; worker ${await memoryOf(worker.pid)} MB, API ${await memoryOf(api.pid)} MB`);
    }
    result("imports: parse and stage 10,000 rows", uploads, 5_000);
    result("imports: validate 10,000 rows", checks, 60_000);
    result("imports: commit 10,000 rows", commits, 180_000);

    // Six imports of 2,000 rows of one workspace commit at once, more than the worker runs together: one works.
    // A small workspace beside them has reminders due every ten seconds and imports nothing.
    const jobs = [];
    for (let i = 0; i < 6; i += 1) {
      const job = await imported(`crowd${i}`, large, people.Owner, 2_000);
      await run(job, "validate", "VALIDATED");
      jobs.push(job);
    }
    const neighbour = await user("Nadia Neighbour");
    const next = await workspace("Neighbour", [{ user: neighbour, role: "OWNER" }]);
    const lead = (await ask(neighbour, "POST", "/leads", { ws: next, body: { lastName: "Hart", email: "hart@example.test", source: "REFERRAL" } })).data;
    const taskIds = [];
    for (let i = 0; i < 12; i += 1) {
      const at = new Date(Date.now() + 75_000 + i * 10_000).toISOString();
      taskIds.push((await ask(neighbour, "POST", "/tasks", { ws: next, body: { title: `Call ${i}`, dueAt: new Date(Date.now() + 864e5).toISOString(), target: { type: "lead", id: lead.id }, reminders: [at] } })).data.id);
    }
    const begun = performance.now();
    let working = true;
    const committing = Promise.all(jobs.map((job) => run(job, "commit", "COMPLETED"))).finally(() => { working = false; });
    committing.catch(() => {});
    const seenAfter = [];
    const listed = [];
    while (working && performance.now() - begun < 15 * 60_000) {
      listed.push((await ask(people.Rep, "GET", "/leads")).ms);
      await sleep(2_000);
      if (seenAfter.length < 20) {
        const at = performance.now();
        const { data: made } = await ask(people.Owner, "POST", "/leads", { body: { lastName: "During", email: `${randomUUID()}@example.test`, ownerMembershipId: repId } });
        seenAfter.push(await until(at, async () => (await one("select count(*)::int n from notifications where subject_id = $1", [made.id])).n > 0, 10 * 60_000));
      }
    }
    await committing;
    console.log(`imports: six of one workspace committed after ${((performance.now() - begun) / 1000).toFixed(0)} s`);
    result("during six imports: lead list, Rep", listed, 300);
    result("during six imports: event to notification", seenAfter, 5_000);
    await until(performance.now(), async () => (await one("select count(*)::int n from reminders where task_id = any($1) and status = 'SCHEDULED'", [taskIds])).n === 0, 10 * 60_000);
    const { rows: sent } = await admin.query("select status, extract(epoch from sent_at - remind_at) * 1000 as late from reminders where task_id = any($1)", [taskIds]);
    if (sent.some((row) => row.status !== "SENT")) throw new Error(`reminders: ${JSON.stringify(sent)}`);
    result("during six imports: reminder of another workspace, lateness", sent.map((row) => Number(row.late)), 120_000);
  }

  console.log("\nMilliseconds:");
  console.table(rowsOut);
} finally {
  for (const step of steps.reverse()) await step();
}
