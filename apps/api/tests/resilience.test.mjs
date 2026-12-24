import "reflect-metadata";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/app.js";
import { JobQueues } from "../dist/platform/queues.js";
import { startWorker } from "../dist/worker.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

// The whole system under disturbance. The races and failures of single operations are tested with their modules.
const root = fileURLToPath(new URL("../../../", import.meta.url));
const W = "/api/v1/workspaces/{workspaceId}";
const soakMs = Number(process.env.SOAK_MS ?? 20_000);
const stages = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Proposal", category: "OPEN", probability: 60 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
async function until(what, check, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) assert.fail(`Never happened: ${what}`);
    await delay(100);
  }
}

test("The system under parallel work and failures", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { admin, user, workspace, count, cleanup, exec, redisContainer, postgresContainer } = await startStack(t, "folio_resilience_test", { mail: true });
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const options = { relayIntervalMs: 100, retryBaseMs: 100, reconcileIntervalMs: 2_000, reconcileAfterSeconds: 3 };
  let worker = await startWorker(options);
  cleanup.push(() => worker?.close());

  const people = {};
  for (const name of ["owner", "admin", "manager", "rep", "rep2"]) people[name] = await user(name);
  const ws = await workspace("Busy Co", [
    { user: people.owner, role: "OWNER" }, { user: people.admin, role: "ADMIN" }, { user: people.manager, role: "MANAGER" },
    { user: people.rep, role: "REP" }, { user: people.rep2, role: "REP" },
  ]);
  const members = ws.memberships;
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [i, id] of members.slice(2).entries()) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, id, i === 0]);
  }
  const send = (method, path, as, body, ids = {}, headers = {}) =>
    call(method, `${W}${path}`, { path: `${W}${path}`.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...ids })[key]), as, body, headers });
  const pipeline = (await send("POST", "/pipelines", people.owner, { name: "Sales", stages })).body.data;
  const open = pipeline.stages.filter((s) => s.category === "OPEN").map((s) => s.id);
  const all = pipeline.stages.map((s) => s.id);

  /** As the database superuser, which no service uses: refuses the services' connections, or lets them back in. */
  const database = (sql) => exec("docker", ["exec", postgresContainer.getId(), "psql", "-U", "postgres", "-d", "postgres", "-c", sql]);
  const cutDatabase = async () => {
    await database("alter role folio_app nologin");
    await database("alter role folio_relay nologin");
    await database("select pg_terminate_backend(pid) from pg_stat_activity where usename in ('folio_app', 'folio_relay')");
  };
  const restoreDatabase = async () => {
    await database("alter role folio_app login");
    await database("alter role folio_relay login");
  };

  await t.test("12 clients doing random work across all modules while Redis and PostgreSQL drop out: no defect, nothing lost or half done", async (t) => {
    const pick = (list) => list[Math.floor(Math.random() * list.length)];
    const known = { companies: [], contacts: [], leads: [], deals: [], tasks: [] };
    const one = { companies: "company", contacts: "contact", leads: "lead", deals: "deal", tasks: "task" };
    const outcomes = new Map();
    const created = { companies: 0, contacts: 0, leads: 0, deals: 0, tasks: 0 };
    let unsure = 0;
    const done = (name, res) => {
      const key = `${name} ${res.status} ${res.body?.error?.code ?? ""}`.trim();
      outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
      if (res.status >= 500) unsure += 1;
      return res;
    };
    const make = async (kind, as, body) => {
      const res = done(`create ${kind}`, await send("POST", `/${kind}`, as, body));
      if (res.status === 201) {
        created[kind] += 1;
        known[kind].push(res.body.data.id);
      }
    };
    const current = async (kind, as) => {
      const id = pick(known[kind]);
      if (!id) return undefined;
      const res = done(`read ${kind}`, await send("GET", `/${kind}/{${one[kind]}Id}`, as, undefined, { [`${one[kind]}Id`]: id }));
      return res.status === 200 ? res.body.data : undefined;
    };
    const conversions = new Map();
    let last = 0;
    const next = () => {
      last += 1;
      return last;
    };
    const work = {
      company: (as) => make("companies", as, { name: `Company ${next()}` }),
      contact: (as, n = next()) => make("contacts", as, { lastName: `Contact ${n}`, email: `c${n}@example.test`, ...(known.companies.length && Math.random() < 0.3 ? { companyId: pick(known.companies) } : {}) }),
      lead: (as, n = next()) => make("leads", as, { firstName: "Lee", lastName: `Lead ${n}`, email: `l${n}@example.test`, source: "REFERRAL" }),
      deal: (as) => make("deals", as, { title: `Deal ${next()}`, amount: "100.10", pipelineId: pipeline.id, stageId: pick(open) }),
      task: async (as) => {
        if (known.deals.length) await make("tasks", as, { title: `Task ${next()}`, dueAt: new Date(Date.now() + 864e5).toISOString(), target: { type: "deal", id: pick(known.deals) }, reminders: [new Date(Date.now() + 432e5).toISOString()] });
      },
      transition: async (as) => {
        const lead = await current("leads", as);
        const toStatus = { NEW: "CONTACTED", CONTACTED: "QUALIFIED" }[lead?.status];
        if (toStatus) done("transition", await send("POST", "/leads/{leadId}/transition", as, { expectedVersion: lead.version, toStatus }, { leadId: lead.id }));
      },
      assign: async (as) => {
        const lead = await current("leads", as);
        if (lead) done("assign", await send("POST", "/leads/{leadId}/assign", as, { expectedVersion: lead.version, ownerMembershipId: pick(members) }, { leadId: lead.id }));
      },
      convert: async (as) => {
        const lead = await current("leads", as);
        if (lead?.status !== "QUALIFIED") return;
        const body = {
          contact: { mode: "create", fields: { lastName: lead.lastName, email: lead.email } }, company: { mode: "none" },
          deal: { title: `From ${lead.lastName}`, amount: "50", pipelineId: pipeline.id, stageId: pick(open) },
        };
        // The same command twice at once, as a double click or a repeated request does.
        const headers = { "Idempotency-Key": randomUUID() };
        const both = await Promise.all([0, 1].map(() => send("POST", "/leads/{leadId}/convert", as, body, { leadId: lead.id }, headers)));
        for (const res of both) done("convert", res);
        const good = both.filter((res) => res.status < 300);
        if (good.length === 2) assert.deepEqual(good[0].body, good[1].body, "AC-PLT-007: one result for both");
        if (good.length) {
          assert.ok(!conversions.has(lead.id), "a lead converts once");
          conversions.set(lead.id, good[0].body.data);
        }
      },
      move: async (as) => {
        const deal = await current("deals", as);
        if (!deal) return;
        const closed = deal.closedAt !== null;
        const to = closed ? pick(open) : pick(all);
        done(closed ? "reopen" : "move", await send("POST", `/deals/{dealId}/${closed ? "reopen" : "move"}`, as, { expectedVersion: deal.version, targetStageId: to, ...(to === all[3] ? { lostReason: "Price" } : {}) }, { dealId: deal.id }));
      },
      amount: async (as) => {
        const deal = await current("deals", as);
        if (deal) done("amount", await send("PATCH", "/deals/{dealId}", as, { expectedVersion: deal.version, amount: String(1 + Math.floor(Math.random() * 999)) }, { dealId: deal.id }));
      },
      archive: async (as) => {
        const deal = await current("deals", as);
        if (deal) done("archive deal", await call("DELETE", `${W}/deals/{dealId}`, { path: `${W}/deals/${deal.id}?expectedVersion=${deal.version}`.replace("{workspaceId}", ws.id), as }));
      },
      complete: async (as) => {
        const task = await current("tasks", as);
        if (task) done("complete", await send("POST", `/tasks/{taskId}/${task.status === "PENDING" ? "complete" : "reopen"}`, as, { expectedVersion: task.version }, { taskId: task.id }));
      },
      look: async (as) => {
        const day = new Date().toISOString().slice(0, 10);
        done("list", await send("GET", pick(["/leads", "/deals", "/contacts", "/companies"]), as));
        done("list", await call("GET", `${W}/tasks`, { path: `${W}/tasks?assignee=me`.replace("{workspaceId}", ws.id), as }));
        done("dashboard", await call("GET", `${W}/reports/dashboard`, { path: `${W}/reports/dashboard?from=${day}&to=${day}`.replace("{workspaceId}", ws.id), as }));
        done("search", await send("POST", "/search", as, { q: "Deal" }));
      },
    };
    // Enough leads that conversions surely happen; chance alone gives too few.
    for (let i = 0; i < 30; i += 1) {
      await make("leads", people.owner, { firstName: "Lee", lastName: `Ready ${i}`, email: `ready${i}@example.test`, source: "REFERRAL" });
      const leadId = known.leads.at(-1);
      for (const [version, toStatus] of ["CONTACTED", "QUALIFIED"].entries()) {
        const res = await send("POST", "/leads/{leadId}/transition", people.owner, { expectedVersion: version + 1, toStatus }, { leadId });
        assert.equal(res.status, 200, JSON.stringify(res.body));
      }
    }
    // The same for reopening: some deals are closed from the start.
    for (let i = 0; i < 20; i += 1) {
      await make("deals", people.owner, { title: `Closed ${i}`, amount: "10", pipelineId: pipeline.id, stageId: open[0] });
      const res = await send("POST", "/deals/{dealId}/move", people.owner, { expectedVersion: 1, targetStageId: all[2] }, { dealId: known.deals.at(-1) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
    const end = Date.now() + soakMs;
    const names = Object.keys(work);
    const clients = Array.from({ length: 12 }, async (_, i) => {
      const as = Object.values(people)[i % 5];
      while (Date.now() < end) await work[pick(names)](as);
    });
    const disturb = (async () => {
      await delay(soakMs * 0.25);
      await exec("docker", ["pause", redisContainer.getId()]);
      await delay(1_500);
      await exec("docker", ["unpause", redisContainer.getId()]);
      await delay(soakMs * 0.2);
      await cutDatabase();
      await delay(1_500);
      await restoreDatabase();
    })();
    t.after(async () => {
      await exec("docker", ["unpause", redisContainer.getId()]).catch(() => {});
      await restoreDatabase();
    });
    await Promise.all([...clients, disturb]);
    const shown = [...outcomes].sort().map(([k, v]) => `${k}: ${v}`).join("\n");
    console.log(`Outcomes:\n${shown}`);

    // 403: a Rep may not assign or archive. 404: a Rep or Manager may not see the record.
    const fine = /^[a-z ]+ (200|201|204|403 FORBIDDEN|404 NOT_FOUND|409 [A-Z_]+|429 RATE_LIMITED|503 UNAVAILABLE)$/;
    assert.deepEqual([...outcomes.keys()].filter((k) => !fine.test(k)), [], "only expected answers: no 400, no 500");
    assert.ok(unsure > 0, "the outages were felt");
    for (const name of ["convert 200", "move 200", "reopen 200", "complete 200"]) assert.ok([...outcomes.keys()].some((k) => k.startsWith(name.slice(0, -1))), `${name} happened`);
    const after = await send("GET", "/me", people.owner);
    assert.equal(after.status, 200, "both services are used again without a restart");

    // Every accepted record is there. An answer lost with the connection may have left one more.
    for (const kind of Object.keys(created)) {
      const extra = kind === "contacts" || kind === "deals" ? conversions.size : 0;
      const stored = await count(`select count(*) from ${kind} where workspace_id = $1 ${kind === "tasks" ? "and source_deal_id is null" : ""}`, [ws.id]);
      assert.ok(stored >= created[kind] + extra && stored <= created[kind] + extra + unsure, `${kind}: ${created[kind]} + ${extra} accepted, ${stored} stored`);
    }
    const none = async (what, query) => assert.equal(await count(`select count(*) from (${query}) x`), 0, what);
    await none("deal history counts from 1 without gaps", "select deal_id from deal_history group by deal_id having max(sequence) <> count(*) or min(sequence) <> 1");
    await none("every deal has a history", "select id from deals d where not exists (select 1 from deal_history h where h.deal_id = d.id)");
    await none("the last history entry is the deal's stage", "select d.id from deals d join lateral (select to_stage_id from deal_history h where h.deal_id = d.id order by sequence desc limit 1) h on true where h.to_stage_id <> d.stage_id");
    await none("a deal is closed exactly in a closed stage", "select d.id from deals d join pipeline_stages s on s.id = d.stage_id where (s.category = 'OPEN') <> (d.closed_at is null)");
    await none("positions in a stage are distinct", "select stage_id from deals where closed_at is null and archived_at is null group by stage_id, sort_order having count(*) > 1");
    await none("a converted lead names its contact", "select id from leads where (status = 'CONVERTED') <> (converted_contact_id is not null)");
    await none("no reminder waits for a finished task", "select r.id from reminders r join tasks t on t.id = r.task_id where r.status = 'SCHEDULED' and t.status <> 'PENDING'");
    await none("every record's creation is audited", `
      select id from leads l where not exists (select 1 from audit_logs a where a.entity_id = l.id)
      union all select id from deals d where not exists (select 1 from audit_logs a where a.entity_id = d.id)
      union all select id from companies c where not exists (select 1 from audit_logs a where a.entity_id = c.id)`);
    assert.equal(await count("select count(*) from leads where status = 'CONVERTED' and workspace_id = $1", [ws.id]) >= conversions.size, true);

    await until("the worker catches up", async () => (await count("select count(*) from outbox_events where status = 'PENDING'")) === 0);
    await until("every won deal has its one onboarding task", async () => (await count(`
      select count(*) from (select distinct deal_id from deal_history where kind = 'WON') w where not exists (select 1 from tasks t where t.source_deal_id = w.deal_id)`)) === 0);
    await none("never two onboarding tasks", "select source_deal_id from tasks where source_deal_id is not null group by source_deal_id having count(*) > 1");
    assert.equal(await count("select count(*) from event_handler_failures"), 0);
    assert.equal(await worker.ready(), true);
  });

  await t.test("a longer PostgreSQL outage: readiness says so, requests are refused quickly, and all returns by itself", async (t) => {
    t.after(restoreDatabase);
    await cutDatabase();
    const started = Date.now();
    const res = await send("GET", "/me", people.owner);
    assert.deepEqual([res.status, res.body.error.code], [503, "UNAVAILABLE"]);
    assert.ok(Date.now() - started < 6_000, `${Date.now() - started} ms`);
    assert.equal((await fetch(`${base}/api/v1/health/ready`)).status, 503);
    assert.equal((await fetch(`${base}/api/v1/health/live`)).status, 200);
    assert.equal(await worker.ready(), false);
    await restoreDatabase();
    await until("the API is ready", async () => (await fetch(`${base}/api/v1/health/ready`)).status === 200);
    await until("the worker is ready", () => worker.ready());
    assert.equal((await send("GET", "/me", people.owner)).status, 200);
  });

  await t.test("a worker process killed in the middle of its work: the next one finishes everything, once", async () => {
    await worker.close();
    worker = undefined;
    const deals = [];
    for (let i = 0; i < 25; i += 1) {
      const deal = (await send("POST", "/deals", people.owner, { title: `Killed ${i}`, amount: "10", pipelineId: pipeline.id, stageId: open[0] })).body.data;
      assert.equal((await send("POST", "/deals/{dealId}/move", people.owner, { expectedVersion: deal.version, targetStageId: all[2] }, { dealId: deal.id })).status, 200);
      deals.push(deal.id);
    }
    const made = () => count("select count(*) from tasks where source_deal_id = any($1)", [deals]);
    assert.equal(await made(), 0);
    // A separate worker process, started as the entry point starts it, with short claim timings: BullMQ's defaults
    // (30 s each) can take up to 90 s to hand back the dead process's jobs, the whole wait below.
    const recovery = { ...options, lockDurationMs: 3_000, stalledIntervalMs: 1_000 };
    const script = `
      import { startWorker } from ${JSON.stringify(new URL("../dist/worker.js", import.meta.url).href)};
      const worker = await startWorker(${JSON.stringify(recovery)});
      worker.enableShutdownHooks();`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], { cwd: root, env: process.env, stdio: "ignore" });
    await until("the first tasks", async () => (await made()) > 0);
    child.kill("SIGKILL");
    await once(child, "exit");
    const atDeath = await made();
    console.log(`Killed after ${atDeath} of ${deals.length}`);
    worker = await startWorker(recovery);
    // A job taken by the dead process is given to another once its claim lapses.
    await until("the rest", async () => (await made()) === deals.length, 90_000);
    assert.equal(await count("select count(distinct source_deal_id) from tasks where source_deal_id = any($1)", [deals]), deals.length);
  });

  await t.test("queues close at whatever moment after the connection to Redis was lost", async (t) => {
    const sockets = new Set();
    const proxy = createServer((socket) => {
      const behind = connect(Number(redisPort), process.env.REDIS_HOST);
      for (const s of [socket, behind]) sockets.add(s.on("error", () => {}));
      socket.pipe(behind).pipe(socket);
    });
    const redisPort = process.env.REDIS_PORT;
    t.after(() => {
      process.env.REDIS_PORT = redisPort;
    });
    await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    process.env.REDIS_PORT = String(proxy.address().port);
    // The client waits 200 ms, 400 ms, ... between its attempts, so these moments fall between and during them.
    const moments = [0, 50, 100, 150, 250, 400, 550, 700, 900, 1100, 1300, 1600];
    const queues = moments.map(() => new JobQueues());
    for (const queue of queues) await queue.backlog("jobs");
    proxy.close();
    for (const s of sockets) s.destroy();
    const results = await Promise.all(moments.map(async (ms, i) => {
      await delay(ms);
      return Promise.race([queues[i].onApplicationShutdown().then(() => "closed"), delay(8_000, "still open", { ref: false })]);
    }));
    assert.deepEqual(results, moments.map(() => "closed"));
  });

  await t.test("a worker told to stop ends by itself, also while Redis does not answer or is gone", async (t) => {
    const redis = (...args) => exec("docker", [...args, redisContainer.getId()]);
    t.after(async () => {
      await redis("unpause").catch(() => {});
      await redis("start");
    });
    // Its own process, because a forgotten connection shows only in a process that never ends.
    const script = `
      import { startWorker } from ${JSON.stringify(new URL("../dist/worker.js", import.meta.url).href)};
      const worker = await startWorker({ relayIntervalMs: 100, reconcileIntervalMs: 500, stopLimitMs: 1000 });
      process.once("message", async () => { await worker.close(); process.disconnect(); });
      process.send("ready");`;
    for (const [what, disturb, limit] of [
      ["Redis is well", async () => {}, 3_000],
      ["Redis came back a moment ago", async () => { await redis("pause"); await delay(3_000); await redis("unpause"); }, 12_000],
      ["Redis does not answer", () => redis("pause"), 12_000],
      ["Redis is gone", async () => { await redis("unpause"); await redis("stop", "-t", "1"); }, 12_000],
    ]) {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], { cwd: root, env: process.env, stdio: ["ignore", "ignore", "ignore", "ipc"] });
      t.after(() => child.kill("SIGKILL"));
      await once(child, "message");
      await disturb();
      await delay(500);
      const asked = Date.now();
      child.send("stop");
      const code = await Promise.race([once(child, "exit").then(([c]) => c), delay(limit, "still running", { ref: false })]);
      assert.equal(code, 0, what);
      console.log(`${what}: ended after ${Date.now() - asked} ms`);
    }
  });
});
