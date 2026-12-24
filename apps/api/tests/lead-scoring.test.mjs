import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { LeadScoring, SCORING_ERASURE } from "../dist/leads/scoring.js";
import { Database, ErasurePurgers, Participants } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const S = `${W}/scoring-model`;
const leaf = (field, operator, value) => ({ field, operator, value });
const all = (...children) => ({ op: "and", children });
const rule = (label, points, ...children) => ({ label, points, condition: all(...children) });
const bands = [{ name: "Cold", minimum: 0 }, { name: "Warm", minimum: 20 }, { name: "Hot", minimum: 50 }];

// TC-LEA-021 Integration: lead scoring (AC-LEA-036 to AC-LEA-039): checks on a model, versions and activation, the
// score and its reasons, rescoring by cursor and after a change, skipped rules, permissions and other workspaces.
test("TC-LEA-021 lead scoring", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_lead_scoring_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const scoring = app.get(LeadScoring);
  const [owner, administrator, manager, rep, rival] = [await user("Olga Owner"), await user("Ada Admin"), await user("Max Manager"), await user("Rae Rep"), await user("Ray Rival")];
  const ws = await workspace("Score Co", [{ user: owner, role: "OWNER" }, { user: administrator, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }]);
  const other = await workspace("Other Co", [{ user: rival, role: "OWNER" }]);
  const repId = ws.memberships[3];
  const send = async (method, template, { as = owner, id = ws.id, ids = {}, query = "", ...rest } = {}) => {
    await redisCommand("FLUSHALL");
    const path = template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent({ workspaceId: id, ...ids }[key]));
    return call(method, template, { path: path + query, as, ...rest });
  };
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const save = (body, options) => send("POST", `${S}/versions`, { body: { expectedVersion: 0, bands, ...body }, ...options });
  const activate = (version, options) => send("POST", `${S}/versions/{version}/activate`, { ids: { version }, ...options });
  const state = async (options) => ok(await send("GET", S, options));
  const lead = async (values = {}, workspaceId = ws.id) => {
    const row = { last_name: "Lead", email: `${randomUUID()}@example.com`, source: null, company_name: null, phone: null, status: "NEW", owner_membership_id: null, archived_at: null, ...values };
    const keys = Object.keys(row);
    const { rows } = await admin.query(`insert into leads (workspace_id, ${keys.join(", ")}) values ($1, ${keys.map((_, i) => `$${i + 2}`).join(", ")}) returning id`, [workspaceId, ...Object.values(row)]);
    return rows[0].id;
  };
  const stored = async (leadId) => (await admin.query("select score, score_band as band, score_breakdown as breakdown, scored_version as version, scored_lead_version as seen, version as now from leads where id = $1", [leadId])).rows[0];
  /** The lead's last change happened long enough ago to be scored. */
  const settle = (leadId) => admin.query("update leads set updated_at = now() - interval '11 seconds' where id = $1", [leadId]);
  const refused = async (body, path) => {
    const res = await save(body);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error.code, "MODEL_INVALID");
    assert.ok(path in res.body.error.details, `${path} in ${JSON.stringify(res.body.error.details)}`);
    return res.body.error;
  };
  const website = rule("Came from the website", 20, leaf("source", "eq", "WEBSITE"));

  await t.test("no model: nothing is active and nothing is scored", async () => {
    assert.deepEqual(await state(), { latestVersion: 0, models: [] });
    const id = await lead();
    await scoring.round();
    assert.equal((await stored(id)).score, null);
    const fields = ok(await send("GET", `${W}/metadata/{entity}/fields`, { ids: { entity: "leads" } }));
    assert.ok(!JSON.stringify(fields).includes("scoreBand"));
    await admin.query("delete from leads where id = $1", [id]);
  });

  await t.test("AC-LEA-036 an invalid model is refused and names the rule or band", async () => {
    await refused({ rules: [] }, "rules");
    await refused({ rules: "x" }, "rules");
    await refused({ rules: Array.from({ length: 51 }, () => website) }, "rules");
    await refused({ rules: [website, { ...website, points: 101 }] }, "rules[1].points");
    await refused({ rules: [{ ...website, points: -101 }] }, "rules[0].points");
    await refused({ rules: [{ ...website, points: 1.5 }] }, "rules[0].points");
    await refused({ rules: [{ ...website, points: "20" }] }, "rules[0].points");
    await refused({ rules: [{ ...website, label: "   " }] }, "rules[0].label");
    await refused({ rules: [{ ...website, label: "x".repeat(61) }] }, "rules[0].label");
    await refused({ rules: [{ ...website, extra: 1 }] }, "rules[0]");
    await refused({ rules: [rule("a", 1, leaf("nothing", "eq", "x"))] }, "rules[0].condition.children[0].field");
    await refused({ rules: [rule("a", 1, leaf("source", "contains", "x"))] }, "rules[0].condition.children[0].operator");
    await refused({ rules: [rule("a", 1, leaf("score", "gte", "1"))] }, "rules[0].condition.children[0].field");
    await refused({ rules: [rule("a", 1, leaf("source'; drop table leads; --", "eq", "x"))] }, "rules[0].condition.children[0].field");
    await refused({ rules: [website], bands: [] }, "bands");
    await refused({ rules: [website], bands: Array.from({ length: 6 }, (_, i) => ({ name: `B${i}`, minimum: i })) }, "bands");
    await refused({ rules: [website], bands: [{ name: "A", minimum: 5 }, { name: "B", minimum: 5 }] }, "bands[1].minimum");
    await refused({ rules: [website], bands: [{ name: "A", minimum: 5 }, { name: "B", minimum: 4 }] }, "bands[1].minimum");
    await refused({ rules: [website], bands: [{ name: "A", minimum: 1001 }] }, "bands[0].minimum");
    await refused({ rules: [website], bands: [{ name: "Hot", minimum: 1 }, { name: "hot", minimum: 2 }] }, "bands[1].name");
    assert.match((await refused({ rules: [website, { ...website, points: 500 }] }, "rules[1].points")).message, /^Rule 2: /);
    assert.equal((await save({ rules: [website], more: 1 })).status, 400);
    assert.equal((await save({ rules: [website], expectedVersion: -1 })).status, 400);
    assert.equal((await state()).latestVersion, 0);
  });

  await t.test("AC-LEA-036 the largest allowed model is accepted, and trying it stores nothing", async () => {
    const id = await lead({ source: "WEBSITE" });
    const rules = Array.from({ length: 50 }, (_, i) => ({ ...website, label: "x".repeat(60), points: i % 2 ? 100 : -100 }));
    const most = [{ name: "A", minimum: -1000 }, { name: "B", minimum: -1 }, { name: "C", minimum: 0 }, { name: "D", minimum: 999 }, { name: "E", minimum: 1000 }];
    const tried = ok(await send("POST", `${S}/test`, { body: { rules, bands: most, leadId: id } }));
    assert.deepEqual([tried.score, tried.band, tried.breakdown.length], [0, "C", 50]);
    assert.deepEqual([(await stored(id)).score, (await state()).latestVersion], [null, 0]);
    await admin.query("delete from leads where id = $1", [id]);
  });

  await t.test("AC-LEA-037 the clamped sum and the highest band reached", async () => {
    const id = await lead({ source: "WEBSITE", company_name: "Acme" });
    const attempt = async (rules, leadId = id) => ok(await send("POST", `${S}/test`, { body: { rules, bands, leadId } }));
    assert.equal((await attempt(Array.from({ length: 11 }, () => ({ ...website, points: 100 })))).score, 1000);
    const low = await attempt(Array.from({ length: 11 }, () => ({ ...website, points: -100 })));
    assert.deepEqual([low.score, low.band], [-1000, null]);
    for (const [points, band] of [[19, "Cold"], [20, "Warm"], [49, "Warm"], [50, "Hot"], [-1, null], [0, "Cold"]]) assert.equal((await attempt([{ ...website, points }])).band, band, String(points));
    const missed = await attempt([rule("No match", 90, leaf("source", "eq", "REFERRAL"))]);
    assert.deepEqual(missed, { score: 0, band: "Cold", breakdown: [] });
    assert.equal((await send("POST", `${S}/test`, { body: { rules: [website], bands, leadId: randomUUID() } })).status, 404);
    assert.equal((await send("POST", `${S}/test`, { body: { rules: [website], bands, leadId: "x" } })).status, 400);
    assert.equal((await send("POST", `${S}/test`, { body: { rules: [website], bands, leadId: await lead({}, other.id) } })).status, 404);
    await admin.query("delete from leads");
  });

  const budget = ok(
    await send("POST", `${W}/custom-fields`, { body: { entity: "LEAD", key: "budget", label: "Budget", type: "NUMBER", numberScale: 0, required: false }, headers: { "Idempotency-Key": randomUUID() } }),
    201,
  );
  const rules = [website, rule("Has a company", 15, leaf("companyName", "isNull", false)), rule("Large budget", 30, leaf("custom.budget", "gte", "10000"))];
  const hot = await lead({ source: "WEBSITE", company_name: "Acme", owner_membership_id: repId });
  ok(await send("PATCH", `${W}/leads/{leadId}`, { ids: { leadId: hot }, body: { expectedVersion: 1, customFields: { budget: "20000" } } }));
  const cold = await lead({ last_name: "Plain" });
  const gone = await lead({ source: "WEBSITE", archived_at: new Date() });
  const elsewhere = await lead({ source: "WEBSITE" }, other.id);

  await t.test("versions: a save is a draft, a stale save is refused, activation starts rescoring", async () => {
    const draft = ok(await save({ rules }), 201);
    assert.deepEqual([draft.version, draft.status, draft.needsAttention, draft.rescoring, draft.createdByName], [1, "DRAFT", false, null, "Olga Owner"]);
    assert.deepEqual(draft.rules.map(({ problem, ...kept }) => kept), rules);
    await scoring.round();
    assert.equal((await stored(hot)).score, null);
    const stale = await save({ rules });
    assert.deepEqual([stale.status, stale.body.error.code], [409, "VERSION_CONFLICT"]);
    const both = await Promise.all([save({ rules, expectedVersion: 1 }), save({ rules, expectedVersion: 1 })]);
    assert.deepEqual(both.map((res) => res.status).sort(), [201, 409]);
    const active = ok(await activate(1), 202);
    assert.deepEqual([active.status, active.rescoring], ["ACTIVE", { done: false, scored: 0, total: 2 }]);
    assert.deepEqual((await state()).models.map((model) => [model.version, model.status]), [[1, "ACTIVE"], [2, "DRAFT"]]);
    assert.equal((await activate(9)).status, 404);
    for (const version of ["0", "x", "2147483648"]) assert.equal((await activate(version, { contract: false })).status, 400, version);
  });

  await t.test("AC-LEA-037 the lead shows its score, band and the rules that gave it", async () => {
    await scoring.round();
    const row = await stored(hot);
    assert.deepEqual([row.score, row.band, row.version, row.seen], [65, "Hot", 1, row.now]);
    assert.deepEqual(row.breakdown, [{ rule: 0, label: "Came from the website", points: 20 }, { rule: 1, label: "Has a company", points: 15 }, { rule: 2, label: "Large budget", points: 30 }]);
    assert.deepEqual([(await stored(cold)).score, (await stored(cold)).band], [0, "Cold"]);
    assert.equal((await stored(gone)).score, null);
    assert.equal((await stored(elsewhere)).score, null);
    assert.deepEqual((await state()).models[0].rescoring, { done: true, scored: 2, total: 2 });
    const shown = ok(await send("GET", `${W}/leads/{leadId}`, { ids: { leadId: hot }, as: rep }));
    assert.deepEqual([shown.score, shown.scoreBand, shown.scoreBreakdown.length], [65, "Hot", 3]);
    assert.equal((await send("GET", `${W}/leads/{leadId}`, { ids: { leadId: cold }, as: rep })).status, 404);
  });

  await t.test("lists filter and sort by score and band", async () => {
    const query = async (body, as) => ok(await send("POST", `${W}/leads/query`, { body, as })).map((row) => row.id);
    assert.deepEqual(await query({ sort: [{ field: "score", direction: "desc" }] }), [hot, cold]);
    assert.deepEqual(await query({ sort: [{ field: "score", direction: "asc" }] }), [cold, hot]);
    assert.deepEqual(await query({ filter: all(leaf("scoreBand", "in", ["Hot"])) }), [hot]);
    assert.deepEqual(await query({ filter: all(leaf("score", "lte", "10")) }), [cold]);
    assert.deepEqual(await query({ filter: all(leaf("score", "gte", "0")) }, rep), [hot]);
    assert.equal((await send("POST", `${W}/leads/query`, { body: { filter: all(leaf("scoreBand", "eq", "Boiling")) } })).status, 400);
  });

  await t.test("AC-LEA-038 a changed lead is rescored after it has rested", async () => {
    const { rows: [{ version }] } = await admin.query("select version from leads where id = $1", [hot]);
    ok(await send("PATCH", `${W}/leads/{leadId}`, { ids: { leadId: hot }, body: { expectedVersion: version, source: "REFERRAL" } }));
    await scoring.round();
    assert.equal((await stored(hot)).score, 65);
    await settle(hot);
    await scoring.round();
    const row = await stored(hot);
    assert.deepEqual([row.score, row.band, row.seen, row.now], [45, "Warm", version + 1, version + 1]);
    const { rows: [{ count }] } = await admin.query("select count(*)::int from audit_logs where workspace_id = $1 and action like '%scored%'", [ws.id]);
    assert.equal(count, 0);
  });

  await t.test("AC-LEA-038 rescoring goes on where it stopped, and two workers do not score twice", async () => {
    const more = [];
    for (let i = 0; i < 5; i += 1) more.push(await lead({ source: "WEBSITE" }));
    ok(await activate(2), 202);
    const mine = async () => (await admin.query("select count(*)::int from leads where workspace_id = $1 and scored_version = 2", [ws.id])).rows[0].count;
    assert.equal(await scoring.scoreBatch(ws.id, 3), true);
    assert.equal(await mine(), 3);
    assert.deepEqual((await state()).models[0].rescoring, { done: false, scored: 3, total: 7 });
    // A batch that is cut off leaves the cursor and the scores as they were.
    const blocker = await admin.query("select id from leads where workspace_id = $1 and archived_at is null and scored_version is distinct from 2 order by id limit 1", [ws.id]);
    await admin.query("create function refuse_score() returns trigger language plpgsql as $$ begin raise exception 'cut off'; end $$");
    await admin.query(`create trigger refuse_score before update on leads for each row when (old.id = '${blocker.rows[0].id}') execute function refuse_score()`);
    await scoring.round();
    assert.equal(await mine(), 3);
    await admin.query("drop trigger refuse_score on leads");
    await Promise.all([scoring.round(), scoring.round()]);
    await scoring.round();
    assert.equal(await mine(), 7);
    assert.deepEqual((await state()).models[0].rescoring, { done: true, scored: 7, total: 7 });
    assert.equal((await stored(gone)).score, null);
    const { rows } = await admin.query("select version, status from scoring_models where workspace_id = $1 order by version", [ws.id]);
    assert.deepEqual(rows, [{ version: 1, status: "SUPERSEDED" }, { version: 2, status: "ACTIVE" }]);
  });

  await t.test("two activations at once leave one active version", async () => {
    const results = await Promise.all([activate(1), activate(2)]);
    assert.deepEqual(results.map((res) => res.status), [202, 202]);
    const { rows } = await admin.query("select count(*)::int from scoring_models where workspace_id = $1 and status = 'ACTIVE'", [ws.id]);
    assert.equal(rows[0].count, 1);
    ok(await activate(1), 202);
    await scoring.round();
  });

  await t.test("AC-LEA-039 a rule on an archived field is skipped and the model needs attention", async () => {
    const archived = await send("POST", `${W}/custom-fields/{fieldId}/archive`, { ids: { fieldId: budget.id }, body: { expectedVersion: budget.version } });
    assert.equal(archived.status, 200, JSON.stringify(archived.body));
    await admin.query("update leads set version = version + 1, updated_at = now() - interval '11 seconds' where id = $1", [hot]);
    await scoring.round();
    const row = await stored(hot);
    assert.deepEqual([row.score, row.breakdown.map((reason) => reason.rule)], [15, [1]]);
    const model = (await state({ as: rep })).models[0];
    assert.equal(model.needsAttention, true);
    assert.deepEqual(model.rules.map((one) => one.problem === null), [true, true, false]);
    await refused({ rules, expectedVersion: 2 }, "rules[2].condition.children[0].field");
  });

  await t.test("AC-LEA-039 only Owners and Admins change scoring; leads.read may read it", async () => {
    for (const as of [manager, rep]) {
      assert.equal((await save({ rules: [website], expectedVersion: 2 }, { as })).status, 403);
      assert.equal((await activate(2, { as })).status, 403);
      assert.equal((await send("POST", `${S}/test`, { as, body: { rules: [website], bands, leadId: hot } })).status, 403);
      assert.equal((await send("GET", S, { as })).status, 200);
      assert.equal((await send("GET", `${S}/versions`, { as })).status, 200);
    }
    assert.equal(ok(await save({ rules: [website], expectedVersion: 2 }, { as: administrator }), 201).version, 3);
    assert.equal((await send("GET", S, { as: rival })).status, 404);
    assert.equal((await save({ rules: [website], expectedVersion: 3 }, { as: rival })).status, 404);
    assert.equal((await activate(1, { as: rival, id: other.id })).status, 404);
    assert.deepEqual(await state({ as: rival, id: other.id }), { latestVersion: 0, models: [] });
  });

  await t.test("versions are listed newest first, in pages", async () => {
    const first = await send("GET", `${S}/versions`, { query: "?limit=2" });
    assert.deepEqual([first.body.data.map((one) => one.version), first.body.nextBefore], [[3, 2], 2]);
    const second = await send("GET", `${S}/versions`, { query: "?limit=2&before=2" });
    assert.deepEqual([second.body.data.map((one) => one.version), second.body.nextBefore], [[1], null]);
    for (const query of ["?limit=0", "?limit=51", "?before=0", "?other=1"]) assert.equal((await send("GET", `${S}/versions`, { query, contract: false })).status, 400, query);
  });

  await t.test("a saved version's rules cannot be changed or deleted by the application", async () => {
    const database = app.get(Database);
    for (const statement of ["update scoring_models set rules = '[]'", "update scoring_models set version = 9", "delete from scoring_models"]) {
      let refusal;
      await assert.rejects(
        database.run({ workspaceId: ws.id }, async (tx) => {
          await tx.execute(sql.raw(statement)).catch((error) => {
            refusal = error.cause ?? error;
            throw error;
          });
        }),
      );
      assert.equal(refusal?.code, "42501", statement);
    }
  });

  await t.test("model changes are audited without the rules' content", async () => {
    const { rows } = await admin.query("select action, changes from audit_logs where workspace_id = $1 and entity_type = 'scoring-model' order by occurred_at, id", [ws.id]);
    assert.equal(rows.filter((row) => row.action === "scoring-model.saved").length, 3);
    assert.ok(rows.some((row) => row.action === "scoring-model.activated"));
    assert.ok(!JSON.stringify(rows).includes("website"));
  });

  await t.test("erasing the workspace removes its versions only", async () => {
    await admin.query("insert into scoring_models (workspace_id, version, rules, bands, created_by_membership_id) values ($1, 1, $3, $4, $2)", [other.id, other.memberships[0], JSON.stringify([website]), JSON.stringify(bands)]);
    const purger = app.get(Participants).find(ErasurePurgers, SCORING_ERASURE);
    while ((await purger.purge(drizzle(admin), ws.id, 2)) > 0);
    const { rows } = await admin.query("select workspace_id from scoring_models");
    assert.deepEqual(rows, [{ workspace_id: other.id }]);
  });
});
