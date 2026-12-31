import assert from "node:assert/strict";
import { test } from "node:test";
import { ImportRunner } from "../dist/data-transfer/process.js";
import { W, ok, refused, startBilling } from "./billing-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";

const csv = "Last name,Email\nLovelace,ada@example.com\n";

// TC-DAT-002, BR-OPS-029: importing records of a module the workspace can't use says so, and is not a matter of the role.
test("TC-DAT-002 an import into a closed module", async (t) => {
  const { app, admin, user, workspace, call } = await startBilling(t, "folio_import_closed_test");
  await sellPlan(admin, { code: "whole", name: "Whole", price: 2900, entitlements: { seats: 5 } });
  await sellPlan(admin, { code: "lists", name: "Lists", price: 900, entitlements: { seats: 5 }, modules: ["contacts", "imports"] });
  const [owner, manager, rep] = await Promise.all([user("Olga Owner"), user("Max Manager"), user("Rae Rep")]);
  const { id } = await workspace("Lists Co", [{ user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }]);
  await subscribeTo(admin, id, "whole", "ACTIVE", { seats: 5, period: new Date(Date.now() + 9 * 86_400_000) });
  const plan = (code) =>
    admin.query("update subscriptions set plan_code = $2, plan_version_id = (select id from billing_plan_versions where plan_code = $2 and state = 'PUBLISHED') where workspace_id = $1", [id, code]);
  const upload = (as, entity) => {
    const body = new FormData();
    body.set("entity", entity);
    body.set("file", new Blob([csv], { type: "text/csv" }), "people.csv");
    return call("POST", `${W}/imports`, { id, as, key: true, body });
  };
  const step = (job, name, as = owner) => call("POST", `${W}/imports/{jobId}/${name}`, { id, as, ids: { jobId: job.id }, body: { expectedVersion: job.version } });
  const map = (job) => call("PUT", `${W}/imports/{jobId}/mapping`, { id, as: owner, ids: { jobId: job.id }, body: { expectedVersion: job.version, columns: job.suggestedMapping.columns } });
  const get = async (job) => ok(await call("GET", `${W}/imports/{jobId}`, { id, as: owner, ids: { jobId: job.id } }));
  const count = async () => Number((await admin.query("select count(*) from import_jobs where workspace_id = $1", [id])).rows[0].count);
  const is = (res, status, code) => assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));

  let contacts;
  const uploaded = ok(await upload(owner, "LEAD"), 201);
  const mapped = ok(await map(ok(await upload(owner, "LEAD"), 201)));
  const validated = ok(await map(ok(await upload(owner, "LEAD"), 201)));
  await admin.query("update import_jobs set status = 'VALIDATED', ready_count = 1 where id = $1", [validated.id]);

  await t.test("a plan without leads: uploading leads is 402 and stores nothing; contacts and companies still work", async () => {
    await plan("lists");
    const before = await count();
    for (const who of [owner, manager]) {
      const res = await upload(who, "LEAD");
      refused(res, "MODULE_NOT_INCLUDED");
      assert.equal(res.body.error.message, "Your plan does not include this. An owner can change the plan in Billing.");
    }
    assert.equal(await count(), before);
    contacts = ok(await upload(owner, "CONTACT"), 201);
    ok(await upload(manager, "COMPANY"), 201);
  });

  await t.test("every step of an import begun before is 402 and leaves it as it was", async () => {
    refused(await map(uploaded), "MODULE_NOT_INCLUDED");
    refused(await step(mapped, "validate"), "MODULE_NOT_INCLUDED");
    refused(await step(validated, "commit"), "MODULE_NOT_INCLUDED");
    for (const [job, status] of [[uploaded, "UPLOADED"], [mapped, "MAPPED"], [validated, "VALIDATED"]]) {
      const now = await get(job);
      assert.deepEqual([now.status, now.version], [status, job.version]);
    }
  });

  await t.test("the role and the creator still answer 403", async () => {
    is(await upload(rep, "LEAD"), 403, "FORBIDDEN");
    is(await upload(rep, "CONTACT"), 403, "FORBIDDEN");
    const others = ok(await upload(manager, "CONTACT"), 201);
    is(await map(others), 403, "FORBIDDEN");
  });

  await t.test("it can still be cancelled, and goes on when a plan includes leads again", async () => {
    assert.equal(ok(await step(mapped, "cancel")).status, "CANCELLED");
    await plan("whole");
    assert.equal(ok(await map(uploaded)).status, "MAPPED");
  });

  await t.test("BR-OPS-029 a running import waits while the plan lacks its records, and then goes on with no row done twice", async () => {
    const runner = app.get(ImportRunner);
    const rows = Array.from({ length: 450 }, (_, n) => `Wait ${n},wait-${n}@example.test`);
    const body = new FormData();
    body.set("entity", "LEAD");
    body.set("file", new Blob([`Last name,Email\n${rows.join("\n")}\n`], { type: "text/csv" }), "wait.csv");
    let job = ok(await map(ok(await call("POST", `${W}/imports`, { id, as: owner, key: true, body }), 201)));
    const run = () => runner.run({ workspaceId: id, jobId: job.id });
    const leads = async () => Number((await admin.query("select count(*) from leads where workspace_id = $1 and email like 'wait-%'", [id])).rows[0].count);
    ok(await step(job, "validate"), 202);
    await plan("lists");
    await run();
    assert.equal((await get(job)).status, "VALIDATING", "the check waits and is not cancelled");
    // Another import, of records the plan has, is not held up by it.
    const other = ok(await call("PUT", `${W}/imports/{jobId}/mapping`, { id, as: owner, ids: { jobId: contacts.id }, body: { expectedVersion: contacts.version, columns: contacts.suggestedMapping.columns } }));
    ok(await step(other, "validate"), 202);
    await runner.run({ workspaceId: id, jobId: other.id });
    assert.equal((await get(other)).status, "VALIDATED");
    await plan("whole");
    await run();
    job = await get(job);
    assert.deepEqual([job.status, job.readyCount], ["VALIDATED", 450]);
    ok(await step(job, "commit"), 202);
    const batch = runner.batch;
    let batches = 0;
    runner.batch = async (...args) => {
      const outcome = await batch.apply(runner, args);
      batches += 1;
      if (batches === 1) await plan("lists");
      return outcome;
    };
    try {
      await run();
    } finally {
      runner.batch = batch;
    }
    assert.deepEqual([(await get(job)).status, await leads()], ["COMMITTING", 200]);
    await run();
    assert.equal(await leads(), 200);
    await plan("whole");
    await run();
    assert.deepEqual([(await get(job)).status, await leads()], ["COMPLETED", 450]);
    assert.equal(Number((await admin.query("select count(distinct email) from leads where workspace_id = $1 and email like 'wait-%'", [id])).rows[0].count), 450);
  });

  await t.test("a module nobody has yet is 404", async () => {
    await admin.query("insert into platform_modules (key, availability, version) values ('leads', 'PLANNED', 1)");
    try {
      is(await upload(owner, "LEAD"), 404, "NOT_FOUND");
      is(await step(validated, "commit"), 404, "NOT_FOUND");
      ok(await upload(owner, "CONTACT"), 201);
    } finally {
      await admin.query("delete from platform_modules where key = 'leads'");
    }
  });
});
