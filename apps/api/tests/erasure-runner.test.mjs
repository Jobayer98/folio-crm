import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/app.js";
import { hashPassword } from "../dist/auth/password.js";
import { ErasurePurgers, Participants, WorkspaceErasure } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { filler, quote } from "./fill-workspace.mjs";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
const W = "/api/v1/workspaces/{workspaceId}";
const PASSWORD = "correct horse battery staple";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `check` returns something true, and returns it. */
async function until(what, check, seconds = 30) {
  for (let attempt = 0; attempt < seconds * 20; attempt += 1) {
    const found = await check();
    if (found) return found;
    await pause(50);
  }
  throw new Error(`Never happened: ${what}`);
}

// Integration: TC-PLT-012 (erasure run, resume, verification and restore re-application).
test("TC-PLT-012 workspace erasure runner", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "folio-erasure-"));
  process.env.BLOB_DIR = join(folder, "blobs");
  process.env.ERASURE_LEDGER_FILE = join(folder, "erasures.jsonl");
  mkdirSync(process.env.BLOB_DIR);
  t.after(() => {
    delete process.env.BLOB_DIR;
    delete process.env.ERASURE_LEDGER_FILE;
  });
  const stack = await startStack(t, "folio_erasure_runner_test", { mail: true });
  const { admin, appRole, user, workspace, count, mail, postgresContainer, cleanup, exec } = stack;
  const connect = async (role, password, database = process.env.PGDATABASE) => {
    const connection = new pg.Client({ host: process.env.PGHOST, port: Number(process.env.PGPORT), database, user: role, password });
    connection.on("error", () => {});
    await connection.connect();
    cleanup.push(() => connection.end());
    return connection;
  };
  const superuser = await connect("postgres", process.env.POSTGRES_PASSWORD);
  const { tables, fill, multiply, rowsOf } = await filler(superuser);

  // Counts what every transaction deletes, cascades included, whoever owns the table.
  await superuser.query(`create table erased_rows (tx bigint, name text, rows int);
    create function count_erased() returns trigger language plpgsql security definer as $$ begin
      insert into public.erased_rows select txid_current(), tg_table_name, count(*) from gone; return null; end $$`);
  for (const table of [...tables, "workspaces"]) {
    await superuser.query(`create trigger count_erased after delete on ${quote(table)} referencing old table as gone for each statement execute function count_erased()`);
  }

  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const erasure = app.get(WorkspaceErasure);
  const hash = await hashPassword(PASSWORD);
  const member = async (name) => {
    const person = await user(name);
    await admin.query("update users set password_hash = $2 where id = $1", [person.id, hash]);
    return person;
  };
  const make = async (name, owner) => {
    const made = await workspace(name, [{ user: owner, role: "OWNER" }]);
    await fill(made.id);
    return { ...made, name, owner };
  };
  const at = (template, ws) => template.replace("{workspaceId}", ws.id);
  const requestErasure = (ws) => call("POST", `${W}/erasure`, { path: at(`${W}/erasure`, ws), as: ws.owner, body: { password: PASSWORD, confirmName: ws.name } });
  const cancelErasure = (ws) => call("DELETE", `${W}/erasure`, { path: at(`${W}/erasure`, ws), as: ws.owner });
  const makeDue = (ws) => admin.query("update workspaces set erasure_due_at = now() where id = $1", [ws.id]);
  const entry = async (ws, connection = admin) => (await connection.query("select * from erasure_ledger where workspace_id = $1", [ws.id])).rows[0];
  const listed = (ws) => (existsSync(process.env.ERASURE_LEDGER_FILE) ? readFileSync(process.env.ERASURE_LEDGER_FILE, "utf8") : "").split("\n").filter((line) => line.includes(ws.id));
  const gone = async (ws, connection = superuser) => {
    assert.deepEqual(await rowsOf(ws.id, connection), {}, "no table has the workspace");
    assert.equal((await connection.query("select 1 from workspaces where id = $1", [ws.id])).rowCount, 0);
  };
  const completionMails = async (person) => (await mail.messages(person.email)).filter(({ Subject }) => Subject === "Your Folio CRM workspace was erased");
  const child = (args, env = {}) => {
    const started = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    for (const stream of [started.stdout, started.stderr]) stream.on("data", (chunk) => { output += chunk; });
    const closed = new Promise((resolve) => started.once("close", (code) => resolve({ code, output })));
    return { started, closed };
  };

  const bystander = await make("Bystander Co", await member("Bea Bystander"));
  const untouched = await rowsOf(bystander.id);
  assert.equal(Object.keys(untouched).length, tables.length, "every table has a row before");
  const othersUntouched = async () => assert.deepEqual(await rowsOf(bystander.id), untouched, "the other workspace keeps every row");
  const putBlob = (ws) => {
    const folderOf = join(process.env.BLOB_DIR, "workspaces", ws.id, "export");
    mkdirSync(folderOf, { recursive: true });
    const file = join(folderOf, randomUUID());
    writeFileSync(file, "a,b");
    return file;
  };

  await t.test("AC-PLT-027 an erasure leaves nothing of the workspace and one entry in the ledger and the file", async () => {
    const ws = await make("Gone Co", await member("Gil Gone"));
    const [file, other] = [putBlob(ws), putBlob(bystander)];
    assert.equal((await requestErasure(ws)).status, 202);
    const before = await rowsOf(ws.id);
    assert.equal(Object.keys(before).length, tables.length);
    const { rows: [{ created_at: registeredAt }] } = await admin.query("select created_at from workspaces where id = $1", [ws.id]);
    // Not due yet: nothing happens.
    await erasure.erase(ws.id);
    assert.deepEqual(await rowsOf(ws.id), before);
    assert.equal(await entry(ws), undefined);

    await makeDue(ws);
    await erasure.erase(ws.id);
    await gone(ws);
    assert.equal(existsSync(file), false);
    assert.equal(existsSync(other), true);
    const row = await entry(ws);
    assert.deepEqual([row.current_step, row.last_error_code, row.attempts, row.requested_by_user_id], [null, null, 1, ws.owner.id]);
    assert.deepEqual(row.registered_at, registeredAt, "the console still counts when it came");
    assert.ok(row.requested_at < row.started_at && row.started_at < row.completed_at);
    const lines = listed(ws).map((line) => JSON.parse(line));
    assert.deepEqual(lines, [{ workspaceId: ws.id, requestedAt: row.requested_at.toISOString(), startedAt: row.started_at.toISOString(), completedAt: row.completed_at.toISOString() }]);
    // Running it again changes nothing.
    await erasure.erase(ws.id);
    assert.deepEqual(await entry(ws), row);
    assert.equal(listed(ws).length, 1);
    await othersUntouched();
    assert.equal(await count("select count(*) from users where id = $1", [ws.owner.id]), 1, "the account stays");
  });

  await t.test("AC-PLT-032 the app role cannot read the ledger or purge; the erasure role only reaches the open workspace", async () => {
    for (const statement of [
      "select * from erasure_ledger",
      "delete from erasure_ledger",
      "insert into erasure_ledger (workspace_id, requested_at, started_at) values (gen_random_uuid(), now(), now())",
      "delete from audit_logs",
      "delete from workspaces",
    ]) {
      await assert.rejects(appRole.query(statement), { code: "42501" }, statement);
    }
    const role = await connect("folio_erasure", process.env.ERASURE_DB_PASSWORD);
    const open = await make("Open Co", await member("Ora Open"));
    const visible = async (context) => {
      await role.query("select set_config('app.workspace_id', $1, false)", [context ?? ""]);
      let seen = 0;
      for (const table of tables) seen += (await role.query(`select 1 from ${quote(table)}`)).rowCount;
      return seen;
    };
    // No entry in the ledger, then an entry for another workspace: nothing to see and nothing to delete.
    assert.equal(await visible(null), 0);
    assert.equal(await visible(open.id), 0);
    await admin.query("insert into erasure_ledger (workspace_id, requested_at, started_at) values ($1, now(), now())", [open.id]);
    assert.equal(await visible(bystander.id), 0);
    assert.equal((await role.query("delete from contacts")).rowCount, 0);
    assert.equal((await role.query("delete from workspaces where id = $1", [bystander.id])).rowCount, 0);
    assert.equal(await visible(open.id), Object.values(await rowsOf(open.id)).reduce((sum, n) => sum + n, 0));
    // It never writes customer data, even of the open workspace, nor events that belong to one, nor accounts.
    for (const statement of [
      "update contacts set version = 2",
      "update workspaces set name = 'x'",
      `update workspaces set status = 'ACTIVE' where id = '${open.id}'`,
      "delete from users",
      "select * from users",
      `insert into outbox_events (type, version, payload, workspace_id) values ('identity.x', 1, '{}', '${open.id}')`,
      "delete from erasure_ledger",
    ]) {
      await assert.rejects(role.query(statement), { code: "42501" }, statement);
    }
    await admin.query("update erasure_ledger set completed_at = now() where workspace_id = $1", [open.id]);
    assert.equal(await visible(open.id), 0);
    await othersUntouched();
  });

  await t.test("AC-PLT-028 AC-PLT-029 a runner killed after Sales goes on at Customers; cancelling is refused by then", async () => {
    const ws = await make("Killed Co", await member("Kim Killed"));
    assert.equal((await requestErasure(ws)).status, 202);
    assert.equal((await cancelErasure(ws)).status, 204);
    // The job of the cancelled request fires anyway.
    const before = await rowsOf(ws.id);
    await erasure.erase(ws.id);
    assert.deepEqual(await rowsOf(ws.id), before);
    assert.equal(await entry(ws), undefined);

    assert.equal((await requestErasure(ws)).status, 202);
    await makeDue(ws);
    const participants = app.get(Participants).list(ErasurePurgers);
    const names = participants.map(({ name }) => name);
    assert.ok(names.indexOf("sales.workspace") < names.indexOf("customers.workspace"), names.join());
    // A lock holds the run at the first contact it deletes.
    const holder = await stack.adminSession();
    await holder.query("begin");
    await holder.query("select 1 from contacts where workspace_id = $1 for update", [ws.id]);
    const script = `const { createApp } = await import("./apps/api/dist/app.js");
      const { WorkspaceErasure } = await import("./apps/api/dist/platform/public.js");
      const app = await createApp(); await app.init(); await app.get(WorkspaceErasure).erase("${ws.id}");`;
    const run = child(["--input-type=module", "-e", script]);
    await until("the run waits at a contact", async () => {
      if (run.started.exitCode !== null) throw new Error((await run.closed).output);
      return (await superuser.query("select 1 from pg_stat_activity where usename = 'folio_erasure' and wait_event_type = 'Lock'")).rowCount > 0;
    });
    assert.equal((await entry(ws)).current_step, "customers.workspace");
    const late = await cancelErasure(ws);
    assert.deepEqual([late.status, late.body.error.code], [409, "ERASURE_STARTED"]);
    run.started.kill("SIGKILL");
    await run.closed;
    await holder.query("rollback");
    const left = await rowsOf(ws.id);
    assert.equal(left.deals ?? left.deal_history ?? left.pipelines, undefined, "Sales is gone");
    assert.ok(left.workspace_memberships > 0);
    assert.equal((await entry(ws)).current_step, "customers.workspace");

    const again = [];
    const originals = participants.map(({ impl }) => [impl, impl.purge]);
    for (const [impl, purge] of originals) {
      impl.purge = (...args) => {
        again.push(impl.name);
        return purge.apply(impl, args);
      };
    }
    try {
      await erasure.erase(ws.id);
    } finally {
      for (const [impl, purge] of originals) impl.purge = purge;
    }
    assert.equal(again[0], "customers.workspace", "finished steps are not repeated");
    assert.equal(again.includes("sales.workspace"), false);
    await gone(ws);
    assert.equal((await entry(ws)).attempts, 2);
    assert.equal(listed(ws).length, 1);
    await othersUntouched();
  });

  await t.test("rows written behind the run are found, and the next attempt removes them", async () => {
    const ws = await make("Late Co", await member("Lee Late"));
    assert.equal((await requestErasure(ws)).status, 202);
    await makeDue(ws);
    const { impl } = app.get(Participants).list(ErasurePurgers).find(({ name }) => name === "tenancy.workspace");
    const purge = impl.purge;
    let written = false;
    impl.purge = async (...args) => {
      const removed = await purge.apply(impl, args);
      if (removed === 0 && !written) {
        written = true;
        await multiply("outbox_events", bystander.id, 1);
        await superuser.query("update outbox_events set workspace_id = $1 where id = (select id from outbox_events where workspace_id = $2 limit 1)", [ws.id, bystander.id]);
      }
      return removed;
    };
    try {
      await assert.rejects(erasure.erase(ws.id), { code: "ROWS_REMAIN" });
    } finally {
      impl.purge = purge;
    }
    const open = await entry(ws);
    assert.deepEqual([open.completed_at, open.last_error_code], [null, "ROWS_REMAIN"]);
    assert.equal(listed(ws).length, 0, "not listed as erased yet");
    await erasure.erase(ws.id);
    await gone(ws);
    assert.equal((await entry(ws)).last_error_code, null);
    assert.equal(listed(ws).length, 1);
  });

  await t.test("an erasure file that cannot be read keeps the run open", async () => {
    const ws = await make("File Co", await member("Fay File"));
    assert.equal((await requestErasure(ws)).status, 202);
    await makeDue(ws);
    const good = readFileSync(process.env.ERASURE_LEDGER_FILE, "utf8");
    writeFileSync(process.env.ERASURE_LEDGER_FILE, `${good}{"workspaceId":`);
    await assert.rejects(erasure.erase(ws.id), /cannot be read at line/);
    assert.equal((await entry(ws)).completed_at, null);
    writeFileSync(process.env.ERASURE_LEDGER_FILE, good);
    await erasure.erase(ws.id);
    assert.ok((await entry(ws)).completed_at);
    assert.equal(listed(ws).length, 1);
  });

  await t.test("AC-PLT-030 AC-PLT-031 a backup from before the erasure is erased again before traffic", async () => {
    const ws = await make("Restored Co", await member("Ria Restored"));
    const file = "/tmp/before.dump";
    const pgExec = (...args) => exec("docker", ["exec", postgresContainer.getId(), ...args]);
    await pgExec("pg_dump", "-U", "postgres", "-Fc", "-f", file, process.env.PGDATABASE);
    const wanted = await rowsOf(ws.id);
    assert.equal((await requestErasure(ws)).status, 202);
    await makeDue(ws);
    await erasure.erase(ws.id);
    await gone(ws);
    const restored = "folio_restored_test";
    await pgExec("createdb", "-U", "postgres", restored);
    await pgExec("pg_restore", "-U", "postgres", "--exit-on-error", "-d", restored, file);
    const inside = await connect("postgres", process.env.POSTGRES_PASSWORD, restored);
    assert.deepEqual(await rowsOf(ws.id, inside), wanted, "the backup brings the workspace back");
    assert.equal(await entry(ws, inside), undefined, "its ledger does not know the erasure");
    const reapply = (env = {}) => child(["apps/worker/dist/reapply-erasures.js"], { PGDATABASE: restored, NODE_ENV: "development", ...env }).closed;

    // Without the file, or with a damaged one, the restore must not go on.
    const noFile = await reapply({ ERASURE_LEDGER_FILE: "" });
    assert.deepEqual([noFile.code, noFile.output.trim()], [1, "ERASURE_LEDGER_FILE must be set."]);
    const damaged = join(folder, "damaged.jsonl");
    writeFileSync(damaged, "not json\n");
    const refused = await reapply({ ERASURE_LEDGER_FILE: damaged });
    assert.deepEqual([refused.code, refused.output.trim()], [1, "The erasure file cannot be read at line 1."]);
    assert.deepEqual(await rowsOf(ws.id, inside), wanted);

    const done = await reapply();
    assert.equal(done.code, 0, done.output);
    assert.match(done.output, /Applied again: \d+ erasures\./);
    await gone(ws, inside);
    const record = JSON.parse(listed(ws)[0]);
    assert.equal((await entry(ws, inside)).completed_at.toISOString(), record.completedAt);
    assert.deepEqual(await rowsOf(bystander.id, inside), untouched);
    const notices = await inside.query("select 1 from outbox_events where workspace_id is null and occurred_at > $1", [record.completedAt]);
    assert.equal(notices.rowCount, 0, "nobody is told again");
    assert.equal((await reapply()).code, 0, "repeating it is safe");
    assert.equal(listed(ws).length, 1);
  });

  await t.test("AC-PLT-034 200,000 rows go in transactions of at most 1,000 while others keep working", async () => {
    const ws = await make("Large Co", await member("Lou Large"));
    const useOther = async () => {
      const from = performance.now();
      // Reads and writes nothing special: a list over a table that is being emptied.
      const answer = await call("GET", `${W}/contacts`, { path: at(`${W}/contacts`, bystander), as: bystander.owner, contract: false });
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      return performance.now() - from;
    };
    const sizes = { contacts: 40_000, activities: 40_000, tasks: 20_000, leads: 20_000, deals: 10_000, deal_history: 20_000, audit_logs: 40_000, outbox_events: 10_000 };
    for (const [table, rows] of Object.entries(sizes)) await multiply(table, ws.id, rows);
    const total = Object.values(await rowsOf(ws.id)).reduce((sum, n) => sum + n, 0);
    assert.ok(total >= 200_000, String(total));
    await superuser.query("analyze");
    assert.equal((await requestErasure(ws)).status, 202);
    await makeDue(ws);
    await superuser.query("truncate erased_rows");
    const from = performance.now();
    let running = true;
    const run = erasure.erase(ws.id).finally(() => { running = false; });
    run.catch(() => {});
    const times = [];
    while (running) {
      times.push(await useOther());
      await pause(100);
    }
    await run;
    const seconds = Math.round((performance.now() - from) / 1000);
    await gone(ws);
    const [largest] = (await superuser.query("select tx, sum(rows)::int as rows from erased_rows group by tx order by 2 desc limit 1")).rows;
    assert.ok((await superuser.query("select sum(rows)::int as n from erased_rows")).rows[0].n >= total);
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)];
    t.diagnostic(`${total} rows in ${seconds} s; largest transaction ${largest.rows}; another workspace: ${times.length} requests, p95 ${Math.round(p95)} ms, slowest ${Math.round(times.at(-1))} ms`);
    assert.ok(largest.rows <= 1_000, `largest transaction: ${largest.rows}`);
    assert.ok(p95 < 500, `p95 ${p95} ms`);
    await othersUntouched();
  });

  // Last: the worker takes up whatever is due.
  await t.test("AC-PLT-033 a step that keeps failing is retried, raises the alert, and the workspace stays shut", async () => {
    const ws = await make("Stuck Co", await member("Sam Stuck"));
    // Requested, but its job was lost: only the check for due erasures can find it.
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now(), erasure_requested_by = $2 where id = $1", [ws.id, ws.memberships[0]]);
    // And one whose job comes at its time.
    const onTime = await make("On Time Co", await member("Ola Ontime"));
    assert.equal((await requestErasure(onTime)).status, 202);
    const { stdout: jobs } = await stack.redisCommand("--scan", "--pattern", `*:erasure-${onTime.id}`);
    assert.match(jobs, /erasure-/, "the request queued its run");
    await superuser.query(`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused' using errcode = 'P0001'; end $$;
      create trigger refuse before delete on contacts for each row when (old.workspace_id = '${ws.id}') execute function refuse()`);
    process.env.WORKER_HEALTH_PORT = String(await freePort());
    const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 50 });
    cleanup.push(() => worker.close());
    // What the alert rule watches.
    const alerted = async () => {
      const metrics = await (await fetch(`http://127.0.0.1:${worker.healthPort()}/metrics`)).text();
      return Number(/^folio_workspace_erasure_failures_total(?:\{[^}]*\})? (\d+)$/m.exec(metrics)?.[1]);
    };
    assert.equal(await alerted(), 0, "it starts at zero, so its first failure is seen");
    await Promise.all([worker.get(WorkspaceErasure).queueDue(), worker.get(WorkspaceErasure).queueDue()]);
    await until("the alert is raised", async () => (await alerted()) > 0);
    await pause(500);
    const open = await entry(ws);
    assert.deepEqual([open.attempts, open.current_step, open.completed_at, open.last_error_code], [5, "customers.workspace", null, "P0001"]);
    assert.equal(await alerted(), 1, "one alert, after the last attempt");
    assert.equal((await call("GET", W, { path: at(W, ws), as: ws.owner })).status, 404);
    assert.equal(listed(ws).length, 0);
    assert.equal((await completionMails(ws.owner)).length, 0);

    await superuser.query("drop trigger refuse on contacts");
    await worker.get(WorkspaceErasure).queueDue();
    await until("the erasure ends", async () => (await entry(ws)).completed_at);
    await gone(ws);
    await until("the requester is told", async () => (await completionMails(ws.owner)).length > 0);
    await pause(500);
    assert.equal((await completionMails(ws.owner)).length, 1);
    assert.equal(listed(ws).length, 1);
    // The worker's own housekeeping has removed old rows by now, so only what it never touches is compared.
    const others = await rowsOf(bystander.id);
    for (const table of ["contacts", "companies", "leads", "deals", "deal_history", "messages", "audit_logs", "workspace_memberships"]) {
      assert.equal(others[table], untouched[table], table);
    }
  });
});
