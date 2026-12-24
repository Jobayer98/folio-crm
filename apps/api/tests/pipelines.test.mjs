import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  pipelines: `${W}/pipelines`,
  pipeline: `${W}/pipelines/{pipelineId}`,
  restore: `${W}/pipelines/{pipelineId}/restore`,
  stages: `${W}/pipelines/{pipelineId}/stages`,
  stage: `${W}/pipelines/{pipelineId}/stages/{stageId}`,
  stageRestore: `${W}/pipelines/{pipelineId}/stages/{stageId}/restore`,
};
const template = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Qualified", category: "OPEN", probability: 25 },
  { name: "Proposal", category: "OPEN", probability: 50 },
  { name: "Negotiation", category: "OPEN", probability: 75 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// Integration against PostgreSQL and Redis. Every response is validated against the bundled contract by the
// client (TC-SAL-007). Covers TC-SAL-001 (pipeline and stage configuration rules and limits: AC-SAL-001 to 005, the
// LAST_STAGE_OF_CATEGORY part of 006, 008, 009, 045), the pipeline and stage parts of TC-SAL-009 (no delete with the
// app role, fixed category; AC-SAL-046) and the pipeline operations of AC-SAL-042 (CSRF and Origin).
test("Pipelines and stages against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_pipelines_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (tpl, values) => tpl.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  const audit = async (entityId) =>
    (await admin.query("select action, entity_type, changes, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at, id", [entityId])).rows;

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const ws = await workspace("Sales Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
  ]);
  const [ownerId] = ws.memberships;

  const at = (tpl, ids = {}, workspaceId = ws.id) => path(tpl, { workspaceId, ...ids });
  const list = (as, query = "", workspaceId = ws.id) => call("GET", T.pipelines, { path: `${at(T.pipelines, {}, workspaceId)}${query}`, as });
  const create = (as, body, { workspaceId = ws.id, ...options } = {}) =>
    call("POST", T.pipelines, { path: at(T.pipelines, {}, workspaceId), as, body, ...options });
  const rename = (as, pipelineId, body, options = {}) => call("PATCH", T.pipeline, { path: at(T.pipeline, { pipelineId }), as, body, ...options });
  const archive = (as, pipelineId, version, options = {}) =>
    call("DELETE", T.pipeline, { path: `${at(T.pipeline, { pipelineId })}?expectedVersion=${version}`, as, ...options });
  const restore = (as, pipelineId, version, options = {}) =>
    call("POST", T.restore, { path: at(T.restore, { pipelineId }), as, body: { expectedVersion: version }, ...options });
  const addStage = (as, pipelineId, body, options = {}) => call("POST", T.stages, { path: at(T.stages, { pipelineId }), as, body, ...options });
  const editStage = (as, pipelineId, stageId, body, options = {}) =>
    call("PATCH", T.stage, { path: at(T.stage, { pipelineId, stageId }), as, body, ...options });
  const archiveStage = (as, pipelineId, stageId, version, options = {}) =>
    call("DELETE", T.stage, { path: `${at(T.stage, { pipelineId, stageId })}?expectedVersion=${version}`, as, ...options });
  const restoreStage = (as, pipelineId, stageId, version, options = {}) =>
    call("POST", T.stageRestore, { path: at(T.stageRestore, { pipelineId, stageId }), as, body: { expectedVersion: version }, ...options });
  let serial = 0;
  const unique = (prefix = "Pipeline") => `${prefix} ${++serial}`;
  const fresh = async (stages = template, as = owner) => {
    const res = await create(as, { name: unique(), stages });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const stored = async (pipelineId) => (await admin.query("select name, version, archived_at from pipelines where id = $1", [pipelineId])).rows[0];
  const storedStages = async (pipelineId) =>
    (await admin.query("select id, name, category, probability, position, archived_at from pipeline_stages where pipeline_id = $1 order by archived_at nulls first, position", [pipelineId])).rows;
  const active = (pipeline) => pipeline.stages.filter((stage) => stage.archivedAt === null);
  const byName = (pipeline, name) => pipeline.stages.find((stage) => stage.name === name);

  await t.test("AC-SAL-001 an Owner creates a pipeline from the template: six stages in order, audited", async () => {
    const res = await create(owner, { name: "  New business  ", stages: template });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const pipeline = res.body.data;
    assert.equal(pipeline.name, "New business", "names are trimmed");
    assert.equal(pipeline.version, 1);
    assert.equal(pipeline.archivedAt, null);
    assert.deepEqual(
      pipeline.stages.map(({ name, category, probability, position, archivedAt }) => ({ name, category, probability, position, archivedAt })),
      template.map((stage, index) => ({ ...stage, position: index + 1, archivedAt: null })),
    );
    const entries = await audit(pipeline.id);
    assert.deepEqual(entries.map((e) => [e.action, e.entity_type, e.actor_membership_id]), [["pipeline.created", "pipeline", ownerId]]);
    assert.deepEqual(entries[0].changes, { name: "New business", stageCount: 6 });
    for (const stage of pipeline.stages) {
      const [entry] = await audit(stage.id);
      assert.equal(entry.action, "stage.created");
      assert.deepEqual(entry.changes, { pipelineId: pipeline.id, name: stage.name, category: stage.category, probability: stage.probability, position: stage.position });
    }
    const listed = (await list(rep)).body.data.find((p) => p.id === pipeline.id);
    assert.deepEqual(listed, pipeline, "every role reads pipelines (pipelines.read)");
  });

  await t.test("AC-SAL-002 BR-SAL-001 a pipeline needs an Open, a Won and a Lost stage; nothing is saved otherwise", async () => {
    const before = await count("select count(*) from pipelines");
    const stagesBefore = await count("select count(*) from pipeline_stages");
    for (const [label, stages] of [
      ["no Lost", template.filter((s) => s.category !== "LOST")],
      ["no Won", template.filter((s) => s.category !== "WON")],
      ["no Open", [...template.filter((s) => s.category !== "OPEN"), { name: "Also won", category: "WON", probability: 100 }]],
      ["empty", []],
      ["31 stages", [...Array.from({ length: 29 }, (_, i) => ({ name: `Step ${i}`, category: "OPEN", probability: 10 })), template[4], template[5]]],
      ["duplicate names ignoring case", [...template, { name: "qualified", category: "OPEN", probability: 30 }]],
      ["category missing", [{ name: "New", probability: 10 }, template[4], template[5]]],
      ["unknown category", [{ name: "New", category: "PENDING", probability: 10 }, template[4], template[5]]],
      ["unknown field", template.map((s) => ({ ...s, color: "red" }))],
    ]) {
      const res = await create(owner, { name: unique(), stages });
      assert.equal(res.status, 400, label);
      assert.equal(res.body.error.code, "INVALID_INPUT", label);
    }
    for (const body of [{ stages: template }, { name: "", stages: template }, { name: " ", stages: template }, { name: "x".repeat(101), stages: template },
      { name: "Tab\there", stages: template }, { name: unique() }, { name: unique(), stages: template, extra: 1 }]) {
      assert.equal((await create(owner, body)).status, 400, JSON.stringify(body).slice(0, 80));
    }
    assert.equal((await create(owner, { name: "🙂".repeat(100), stages: template })).status, 201, "100 code points are accepted");
    assert.equal(await count("select count(*) from pipelines"), before + 1);
    assert.equal(await count("select count(*) from pipeline_stages"), stagesBefore + 6);
  });

  await t.test("AC-SAL-003 BR-SAL-010 probability bounds when a pipeline is created", async () => {
    const withStage = (stage) => [stage, ...template.slice(4)];
    for (const [label, stages] of [
      ["Won 90", [template[0], { name: "Won", category: "WON", probability: 90 }, template[5]]],
      ["Lost 10", [template[0], template[4], { name: "Lost", category: "LOST", probability: 10 }]],
      ["Open 101", withStage({ name: "New", category: "OPEN", probability: 101 })],
      ["Open -1", withStage({ name: "New", category: "OPEN", probability: -1 })],
      ["Open 2.5", withStage({ name: "New", category: "OPEN", probability: 2.5 })],
      ["Open as text", withStage({ name: "New", category: "OPEN", probability: "50" })],
      ["Open null", withStage({ name: "New", category: "OPEN", probability: null })],
    ]) {
      const res = await create(owner, { name: unique(), stages });
      assert.equal(res.status, 400, label);
      assert.ok(res.body.error.details, label);
    }
    const res = await create(owner, {
      name: unique(),
      stages: [{ name: "Cold", category: "OPEN", probability: 0 }, { name: "Hot", category: "OPEN", probability: 100 }, ...template.slice(4)],
    });
    assert.equal(res.status, 201, "Open 0 and Open 100 are accepted");
    assert.deepEqual(res.body.data.stages.map((s) => s.probability), [0, 100, 100, 0]);
  });

  await t.test("AC-SAL-045 updateStage: Won and Lost probabilities are fixed; Open takes 0 to 100", async () => {
    const pipeline = await fresh();
    const won = byName(pipeline, "Won");
    const lost = byName(pipeline, "Lost");
    const open = byName(pipeline, "Proposal");
    let version = pipeline.version;
    for (const [stage, probability] of [[won, 99], [won, 0], [lost, 1], [lost, 100]]) {
      const res = await editStage(owner, pipeline.id, stage.id, { expectedVersion: version, probability });
      assert.equal(res.status, 400, `${stage.name} ${probability}`);
      assert.match(res.body.error.details.probability, /always have a probability/);
    }
    assert.equal((await stored(pipeline.id)).version, version, "a refused change changes nothing");
    const same = await editStage(owner, pipeline.id, won.id, { expectedVersion: version, probability: 100 });
    assert.equal(same.status, 200, "Won 100 is the value it has: no change");
    assert.equal(same.body.data.version, version);
    for (const probability of [0, 37, 100]) {
      const res = await editStage(owner, pipeline.id, open.id, { expectedVersion: version, probability });
      assert.equal(res.status, 200, String(probability));
      version = res.body.data.version;
      assert.equal(byName(res.body.data, "Proposal").probability, probability);
    }
    for (const probability of [101, -1, 2.5, "40", null]) {
      assert.equal((await editStage(owner, pipeline.id, open.id, { expectedVersion: version, probability })).status, 400, String(probability));
    }
    assert.deepEqual((await storedStages(pipeline.id)).map((s) => s.probability), [10, 25, 100, 75, 100, 0]);
    const entries = (await audit(open.id)).filter((e) => e.action === "stage.updated");
    assert.deepEqual(entries.map((e) => e.changes.probability), [{ old: 50, new: 0 }, { old: 0, new: 37 }, { old: 37, new: 100 }]);
  });

  await t.test("AC-SAL-004 AC-SAL-046 a stage's category never changes, through the API or in SQL", async () => {
    const pipeline = await fresh();
    const open = byName(pipeline, "New");
    const res = await editStage(owner, pipeline.id, open.id, { expectedVersion: pipeline.version, category: "WON" });
    assert.equal(res.status, 400, "there is no category field");
    const withName = await editStage(owner, pipeline.id, open.id, { expectedVersion: pipeline.version, name: "Fresh", category: "WON" });
    assert.equal(withName.status, 400, "not even alongside an allowed change");
    assert.equal((await stored(pipeline.id)).version, 1);
    // Direct SQL with the application role, inside the workspace's context: the trigger refuses (23514).
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      await assert.rejects(
        appRole.query("update pipeline_stages set category = 'WON', probability = 100 where id = $1", [open.id]),
        (error) => error.code === "23514" && error.constraint === "pipeline_stages_category_fixed",
      );
    } finally {
      await appRole.query("rollback");
    }
    // Every role, the migration owner included.
    await assert.rejects(
      admin.query("update pipeline_stages set category = 'LOST', probability = 0 where id = $1", [open.id]),
      (error) => error.code === "23514",
    );
    const other = await fresh();
    await assert.rejects(
      admin.query("update pipeline_stages set pipeline_id = $1 where id = $2", [other.id, open.id]),
      (error) => error.code === "23514" && error.constraint === "pipeline_stages_pipeline_fixed",
      "a stage never moves to another pipeline",
    );
    // The probability check backs BR-SAL-010 below the API.
    await assert.rejects(
      admin.query("update pipeline_stages set probability = 90 where id = $1", [byName(pipeline, "Won").id]),
      (error) => error.code === "23514",
    );
    assert.equal((await storedStages(pipeline.id))[0].category, "OPEN");
  });

  await t.test("AC-SAL-046 BR-SAL-026 pipelines and stages are never deleted", async () => {
    const pipeline = await fresh();
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      assert.ok(Number((await appRole.query("select count(*) from pipeline_stages")).rows[0].count) > 0, "the app role reads inside the context");
      await appRole.query("savepoint s");
      await assert.rejects(appRole.query("delete from pipeline_stages where pipeline_id = $1", [pipeline.id]), (error) => error.code === "42501");
      await appRole.query("rollback to savepoint s");
      await assert.rejects(appRole.query("delete from pipelines where id = $1", [pipeline.id]), (error) => error.code === "42501");
      await appRole.query("rollback to savepoint s");
      await assert.rejects(appRole.query("truncate pipeline_stages"), (error) => error.code === "42501");
      await appRole.query("rollback to savepoint s");
      await assert.rejects(appRole.query("truncate pipelines"), (error) => error.code === "42501");
    } finally {
      await appRole.query("rollback");
    }
    // The API's DELETE methods archive: the rows stay.
    const stage = byName(pipeline, "Proposal");
    assert.equal((await archiveStage(owner, pipeline.id, stage.id, 1)).status, 204);
    assert.equal((await archive(owner, pipeline.id, 2)).status, 204);
    assert.equal(await count("select count(*) from pipelines where id = $1 and archived_at is not null", [pipeline.id]), 1);
    assert.equal(await count("select count(*) from pipeline_stages where pipeline_id = $1", [pipeline.id]), 6);
    // Stages reference their pipeline with a restricting key: even the owner role cannot remove a pipeline under them.
    await assert.rejects(admin.query("delete from pipelines where id = $1", [pipeline.id]), (error) => error.code === "23503");
  });

  await t.test("TC-SAL-001 RLS: the app role sees no pipeline or stage without tenant context", async () => {
    assert.equal(Number((await appRole.query("select count(*) from pipelines")).rows[0].count), 0);
    assert.equal(Number((await appRole.query("select count(*) from pipeline_stages")).rows[0].count), 0);
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [randomUUID()]);
      await assert.rejects(
        appRole.query("insert into pipelines (workspace_id, name) values ($1, 'Smuggled')", [ws.id]),
        (error) => error.code === "42501",
        "the policy refuses rows of another workspace",
      );
    } finally {
      await appRole.query("rollback");
    }
  });

  await t.test("AC-SAL-005 Managers and Reps cannot configure pipelines; nothing changes", async () => {
    const pipeline = await fresh();
    const stage = byName(pipeline, "Proposal");
    await archiveStage(owner, pipeline.id, byName(pipeline, "Negotiation").id, 1);
    const archivedStage = byName(pipeline, "Negotiation");
    const before = await storedStages(pipeline.id);
    for (const as of [manager, rep]) {
      const results = {
        create: (await create(as, { name: "Not allowed", stages: template })).status,
        update: (await rename(as, pipeline.id, { expectedVersion: 2, name: "Not allowed" })).status,
        archive: (await archive(as, pipeline.id, 2)).status,
        restore: (await restore(as, pipeline.id, 2)).status,
        createStage: (await addStage(as, pipeline.id, { expectedVersion: 2, name: "Not allowed", category: "OPEN", probability: 5 })).status,
        updateStage: (await editStage(as, pipeline.id, stage.id, { expectedVersion: 2, probability: 99 })).status,
        archiveStage: (await archiveStage(as, pipeline.id, stage.id, 2)).status,
        restoreStage: (await restoreStage(as, pipeline.id, archivedStage.id, 2)).status,
      };
      assert.deepEqual(Object.values(results), Array(8).fill(403), JSON.stringify(results));
      assert.equal((await list(as)).status, 200);
    }
    assert.equal(await count("select count(*) from pipelines where name = 'Not allowed'"), 0);
    assert.deepEqual(await storedStages(pipeline.id), before);
    assert.equal((await stored(pipeline.id)).version, 2);
    // An Admin may (pipelines.manage is Owner and Admin).
    assert.equal((await rename(adminUser, pipeline.id, { expectedVersion: 2, name: unique("Admin named") })).status, 200);
  });

  await t.test("AC-SAL-005 a member demoted after the request was authorized acts with current rights", async () => {
    const pipeline = await fresh();
    const { rows: [m] } = await admin.query("select id from workspace_memberships where workspace_id = $1 and user_id = $2", [ws.id, adminUser.id]);
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [m.id]);
    try {
      assert.equal((await rename(adminUser, pipeline.id, { expectedVersion: 1, name: "Demoted" })).status, 403);
    } finally {
      await admin.query("update workspace_memberships set role = 'ADMIN' where id = $1", [m.id]);
    }
    assert.equal((await stored(pipeline.id)).name, pipeline.name);
  });

  await t.test("AC-SAL-006 the only active stage of a category cannot be archived (D50)", async () => {
    const pipeline = await fresh();
    for (const name of ["Won", "Lost"]) {
      const res = await archiveStage(owner, pipeline.id, byName(pipeline, name).id, 1);
      assert.equal(res.status, 409, name);
      assert.equal(res.body.error.code, "LAST_STAGE_OF_CATEGORY");
    }
    // The last Open stage, after the other three are archived.
    let version = 1;
    for (const name of ["New", "Qualified", "Proposal"]) {
      assert.equal((await archiveStage(owner, pipeline.id, byName(pipeline, name).id, version)).status, 204, name);
      version += 1;
    }
    const last = await archiveStage(owner, pipeline.id, byName(pipeline, "Negotiation").id, version);
    assert.equal(last.status, 409);
    assert.equal(last.body.error.code, "LAST_STAGE_OF_CATEGORY");
    assert.match(last.body.error.message, /only Open stage/);
    // With a second Won stage, the first may go; archived stages keep their row, the others close the gap.
    const added = await addStage(owner, pipeline.id, { expectedVersion: version, name: "Won – signed", category: "WON", probability: 100 });
    assert.equal(added.status, 201);
    version = added.body.data.version;
    assert.equal((await archiveStage(owner, pipeline.id, byName(pipeline, "Won").id, version)).status, 204);
    const stages = await storedStages(pipeline.id);
    assert.deepEqual(
      stages.filter((s) => !s.archived_at).map((s) => [s.name, s.position]),
      [["Negotiation", 1], ["Lost", 2], ["Won – signed", 3]],
    );
    assert.equal(stages.filter((s) => s.archived_at).length, 4);
    assert.equal(await count("select count(*) from audit_logs where action = 'stage.archived' and entity_id = any($1)", [stages.map((s) => s.id)]), 4);
  });

  await t.test("BR-SAL-011 names are unique ignoring case among active pipelines and active stages", async () => {
    const first = await fresh();
    const taken = await create(owner, { name: first.name.toUpperCase(), stages: template });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, "DUPLICATE_NAME");
    const second = await fresh();
    const renamed = await rename(owner, second.id, { expectedVersion: 1, name: first.name.toLowerCase() });
    assert.equal(renamed.status, 409);
    assert.equal(renamed.body.error.code, "DUPLICATE_NAME");
    // An archived pipeline frees its name; restoring it while another pipeline holds the name is refused.
    assert.equal((await archive(owner, first.id, 1)).status, 204);
    const reused = await create(owner, { name: first.name, stages: template });
    assert.equal(reused.status, 201, "an archived pipeline's name may be reused");
    const blocked = await restore(owner, first.id, 2);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "DUPLICATE_NAME");
    assert.equal((await stored(first.id)).version, 2, "nothing changed");
    // Stage names.
    const pipeline = await fresh();
    const dup = await addStage(owner, pipeline.id, { expectedVersion: 1, name: "PROPOSAL", category: "OPEN", probability: 5 });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, "DUPLICATE_NAME");
    const dupRename = await editStage(owner, pipeline.id, byName(pipeline, "New").id, { expectedVersion: 1, name: "won" });
    assert.equal(dupRename.status, 409);
    assert.equal((await archiveStage(owner, pipeline.id, byName(pipeline, "Proposal").id, 1)).status, 204);
    const again = await addStage(owner, pipeline.id, { expectedVersion: 2, name: "Proposal", category: "OPEN", probability: 55 });
    assert.equal(again.status, 201, "an archived stage's name may be reused");
    const restoreClash = await restoreStage(owner, pipeline.id, byName(pipeline, "Proposal").id, 3);
    assert.equal(restoreClash.status, 409);
    assert.equal(restoreClash.body.error.code, "DUPLICATE_NAME");
    // Renaming a stage to its own name in another case is a rename, not a clash.
    const recased = await editStage(owner, pipeline.id, byName(pipeline, "New").id, { expectedVersion: 3, name: "NEW" });
    assert.equal(recased.status, 200);
    // The same stage names may appear in other pipelines.
    assert.equal((await fresh()).stages.length, 6);
  });

  await t.test("Board positions: insert, move, archive and restore keep active stages numbered 1 to n", async () => {
    const pipeline = await fresh();
    const positions = async () =>
      (await storedStages(pipeline.id)).filter((s) => !s.archived_at).map((s) => s.name);
    const inserted = await addStage(owner, pipeline.id, { expectedVersion: 1, name: "Demo", category: "OPEN", probability: 40, position: 3 });
    assert.equal(inserted.status, 201);
    assert.deepEqual(active(inserted.body.data).map((s) => [s.name, s.position]), [
      ["New", 1], ["Qualified", 2], ["Demo", 3], ["Proposal", 4], ["Negotiation", 5], ["Won", 6], ["Lost", 7],
    ]);
    const appended = await addStage(owner, pipeline.id, { expectedVersion: 2, name: "Trial", category: "OPEN", probability: 60 });
    assert.equal(byName(appended.body.data, "Trial").position, 8, "omitted position means last");
    for (const position of [10, 0, -1, 1.5]) {
      assert.equal((await addStage(owner, pipeline.id, { expectedVersion: 3, name: "Bad", category: "OPEN", probability: 1, position })).status, 400, String(position));
    }
    assert.equal((await addStage(owner, pipeline.id, { expectedVersion: 3, name: "Edge", category: "OPEN", probability: 1, position: 9 })).status, 201, "one past the last");
    const trial = byName(appended.body.data, "Trial");
    const up = await editStage(owner, pipeline.id, trial.id, { expectedVersion: 4, position: 1 });
    assert.equal(up.status, 200);
    assert.deepEqual(await positions(), ["Trial", "New", "Qualified", "Demo", "Proposal", "Negotiation", "Won", "Lost", "Edge"]);
    const down = await editStage(owner, pipeline.id, trial.id, { expectedVersion: 5, position: 9 });
    assert.equal(down.status, 200);
    assert.deepEqual(await positions(), ["New", "Qualified", "Demo", "Proposal", "Negotiation", "Won", "Lost", "Edge", "Trial"]);
    assert.equal((await editStage(owner, pipeline.id, trial.id, { expectedVersion: 6, position: 10 })).status, 400, "beyond the last");
    const demo = byName(inserted.body.data, "Demo");
    assert.equal((await archiveStage(owner, pipeline.id, demo.id, 6)).status, 204);
    assert.deepEqual(await positions(), ["New", "Qualified", "Proposal", "Negotiation", "Won", "Lost", "Edge", "Trial"]);
    const archivedEdit = await editStage(owner, pipeline.id, demo.id, { expectedVersion: 7, probability: 41 });
    assert.equal(archivedEdit.status, 409);
    assert.equal(archivedEdit.body.error.code, "ALREADY_ARCHIVED");
    const again = await archiveStage(owner, pipeline.id, demo.id, 7);
    assert.equal(again.body.error.code, "ALREADY_ARCHIVED");
    const back = await restoreStage(owner, pipeline.id, demo.id, 7);
    assert.equal(back.status, 200);
    assert.deepEqual(await positions(), ["New", "Qualified", "Proposal", "Negotiation", "Won", "Lost", "Edge", "Trial", "Demo"]);
    const notArchived = await restoreStage(owner, pipeline.id, demo.id, 8);
    assert.equal(notArchived.body.error.code, "NOT_ARCHIVED");
    // The response lists active stages in order, then archived ones.
    await archiveStage(owner, pipeline.id, byName(pipeline, "New").id, 8);
    const listed = (await list(owner, "?includeArchived=true")).body.data.find((p) => p.id === pipeline.id);
    assert.deepEqual(listed.stages.map((s) => s.position), [1, 2, 3, 4, 5, 6, 7, 8, 1]);
    assert.ok(listed.stages.at(-1).archivedAt);
    const plain = (await list(owner)).body.data.find((p) => p.id === pipeline.id);
    assert.equal(plain.stages.length, 8, "archived stages are left out by default");
    const changes = (await audit(trial.id)).filter((e) => e.action === "stage.updated").map((e) => e.changes);
    assert.deepEqual(changes, [{ position: { old: 8, new: 1 } }, { position: { old: 1, new: 9 } }]);
  });

  await t.test("AC-SAL-008 at most 20 active pipelines per workspace and 30 active stages per pipeline", async () => {
    const limitOwner = await user("Lima Owner");
    const small = await workspace("Limits Co", [{ user: limitOwner, role: "OWNER" }]);
    const made = [];
    for (let i = 0; i < 19; i++) {
      const res = await create(limitOwner, { name: `P${i}`, stages: template }, { workspaceId: small.id });
      assert.equal(res.status, 201);
      made.push(res.body.data);
    }
    // Two requests race for the 20th slot: exactly one wins.
    const race = await Promise.all([0, 1].map((i) => create(limitOwner, { name: `Race ${i}`, stages: template }, { workspaceId: small.id })));
    assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
    assert.equal(race.find((r) => r.status === 409).body.error.code, "LIMIT_REACHED");
    const over = await create(limitOwner, { name: "P21", stages: template }, { workspaceId: small.id });
    assert.equal(over.status, 409);
    assert.equal(over.body.error.code, "LIMIT_REACHED");
    assert.equal(await count("select count(*) from pipelines where workspace_id = $1", [small.id]), 20);
    // Archiving frees a slot; restoring past the limit is refused.
    const smallPath = (tpl, ids) => path(tpl, { workspaceId: small.id, ...ids });
    const first = made[0];
    assert.equal((await call("DELETE", T.pipeline, { path: `${smallPath(T.pipeline, { pipelineId: first.id })}?expectedVersion=1`, as: limitOwner })).status, 204);
    assert.equal((await create(limitOwner, { name: "P21", stages: template }, { workspaceId: small.id })).status, 201);
    const refused = await call("POST", T.restore, { path: smallPath(T.restore, { pipelineId: first.id }), as: limitOwner, body: { expectedVersion: 2 } });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, "LIMIT_REACHED");

    // Stages: a pipeline created with 30, a 31st refused; archive one, restore past the limit refused.
    const thirty = [...Array.from({ length: 28 }, (_, i) => ({ name: `Step ${i + 1}`, category: "OPEN", probability: i })), template[4], template[5]];
    const full = await fresh(thirty);
    assert.equal(full.stages.length, 30);
    const extra = await addStage(owner, full.id, { expectedVersion: 1, name: "Step 31", category: "OPEN", probability: 5 });
    assert.equal(extra.status, 409);
    assert.equal(extra.body.error.code, "LIMIT_REACHED");
    const step1 = byName(full, "Step 1");
    assert.equal((await archiveStage(owner, full.id, step1.id, 1)).status, 204);
    assert.equal((await addStage(owner, full.id, { expectedVersion: 2, name: "Step 31", category: "OPEN", probability: 5 })).status, 201);
    const restoreOver = await restoreStage(owner, full.id, step1.id, 3);
    assert.equal(restoreOver.status, 409);
    assert.equal(restoreOver.body.error.code, "LIMIT_REACHED");
  });

  await t.test("AC-SAL-009 two Admins edit the same pipeline from one version: one succeeds, the other gets 409", async () => {
    const pipeline = await fresh();
    // Bring it to version 4.
    await rename(owner, pipeline.id, { expectedVersion: 1, name: unique() });
    await editStage(owner, pipeline.id, byName(pipeline, "New").id, { expectedVersion: 2, probability: 15 });
    await editStage(owner, pipeline.id, byName(pipeline, "Qualified").id, { expectedVersion: 3, probability: 30 });
    assert.equal((await stored(pipeline.id)).version, 4);
    const results = await Promise.all([
      rename(owner, pipeline.id, { expectedVersion: 4, name: unique("Concurrent") }),
      editStage(adminUser, pipeline.id, byName(pipeline, "Proposal").id, { expectedVersion: 4, probability: 55 }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(results.find((r) => r.status === 409).body.error.code, "VERSION_CONFLICT");
    assert.equal((await stored(pipeline.id)).version, 5);
    // Every pipeline and stage command checks the version.
    const stale = {
      update: await rename(owner, pipeline.id, { expectedVersion: 4, name: "Stale" }),
      archive: await archive(owner, pipeline.id, 4),
      restore: await restore(owner, pipeline.id, 4),
      createStage: await addStage(owner, pipeline.id, { expectedVersion: 4, name: "Stale", category: "OPEN", probability: 1 }),
      updateStage: await editStage(owner, pipeline.id, byName(pipeline, "New").id, { expectedVersion: 4, name: "Stale" }),
      archiveStage: await archiveStage(owner, pipeline.id, byName(pipeline, "New").id, 4),
    };
    for (const [op, res] of Object.entries(stale)) {
      assert.equal(res.status, 409, op);
      assert.equal(res.body.error.code, "VERSION_CONFLICT", op);
    }
    assert.equal((await stored(pipeline.id)).version, 5);
  });

  await t.test("REQ-SAL-002 REQ-SAL-003 rename, archive and restore a pipeline, audited", async () => {
    const pipeline = await fresh();
    const renamed = await rename(owner, pipeline.id, { expectedVersion: 1, name: "Renamed pipeline" });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.data.version, 2);
    const same = await rename(owner, pipeline.id, { expectedVersion: 2, name: "Renamed pipeline" });
    assert.equal(same.body.data.version, 2, "an unchanged name is not a change");
    assert.equal((await archive(owner, pipeline.id, 2)).status, 204);
    assert.equal((await archive(owner, pipeline.id, 3)).body.error.code, "ALREADY_ARCHIVED");
    assert.ok(!(await list(owner)).body.data.some((p) => p.id === pipeline.id), "archived pipelines leave the default list");
    const withArchived = (await list(owner, "?includeArchived=true")).body.data.find((p) => p.id === pipeline.id);
    assert.ok(withArchived.archivedAt);
    // Stages of an archived pipeline can still be configured before it is restored.
    assert.equal((await editStage(owner, pipeline.id, byName(pipeline, "New").id, { expectedVersion: 3, probability: 12 })).status, 200);
    const restored = await restore(owner, pipeline.id, 4);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.data.archivedAt, null);
    assert.equal((await restore(owner, pipeline.id, 5)).body.error.code, "NOT_ARCHIVED");
    assert.deepEqual((await audit(pipeline.id)).map((e) => [e.action, e.changes]), [
      ["pipeline.created", { name: pipeline.name, stageCount: 6 }],
      ["pipeline.updated", { name: { old: pipeline.name, new: "Renamed pipeline" } }],
      ["pipeline.archived", { archived: { old: false, new: true } }],
      ["pipeline.restored", { archived: { old: true, new: false } }],
    ]);
    for (const query of ["?includeArchived=yes", "?includeArchived=", "?other=1"]) {
      assert.equal((await list(owner, query)).status, 400, query);
    }
  });

  await t.test("Pipelines of another workspace, and stages of another pipeline, look missing", async () => {
    const outsider = await user("Otto Outsider");
    const other = await workspace("Other Co", [{ user: outsider, role: "OWNER" }]);
    const theirs = (await create(outsider, { name: "Theirs", stages: template }, { workspaceId: other.id })).body.data;
    const stage = theirs.stages[0];
    const results = [
      await rename(owner, theirs.id, { expectedVersion: 1, name: "Taken" }),
      await archive(owner, theirs.id, 1),
      await restore(owner, theirs.id, 1),
      await addStage(owner, theirs.id, { expectedVersion: 1, name: "Taken", category: "OPEN", probability: 1 }),
      await editStage(owner, theirs.id, stage.id, { expectedVersion: 1, name: "Taken" }),
      await archiveStage(owner, theirs.id, stage.id, 1),
      await restoreStage(owner, theirs.id, stage.id, 1),
    ];
    assert.deepEqual(results.map((r) => r.status), Array(7).fill(404));
    assert.ok(!(await list(owner)).body.data.some((p) => p.id === theirs.id));
    assert.equal((await list(owner, "", other.id)).status, 404, "a workspace the caller is not in looks missing");
    // A stage addressed through a pipeline it does not belong to.
    const mine = await fresh();
    const elsewhere = await fresh();
    const wrongPipeline = await editStage(owner, mine.id, elsewhere.stages[0].id, { expectedVersion: 1, name: "Moved" });
    assert.equal(wrongPipeline.status, 404);
    assert.equal(await count("select count(*) from pipelines where name = 'Taken'"), 0);
    assert.equal((await stored(theirs.id)).version, 1);
    for (const bad of ["not-a-uuid", "00000000-0000-0000-0000-00000000000g"]) {
      assert.equal((await rename(owner, bad, { expectedVersion: 1, name: "x" }, { contract: false })).status, 400);
    }
  });

  await t.test("AC-SAL-042 unsafe pipeline operations need CSRF proof and the configured Origin", async () => {
    const pipeline = await fresh();
    await archiveStage(owner, pipeline.id, byName(pipeline, "Proposal").id, 1);
    const stage = byName(pipeline, "New");
    const archivedStage = byName(pipeline, "Proposal");
    const before = { pipeline: await stored(pipeline.id), stages: await storedStages(pipeline.id) };
    const refusals = [{ headers: { "X-CSRF-Token": "" } }, { headers: { "X-CSRF-Token": "forged" } }, { headers: { Origin: "https://evil.example" } }];
    for (const options of refusals) {
      const results = [
        await create(owner, { name: "Should Not Exist", stages: template }, options),
        await rename(owner, pipeline.id, { expectedVersion: 2, name: "Should Not Exist" }, options),
        await archive(owner, pipeline.id, 2, options),
        await restore(owner, pipeline.id, 2, options),
        await addStage(owner, pipeline.id, { expectedVersion: 2, name: "Should Not Exist", category: "OPEN", probability: 1 }, options),
        await editStage(owner, pipeline.id, stage.id, { expectedVersion: 2, probability: 1 }, options),
        await archiveStage(owner, pipeline.id, stage.id, 2, options),
        await restoreStage(owner, pipeline.id, archivedStage.id, 2, options),
      ];
      assert.deepEqual(results.map((r) => r.status), Array(8).fill(403), JSON.stringify(options));
    }
    assert.equal(await count("select count(*) from pipelines where name = 'Should Not Exist'"), 0);
    assert.deepEqual({ pipeline: await stored(pipeline.id), stages: await storedStages(pipeline.id) }, before);
  });

  await t.test("Races: two renames to one name, and two stages inserted at one position, never both succeed", async () => {
    // Earlier subtests filled this workspace's 20 active slots; archive them (fixture reset) so these start clean.
    await admin.query("update pipelines set archived_at = now() where workspace_id = $1 and archived_at is null", [ws.id]);
    const [a, b] = [await fresh(), await fresh()];
    const target = unique("Contested");
    const renames = await Promise.all([
      rename(owner, a.id, { expectedVersion: 1, name: target }),
      rename(adminUser, b.id, { expectedVersion: 1, name: target.toUpperCase() }),
    ]);
    assert.deepEqual(renames.map((r) => r.status).sort(), [200, 409]);
    assert.equal(renames.find((r) => r.status === 409).body.error.code, "DUPLICATE_NAME");
    assert.equal(await count("select count(*) from pipelines where lower(name) = lower($1) and archived_at is null", [target]), 1);

    const pipeline = await fresh();
    const inserts = await Promise.all(
      ["Alpha", "Beta"].map((name, i) => addStage(i ? adminUser : owner, pipeline.id, { expectedVersion: 1, name, category: "OPEN", probability: 5, position: 2 })),
    );
    assert.deepEqual(inserts.map((r) => r.status).sort(), [201, 409]);
    const positions = (await storedStages(pipeline.id)).map((s) => s.position);
    assert.deepEqual(positions, [1, 2, 3, 4, 5, 6, 7], "active positions stay 1 to n");
  });

  await t.test("Edge inputs: empty change, unknown IDs, no session, explicit includeArchived=false", async () => {
    const pipeline = await fresh();
    const stage = byName(pipeline, "New");
    const empty = await editStage(owner, pipeline.id, stage.id, { expectedVersion: 1 });
    assert.equal(empty.status, 400, "an update without a change is refused");
    assert.equal((await editStage(owner, pipeline.id, randomUUID(), { expectedVersion: 1, name: "Ghost" })).status, 404);
    assert.equal((await rename(owner, randomUUID(), { expectedVersion: 1, name: "Ghost" })).status, 404);
    assert.equal((await archiveStage(owner, pipeline.id, stage.id, 0, { contract: false })).status, 400, "version 0");
    assert.equal((await call("DELETE", T.pipeline, { path: at(T.pipeline, { pipelineId: pipeline.id }), as: owner })).status, 400, "no expectedVersion");
    assert.equal((await list(undefined)).status, 401);
    assert.equal((await create(undefined, { name: "Anonymous", stages: template })).status, 401);
    assert.deepEqual((await list(owner, "?includeArchived=false")).body, (await list(owner)).body);
    assert.equal((await stored(pipeline.id)).version, 1, "nothing changed");
  });

  await t.test("REQ-SAL-013 every change is audited once; a request that changes nothing writes no entry", async () => {
    const pipeline = await fresh();
    const stage = byName(pipeline, "Proposal");
    const before = await count("select count(*) from audit_logs where entity_id = any($1)", [[pipeline.id, ...pipeline.stages.map((s) => s.id)]]);
    assert.equal((await rename(owner, pipeline.id, { expectedVersion: 1, name: pipeline.name })).status, 200);
    assert.equal((await editStage(owner, pipeline.id, stage.id, { expectedVersion: 1, name: "Proposal", probability: 50, position: 3 })).status, 200);
    assert.equal(await count("select count(*) from audit_logs where entity_id = any($1)", [[pipeline.id, ...pipeline.stages.map((s) => s.id)]]), before);
    assert.equal((await stored(pipeline.id)).version, 1, "no-op requests keep the version");
    assert.equal((await archiveStage(owner, pipeline.id, stage.id, 1)).status, 204);
    assert.equal((await restoreStage(owner, pipeline.id, stage.id, 2)).status, 200);
    assert.deepEqual((await audit(stage.id)).map((e) => [e.action, e.entity_type, e.changes]), [
      ["stage.created", "stage", { pipelineId: pipeline.id, name: "Proposal", category: "OPEN", probability: 50, position: 3 }],
      ["stage.archived", "stage", { archived: { old: false, new: true } }],
      ["stage.restored", "stage", { archived: { old: true, new: false } }],
    ]);
  });
});
