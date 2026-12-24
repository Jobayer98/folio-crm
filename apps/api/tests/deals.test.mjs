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
  stage: `${W}/pipelines/{pipelineId}/stages/{stageId}`,
  deals: `${W}/deals`,
  deal: `${W}/deals/{dealId}`,
  restore: `${W}/deals/{dealId}/restore`,
  contact: `${W}/deals/{dealId}/contacts/{contactId}`,
  history: `${W}/deals/{dealId}/history`,
  companies: `${W}/companies`,
  contacts: `${W}/contacts`,
};
const template = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Proposal", category: "OPEN", probability: 50 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// Integration against PostgreSQL and Redis; every response is validated against the bundled contract
// (TC-SAL-007). Covers TC-SAL-002 (create, edit, contacts, currency lock: AC-SAL-010 to 013, 015, 018, 051), TC-SAL-005
// (visibility, cross-tenant IDs, owners: AC-SAL-014, 016, 017, 019, the read part of 035), the CREATED and
// AMOUNT_CHANGED parts of TC-SAL-003 (AC-SAL-048, 049), TC-SAL-009 (AC-SAL-046, 047), the open-deal guards of
// TC-SAL-001 (AC-SAL-006, 007) and the deal operations of AC-SAL-042.
test("Deals against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_deals_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (tpl, values) => tpl.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const ws = await workspace("Deals Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" }, { user: otherRep, role: "REP" },
  ]);
  const [ownerId, adminId, managerId, repId, otherRepId] = ws.memberships;
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }

  const at = (tpl, ids = {}, workspaceId = ws.id) => path(tpl, { workspaceId, ...ids });
  let serial = 0;
  const unique = (prefix) => `${prefix} ${++serial}`;
  const newPipeline = async (workspaceId = ws.id, as = owner) => {
    const res = await call("POST", T.pipelines, { path: at(T.pipelines, {}, workspaceId), as, body: { name: unique("Pipeline"), stages: template } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const p = res.body.data;
    return { ...p, stage: (name) => p.stages.find((s) => s.name === name) };
  };
  const pipeline = await newPipeline();
  const create = (as, body, options = {}) => call("POST", T.deals, { path: at(T.deals), as, body, ...options });
  const base = (overrides = {}) => ({ title: unique("Deal"), amount: "100", pipelineId: pipeline.id, stageId: pipeline.stage("New").id, ...overrides });
  const deal = async (as = owner, overrides = {}) => {
    const res = await create(as, base(overrides));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const get = (as, dealId, workspaceId = ws.id) => call("GET", T.deal, { path: at(T.deal, { dealId }, workspaceId), as });
  const update = (as, dealId, body, options = {}) => call("PATCH", T.deal, { path: at(T.deal, { dealId }), as, body, ...options });
  const archive = (as, dealId, version, options = {}) => call("DELETE", T.deal, { path: `${at(T.deal, { dealId })}?expectedVersion=${version}`, as, ...options });
  const restore = (as, dealId, version, options = {}) => call("POST", T.restore, { path: at(T.restore, { dealId }), as, body: { expectedVersion: version }, ...options });
  const putContact = (as, dealId, contactId, body, options = {}) => call("PUT", T.contact, { path: at(T.contact, { dealId, contactId }), as, body, ...options });
  const removeContact = (as, dealId, contactId, version, options = {}) =>
    call("DELETE", T.contact, { path: `${at(T.contact, { dealId, contactId })}?expectedVersion=${version}`, as, ...options });
  const history = (as, dealId, query = "") => call("GET", T.history, { path: `${at(T.history, { dealId })}${query}`, as });
  const list = (as, query = "") => call("GET", T.deals, { path: `${at(T.deals)}${query}`, as });
  const entries = async (dealId) =>
    (await admin.query("select * from deal_history where deal_id = $1 order by sequence", [dealId])).rows;
  const audit = async (entityId) =>
    (await admin.query("select action, changes, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at, id", [entityId])).rows;
  const company = async (ownerMembershipId, as = owner) =>
    (await call("POST", T.companies, { path: at(T.companies), as, body: { name: unique("Company"), ownerMembershipId } })).body.data;
  const contact = async (ownerMembershipId, as = owner) =>
    (await call("POST", T.contacts, { path: at(T.contacts), as, body: { lastName: unique("Person"), email: `${randomUUID()}@example.test`, ownerMembershipId } })).body.data;
  const archiveStage = (as, p, stageId, version) =>
    call("DELETE", T.stage, { path: `${at(T.stage, { pipelineId: p.id, stageId })}?expectedVersion=${version}`, as });
  const pipelineVersion = async (id) => (await admin.query("select version from pipelines where id = $1", [id])).rows[0].version;
  /** Closes a deal as Won through SQL; used where a closed deal is the precondition. */
  const closeWon = (dealId, p = pipeline) =>
    admin.query("update deals set stage_id = $2, closed_at = now(), closing_amount = amount where id = $1", [dealId, p.stage("Won").id]);

  await t.test("AC-SAL-010 AC-SAL-015 a deal is created with history entry 1, placed last, and locks the currency", async () => {
    assert.equal((await admin.query("select currency_locked_at from workspaces where id = $1", [ws.id])).rows[0].currency_locked_at, null);
    const first = await deal(owner, { title: "Website redesign", amount: "12500.5", expectedCloseDate: "2027-03-31" });
    assert.equal(first.amount, "12500.50", "amounts come back with two decimals");
    assert.deepEqual([first.version, first.stage.name, first.stage.category, first.stage.probability, first.pipeline.id], [1, "New", "OPEN", 25, pipeline.id]);
    assert.deepEqual([first.ownerMembershipId, first.ownerName, first.expectedCloseDate, first.closedAt, first.company, first.contacts], [ownerId, "Olga Owner", "2027-03-31", null, null, []]);
    const [entry, ...rest] = await entries(first.id);
    assert.equal(rest.length, 0);
    assert.deepEqual(
      [entry.sequence, entry.kind, entry.from_stage_id, entry.to_stage_id, entry.to_category, entry.to_probability, entry.amount, entry.previous_amount, entry.changed_by_membership_id, entry.workspace_id, entry.pipeline_id],
      [1, "CREATED", null, pipeline.stage("New").id, "OPEN", 25, "12500.50", null, ownerId, ws.id, pipeline.id],
    );
    assert.match(entry.request_id, /^[0-9a-f-]{36}$/);
    const [created] = await audit(first.id);
    assert.equal(created.action, "deal.created");
    assert.equal(created.changes.title, "Website redesign");
    // The second deal in the stage sorts after the first.
    const second = await deal();
    const { rows } = await admin.query("select id, sort_order from deals where id = any($1)", [[first.id, second.id]]);
    const order = Object.fromEntries(rows.map((r) => [r.id, Number(r.sort_order)]));
    assert.ok(order[second.id] > order[first.id], "appears at the end of its column");
    const locked = (await admin.query("select currency_locked_at from workspaces where id = $1", [ws.id])).rows[0].currency_locked_at;
    assert.ok(locked, "the first deal locks the currency");
    await deal();
    assert.equal((await admin.query("select currency_locked_at from workspaces where id = $1", [ws.id])).rows[0].currency_locked_at.getTime(), locked.getTime());
    const version = (await admin.query("select version from workspaces where id = $1", [ws.id])).rows[0].version;
    const changed = await call("PATCH", W, { path: `/api/v1/workspaces/${ws.id}`, as: owner, body: { expectedVersion: version, currency: "USD" } });
    assert.equal(changed.status, 409, "the currency cannot change once locked");
    assert.equal(changed.body.error.code, "CURRENCY_LOCKED");
  });

  await t.test("AC-SAL-015 two first deals created concurrently both succeed and lock once", async () => {
    const boss = await user("Bea Boss");
    const other = await workspace("Fresh Co", [{ user: boss, role: "OWNER" }]);
    const p = await newPipeline(other.id, boss);
    const results = await Promise.all([0, 1].map((i) =>
      call("POST", T.deals, { path: at(T.deals, {}, other.id), as: boss, body: { title: `Race ${i}`, amount: "1", pipelineId: p.id, stageId: p.stage("New").id } })));
    assert.deepEqual(results.map((r) => r.status), [201, 201]);
    assert.ok((await admin.query("select currency_locked_at from workspaces where id = $1", [other.id])).rows[0].currency_locked_at);
  });

  await t.test("AC-SAL-011 AC-SAL-051 deals start only in active Open stages of the pipeline; nothing is created otherwise", async () => {
    const before = await count("select count(*) from deals");
    for (const [stageName, code] of [["Won", "STAGE_NOT_OPEN"], ["Lost", "STAGE_NOT_OPEN"]]) {
      const res = await create(owner, base({ stageId: pipeline.stage(stageName).id }));
      assert.equal(res.status, 400, stageName);
      assert.equal(res.body.error.code, code);
    }
    const other = await newPipeline();
    const foreignStage = await create(owner, base({ stageId: other.stage("New").id }));
    assert.equal(foreignStage.body.error.code, "STAGE_NOT_IN_PIPELINE", "BR-SAL-002");
    assert.equal((await create(owner, base({ pipelineId: randomUUID() }))).status, 404);
    // An archived stage, and an active stage of an archived pipeline.
    const extra = await call("POST", `${T.pipeline}/stages`, { path: `${at(T.pipeline, { pipelineId: other.id })}/stages`, as: owner, body: { expectedVersion: 1, name: "Extra", category: "OPEN", probability: 5 } });
    const extraStage = extra.body.data.stages.find((s) => s.name === "Extra");
    assert.equal((await archiveStage(owner, other, extraStage.id, 2)).status, 204);
    const archivedStage = await create(owner, base({ pipelineId: other.id, stageId: extraStage.id }));
    assert.equal(archivedStage.status, 400);
    assert.equal(archivedStage.body.error.code, "STAGE_ARCHIVED");
    assert.equal((await call("DELETE", T.pipeline, { path: `${at(T.pipeline, { pipelineId: other.id })}?expectedVersion=3`, as: owner })).status, 204);
    const archivedPipeline = await create(owner, base({ pipelineId: other.id, stageId: other.stage("New").id }));
    assert.equal(archivedPipeline.body.error.code, "STAGE_ARCHIVED");
    assert.equal(await count("select count(*) from deals"), before);
  });

  await t.test("AC-SAL-012 amount bounds; AC-SAL-013 contacts rules; other bad input is 400", async () => {
    for (const amount of ["-1", "1.234", "1e3", "NaN", "10000000000000000.00", "01", " ", "", "1,000", 100, null]) {
      const res = await create(owner, base({ amount }));
      assert.equal(res.status, 400, JSON.stringify(amount));
    }
    for (const [amount, stored] of [["0", "0.00"], ["9999999999999999.99", "9999999999999999.99"], ["0.5", "0.50"]]) {
      const res = await create(owner, base({ amount }));
      assert.equal(res.status, 201, amount);
      assert.equal(res.body.data.amount, stored);
      assert.equal((await admin.query("select amount from deals where id = $1", [res.body.data.id])).rows[0].amount, stored, "no precision lost");
    }
    const people = [await contact(ownerId), await contact(ownerId)];
    const before = await count("select count(*) from deals");
    const twoPrimary = await create(owner, base({ contacts: people.map((c) => ({ contactId: c.id, isPrimary: true })) }));
    assert.equal(twoPrimary.status, 400);
    assert.match(twoPrimary.body.error.details.contacts, /one primary/);
    const many = Array.from({ length: 51 }, () => ({ contactId: randomUUID(), isPrimary: false }));
    assert.equal((await create(owner, base({ contacts: many }))).status, 400, "51 contacts");
    assert.equal((await create(owner, base({ contacts: [people[0], people[0]].map((c) => ({ contactId: c.id, isPrimary: false })) }))).status, 400, "duplicate");
    for (const body of [base({ title: "" }), base({ title: "x".repeat(201) }), base({ expectedCloseDate: "2027-02-30" }), base({ expectedCloseDate: "31/03/2027" }), base({ extra: 1 }), { amount: "1" }]) {
      assert.equal((await create(owner, body)).status, 400, JSON.stringify(body).slice(0, 60));
    }
    for (const expectedCloseDate of ["1999-12-31", "0001-01-01"]) {
      const early = await create(owner, base({ expectedCloseDate }));
      assert.equal(early.status, 400, expectedCloseDate);
      assert.equal(early.body.error.details.expectedCloseDate, "Choose 1 January 2000 or later.");
    }
    assert.equal(await count("select count(*) from deals"), before, "nothing is saved");
    const first = await create(owner, base({ expectedCloseDate: "2000-01-01" }));
    assert.equal(first.status, 201, "the earliest date allowed");
    assert.equal(first.body.data.expectedCloseDate, "2000-01-01");
    const titled = await create(owner, base({ title: "🙂".repeat(200) }));
    assert.equal(titled.status, 201, "200 code points");
  });

  await t.test("AC-SAL-014 AC-SAL-016 attachments must be visible and active; Reps own what they create", async () => {
    const theirs = await contact(otherRepId);
    const theirCompany = await company(otherRepId);
    const mine = await contact(repId);
    const hidden = await create(rep, base({ contacts: [{ contactId: theirs.id, isPrimary: true }] }));
    assert.equal(hidden.status, 404, "a contact the Rep cannot see");
    assert.equal((await create(rep, base({ companyId: theirCompany.id }))).status, 404, "a company the Rep cannot see");
    assert.equal((await create(rep, base({ contacts: [{ contactId: randomUUID(), isPrimary: false }] }))).status, 404, "a missing contact looks the same");
    const forOther = await create(rep, base({ ownerMembershipId: otherRepId }));
    assert.equal(forOther.status, 403, "AC-SAL-016");
    assert.equal((await create(rep, base({ ownerMembershipId: null }))).status, 403, "Reps cannot leave a deal unassigned");
    assert.equal((await create(manager, base({ ownerMembershipId: otherRepId }))).status, 403, "Managers choose owners in scope");
    assert.equal((await create(manager, base({ ownerMembershipId: repId }))).status, 201);
    const ok = await create(rep, base({ contacts: [{ contactId: mine.id, isPrimary: true, relationshipLabel: "Champion" }] }));
    assert.equal(ok.status, 201);
    assert.equal(ok.body.data.ownerMembershipId, repId, "the owner defaults to the creator");
    assert.deepEqual(ok.body.data.contacts.map((c) => [c.contactId, c.isPrimary, c.relationshipLabel, c.restricted]), [[mine.id, true, "Champion", false]]);
    // Archived records cannot be attached.
    const gone = await contact(ownerId);
    await admin.query("update contacts set archived_at = now() where id = $1", [gone.id]);
    const archivedContact = await create(owner, base({ contacts: [{ contactId: gone.id, isPrimary: false }] }));
    assert.equal(archivedContact.status, 409);
    assert.equal(archivedContact.body.error.code, "CONTACT_ARCHIVED");
    const closedCompany = await company(ownerId);
    await admin.query("update companies set archived_at = now() where id = $1", [closedCompany.id]);
    assert.equal((await create(owner, base({ companyId: closedCompany.id }))).body.error.code, "COMPANY_ARCHIVED");
  });

  await t.test("AC-SAL-017 owners: nobody assigns an unassigned deal to themselves; Reps cannot reassign", async () => {
    const unassigned = await deal(owner, { ownerMembershipId: null });
    const self = await update(adminUser, unassigned.id, { expectedVersion: 1, ownerMembershipId: adminId });
    assert.equal(self.status, 403);
    assert.equal((await update(owner, unassigned.id, { expectedVersion: 1, ownerMembershipId: repId })).status, 200, "another member is fine");
    const repDeal = await deal(rep);
    const reassign = await update(rep, repDeal.id, { expectedVersion: 1, ownerMembershipId: managerId });
    assert.equal(reassign.status, 403, "deals.reassign is not a Rep right");
    const moved = await update(manager, repDeal.id, { expectedVersion: 1, ownerMembershipId: managerId });
    assert.equal(moved.status, 200);
    assert.deepEqual((await audit(repDeal.id)).map((e) => e.action), ["deal.created", "deal.reassigned"]);
  });

  await t.test("AC-SAL-018 a closed deal's amount cannot change; its title can", async () => {
    const d = await deal();
    await closeWon(d.id);
    const amount = await update(owner, d.id, { expectedVersion: 1, amount: "999" });
    assert.equal(amount.status, 409);
    assert.equal(amount.body.error.code, "DEAL_CLOSED");
    const title = await update(owner, d.id, { expectedVersion: 1, title: "Renamed after close" });
    assert.equal(title.status, 200);
    assert.equal(title.body.data.title, "Renamed after close");
    assert.equal((await entries(d.id)).length, 1, "a title edit writes no history (AC-SAL-049)");
  });

  await t.test("AC-SAL-048 CREATED and AMOUNT_CHANGED entries keep the probability they had", async () => {
    const d = await deal(owner, { amount: "100" });
    const changed = await update(owner, d.id, { expectedVersion: 1, amount: "150" });
    assert.equal(changed.status, 200);
    const same = await update(owner, d.id, { expectedVersion: 2, amount: "150.00" });
    assert.equal(same.body.data.version, 2, "the same amount written differently is not a change");
    const version = await pipelineVersion(pipeline.id);
    const reweight = await call("PATCH", T.stage, { path: at(T.stage, { pipelineId: pipeline.id, stageId: pipeline.stage("New").id }), as: owner, body: { expectedVersion: version, probability: 30 } });
    assert.equal(reweight.status, 200);
    const rows = await entries(d.id);
    assert.deepEqual(rows.map((r) => [r.sequence, r.kind, r.to_probability, r.amount, r.previous_amount]), [
      [1, "CREATED", 25, "100.00", null],
      [2, "AMOUNT_CHANGED", 25, "150.00", "100.00"],
    ]);
    const api = await history(rep, d.id);
    assert.equal(api.status, 404, "history follows deal visibility");
    const read = await history(owner, d.id);
    assert.deepEqual(read.body.data.map((e) => [e.sequence, e.kind, e.toStage.name, e.toProbability, e.amount, e.previousAmount, e.changedBy.name]), [
      [1, "CREATED", "New", 25, "100.00", null, "Olga Owner"],
      [2, "AMOUNT_CHANGED", "New", 25, "150.00", "100.00", "Olga Owner"],
    ]);
    const page = await history(owner, d.id, "?limit=1");
    assert.equal(page.body.data.length, 1);
    const next = await history(owner, d.id, `?limit=1&cursor=${page.body.nextCursor}`);
    assert.deepEqual(next.body.data.map((e) => e.sequence), [2]);
    assert.equal(next.body.nextCursor, null);
    await call("PATCH", T.stage, { path: at(T.stage, { pipelineId: pipeline.id, stageId: pipeline.stage("New").id }), as: owner, body: { expectedVersion: version + 1, probability: 25 } });
  });

  await t.test("AC-SAL-049 a change whose history insert fails leaves the deal, its audit and the history unchanged", async () => {
    // A test-only trigger makes the history insert fail for one amount.
    await admin.query(`create function fail_history() returns trigger language plpgsql as $$
      begin if new.amount = 777 then raise exception 'history refused'; end if; return new; end $$`);
    await admin.query("create trigger fail_history before insert on deal_history for each row execute function fail_history()");
    try {
      const deals = await count("select count(*) from deals");
      const audits = await count("select count(*) from audit_logs where action = 'deal.created'");
      const failed = await create(owner, base({ amount: "777" }));
      assert.ok(failed.status >= 500, `got ${failed.status}`);
      assert.equal(await count("select count(*) from deals"), deals);
      assert.equal(await count("select count(*) from audit_logs where action = 'deal.created'"), audits);
      const d = await deal(owner, { amount: "5" });
      const change = await update(owner, d.id, { expectedVersion: 1, amount: "777", title: "Also changed" });
      assert.ok(change.status >= 500);
      const stored = (await admin.query("select amount, title, version from deals where id = $1", [d.id])).rows[0];
      assert.deepEqual([stored.amount, stored.title, stored.version], ["5.00", d.title, 1]);
      assert.equal((await entries(d.id)).length, 1);
      assert.deepEqual((await audit(d.id)).map((e) => e.action), ["deal.created"]);
    } finally {
      await admin.query("drop trigger fail_history on deal_history");
      await admin.query("drop function fail_history()");
    }
  });

  await t.test("AC-SAL-047 history is append-only for every role", async () => {
    const d = await deal();
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      assert.ok(Number((await appRole.query("select count(*) from deal_history where deal_id = $1", [d.id])).rows[0].count) === 1);
      for (const statement of ["update deal_history set amount = 1 where deal_id = $1", "delete from deal_history where deal_id = $1"]) {
        await appRole.query("savepoint s");
        await assert.rejects(appRole.query(statement, [d.id]), (e) => e.code === "42501", statement);
        await appRole.query("rollback to savepoint s");
      }
      await assert.rejects(appRole.query("truncate deal_history"), (e) => e.code === "42501");
    } finally {
      await appRole.query("rollback");
    }
    await assert.rejects(admin.query("update deal_history set amount = 1 where deal_id = $1", [d.id]), (e) => e.code === "42501" && /never changed/.test(e.message));
    await assert.rejects(admin.query("delete from deal_history where deal_id = $1", [d.id]), (e) => e.code === "42501");
    assert.equal((await entries(d.id))[0].amount, "100.00");
  });

  await t.test("AC-SAL-046 pipelines and stages referenced by deals and history cannot be deleted; deals cannot either", async () => {
    const d = await deal();
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      for (const statement of ["delete from pipeline_stages where pipeline_id = $1", "delete from pipelines where id = $1"]) {
        await appRole.query("savepoint s");
        await assert.rejects(appRole.query(statement, [pipeline.id]), (e) => e.code === "42501", statement);
        await appRole.query("rollback to savepoint s");
      }
      await assert.rejects(appRole.query("delete from deals where id = $1", [d.id]), (e) => e.code === "42501");
    } finally {
      await appRole.query("rollback");
    }
    await assert.rejects(admin.query("delete from pipeline_stages where id = $1", [pipeline.stage("New").id]), (e) => e.code === "23503");
    await assert.rejects(admin.query("update pipeline_stages set category = 'WON', probability = 100 where id = $1", [pipeline.stage("New").id]), (e) => e.code === "23514");
  });

  await t.test("AC-SAL-006 AC-SAL-007 open deals block archiving their stage and pipeline; closed and archived deals do not", async () => {
    const p = await newPipeline();
    const d = await create(owner, base({ pipelineId: p.id, stageId: p.stage("Proposal").id }));
    const blocked = await archiveStage(owner, p, p.stage("Proposal").id, 1);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "STAGE_HAS_DEALS");
    assert.equal(blocked.body.error.details.openDealCount, "1");
    assert.match(blocked.body.error.message, /1 open deal is in this stage/);
    const pipelineBlocked = await call("DELETE", T.pipeline, { path: `${at(T.pipeline, { pipelineId: p.id })}?expectedVersion=1`, as: owner });
    assert.equal(pipelineBlocked.body.error.code, "PIPELINE_HAS_OPEN_DEALS");
    assert.equal(await pipelineVersion(p.id), 1, "nothing changed");
    // An archived deal does not block the stage; a closed deal does not block the pipeline and stays readable.
    assert.equal((await archive(owner, d.body.data.id, 1)).status, 204);
    assert.equal((await archiveStage(owner, p, p.stage("Proposal").id, 1)).status, 204);
    const closed = await create(owner, base({ pipelineId: p.id, stageId: p.stage("New").id }));
    await closeWon(closed.body.data.id, p);
    assert.equal((await call("DELETE", T.pipeline, { path: `${at(T.pipeline, { pipelineId: p.id })}?expectedVersion=2`, as: owner })).status, 204);
    const read = await get(owner, closed.body.data.id);
    assert.equal(read.status, 200);
    assert.deepEqual([read.body.data.pipeline.archived, read.body.data.stage.category], [true, "WON"]);
    const kept = await get(owner, d.body.data.id);
    assert.deepEqual([kept.body.data.stage.name, kept.body.data.stage.archived], ["Proposal", true], "deals keep their archived stage");
  });

  await t.test("Visibility: scope decides reads and lists; cross-workspace IDs look missing (AC-SAL-035 read part)", async () => {
    const repDeal = await deal(rep, { title: "Rep visible" });
    const otherDeal = await deal(otherRep, { title: "Other rep" });
    const ownerDeal = await deal(owner, { title: "Owner only" });
    const unassigned = await deal(owner, { ownerMembershipId: null, title: "Nobody's" });
    const sees = async (as, d) => (await get(as, d.id)).status;
    assert.deepEqual([await sees(rep, repDeal), await sees(rep, otherDeal), await sees(rep, ownerDeal), await sees(rep, unassigned)], [200, 404, 404, 404]);
    assert.deepEqual([await sees(manager, repDeal), await sees(manager, otherDeal), await sees(manager, unassigned)], [200, 404, 404]);
    assert.deepEqual([await sees(adminUser, otherDeal), await sees(adminUser, unassigned)], [200, 200]);
    const repList = await list(rep, "?limit=100");
    assert.ok(repList.body.data.every((d) => d.ownerMembershipId === repId));
    assert.equal(repList.body.total, await count("select count(*) from deals where owner_membership_id = $1 and archived_at is null", [repId]), "totals count only visible deals");
    assert.equal((await list(rep, "?owner=unassigned")).body.total, 0);
    assert.equal((await list(owner, "?owner=unassigned&q=Nobody")).body.total, 1);
    // A refused edit changes nothing.
    assert.equal((await update(rep, otherDeal.id, { expectedVersion: 1, title: "Stolen" })).status, 404);
    assert.equal((await archive(manager, otherDeal.id, 1)).status, 404);
    assert.equal((await archive(rep, repDeal.id, 1)).status, 403, "Reps cannot archive");
    // Another workspace.
    const outsider = await user("Una Outsider");
    const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
    const p = await newPipeline(elsewhere.id, outsider);
    const theirs = (await call("POST", T.deals, { path: at(T.deals, {}, elsewhere.id), as: outsider, body: { title: "Theirs", amount: "1", pipelineId: p.id, stageId: p.stage("New").id } })).body.data;
    const someone = await contact(ownerId);
    const results = [
      (await get(owner, theirs.id)).status,
      (await update(owner, theirs.id, { expectedVersion: 1, title: "Taken" })).status,
      (await archive(owner, theirs.id, 1)).status,
      (await restore(owner, theirs.id, 1)).status,
      (await history(owner, theirs.id)).status,
      (await putContact(owner, theirs.id, someone.id, { expectedVersion: 1, isPrimary: false })).status,
      (await removeContact(owner, theirs.id, someone.id, 1)).status,
      (await get(owner, theirs.id, elsewhere.id)).status,
    ];
    assert.deepEqual(results, Array(8).fill(404));
    assert.equal((await admin.query("select title, version from deals where id = $1", [theirs.id])).rows[0].version, 1);
    assert.equal((await create(owner, base({ pipelineId: p.id, stageId: p.stage("New").id }))).status, 404, "another workspace's pipeline");
  });

  await t.test("AC-SAL-019 archived deals leave the default list; archived=true lists them; restore brings them back", async () => {
    const d = await deal(owner, { title: "Archive me" });
    assert.equal((await archive(owner, d.id, 1)).status, 204);
    assert.equal((await archive(owner, d.id, 2)).body.error.code, "ALREADY_ARCHIVED");
    assert.ok(!(await list(owner, "?q=Archive%20me")).body.data.some((x) => x.id === d.id));
    assert.ok((await list(owner, "?q=Archive%20me&archived=true")).body.data.some((x) => x.id === d.id));
    assert.ok((await list(owner, "?q=Archive%20me&archived=all")).body.data.some((x) => x.id === d.id));
    const restored = await restore(owner, d.id, 2);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.data.archivedAt, null);
    assert.equal((await restore(owner, d.id, 3)).body.error.code, "NOT_ARCHIVED");
    assert.deepEqual((await audit(d.id)).map((e) => e.action), ["deal.created", "deal.archived", "deal.restored"]);
  });

  await t.test("Deal contacts: add, switch primary, label, remove, limit, restricted names", async () => {
    const d = await deal(rep);
    const [a, b] = [await contact(repId), await contact(repId)];
    let res = await putContact(rep, d.id, a.id, { expectedVersion: 1, isPrimary: true });
    assert.equal(res.status, 200);
    res = await putContact(rep, d.id, b.id, { expectedVersion: 2, isPrimary: true, relationshipLabel: "Buyer" });
    assert.deepEqual(res.body.data.contacts.map((c) => [c.contactId, c.isPrimary, c.relationshipLabel]), [[b.id, true, "Buyer"], [a.id, false, null]], "one primary at a time");
    const same = await putContact(rep, d.id, b.id, { expectedVersion: 3, isPrimary: true });
    assert.equal(same.body.data.version, 3, "an unchanged link is not a change");
    assert.equal((await putContact(rep, d.id, a.id, { expectedVersion: 2, isPrimary: false })).body.error.code, "VERSION_CONFLICT");
    assert.equal((await putContact(rep, d.id, b.id, { expectedVersion: 3, isPrimary: true, relationshipLabel: "x".repeat(101) })).status, 400);
    const relabelled = await putContact(rep, d.id, a.id, { expectedVersion: 3, isPrimary: false, relationshipLabel: "Influencer" });
    assert.deepEqual([relabelled.body.data.version, relabelled.body.data.contacts.find((c) => c.contactId === a.id).relationshipLabel], [4, "Influencer"]);
    assert.equal((await removeContact(rep, d.id, a.id, 4)).status, 204);
    assert.equal((await removeContact(rep, d.id, a.id, 5)).status, 404, "not on the deal");
    // A contact the viewer cannot see is shown restricted, without its name.
    const hidden = await contact(otherRepId);
    assert.equal((await putContact(owner, d.id, hidden.id, { expectedVersion: 5, isPrimary: false })).status, 200);
    const seen = (await get(rep, d.id)).body.data.contacts.find((c) => c.contactId === hidden.id);
    assert.deepEqual([seen.restricted, seen.name], [true, null]);
    assert.equal((await removeContact(rep, d.id, hidden.id, 6)).status, 404, "a Rep cannot remove what they cannot see");
    assert.deepEqual((await audit(d.id)).map((e) => e.action), ["deal.created", "deal.contact-added", "deal.contact-added", "deal.updated", "deal.contact-removed", "deal.contact-added"]);
    // At most 50 contacts.
    const full = await deal(owner);
    const people = [];
    for (let i = 0; i < 50; i++) people.push({ contactId: (await contact(ownerId)).id, isPrimary: false });
    await admin.query("insert into deal_contacts (workspace_id, deal_id, contact_id) select $1, $2, unnest($3::uuid[])", [ws.id, full.id, people.map((p) => p.contactId)]);
    const fiftyFirst = await putContact(owner, full.id, (await contact(ownerId)).id, { expectedVersion: 1, isPrimary: false });
    assert.equal(fiftyFirst.status, 400);
    assert.equal((await get(owner, full.id)).body.data.contacts.length, 50);
  });

  await t.test("listDeals: filters, sorts and paging", async () => {
    const p = await newPipeline();
    const acme = await company(ownerId);
    const person = await contact(ownerId);
    const made = [];
    for (const [title, amount] of [["Gamma", "300"], ["alpha", "100"], ["Beta", "200"]]) {
      made.push((await create(owner, base({ title, amount, pipelineId: p.id, stageId: p.stage("New").id, companyId: acme.id, contacts: [{ contactId: person.id, isPrimary: true }] }))).body.data);
    }
    const q = `?pipelineId=${p.id}`;
    assert.deepEqual((await list(owner, `${q}&sort=title&direction=asc`)).body.data.map((d) => d.title), ["alpha", "Beta", "Gamma"]);
    assert.deepEqual((await list(owner, `${q}&sort=amount&direction=desc`)).body.data.map((d) => d.amount), ["300.00", "200.00", "100.00"]);
    const first = await list(owner, `${q}&sort=amount&direction=asc&limit=2`);
    assert.deepEqual([first.body.data.length, first.body.total], [2, 3]);
    const second = await list(owner, `${q}&sort=amount&direction=asc&limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    assert.deepEqual(second.body.data.map((d) => d.amount), ["300.00"]);
    assert.equal(second.body.nextCursor, null);
    assert.equal((await list(owner, `${q}&sort=title&limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`)).status, 400, "a cursor never continues another list");
    assert.equal((await list(owner, `${q}&page=2&limit=2`)).body.data.length, 1);
    assert.equal((await list(owner, `?companyId=${acme.id}`)).body.total, 3);
    assert.equal((await list(owner, `?contactId=${person.id}`)).body.total, 3);
    assert.equal((await list(owner, `${q}&stageId=${p.stage("Proposal").id}`)).body.total, 0);
    await closeWon(made[0].id, p);
    assert.equal((await list(owner, `${q}&state=open`)).body.total, 2);
    assert.equal((await list(owner, `${q}&state=won`)).body.total, 1);
    assert.equal((await list(owner, `${q}&state=lost`)).body.total, 0);
    assert.equal((await list(owner, "?q=%25")).body.total, 0, "% matches literally");
    for (const bad of ["?page=1&cursor=x", "?state=closed", "?sort=probability", "?pipelineId=nope", "?limit=101", "?cursor=garbage", "?other=1"]) {
      assert.equal((await list(owner, bad)).status, 400, bad);
    }
    const shown = (await list(owner, `${q}&limit=1`)).body.data[0];
    assert.deepEqual([shown.company.name, shown.company.restricted, shown.contacts.length], [acme.name, false, 1]);
  });

  await t.test("Optimistic concurrency and no-op edits", async () => {
    const d = await deal();
    const results = await Promise.all([
      update(owner, d.id, { expectedVersion: 1, title: "One" }),
      update(adminUser, d.id, { expectedVersion: 1, title: "Two" }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await update(owner, d.id, { expectedVersion: 2 })).status, 400, "no change requested");
    const unchanged = await update(owner, d.id, { expectedVersion: 2, title: results.find((r) => r.status === 200).body.data.title });
    assert.equal(unchanged.body.data.version, 2);
    assert.equal((await audit(d.id)).length, 2, "deal.created and one deal.updated");
  });

  await t.test("AC-SAL-042 unsafe deal operations need CSRF proof and the configured Origin", async () => {
    const d = await deal();
    const person = await contact(ownerId);
    const before = (await admin.query("select title, version, archived_at from deals where id = $1", [d.id])).rows[0];
    const deals = await count("select count(*) from deals");
    for (const options of [{ headers: { "X-CSRF-Token": "" } }, { headers: { "X-CSRF-Token": "forged" } }, { headers: { Origin: "https://evil.example" } }]) {
      const results = [
        await create(owner, base(), options),
        await update(owner, d.id, { expectedVersion: 1, title: "Forged" }, options),
        await archive(owner, d.id, 1, options),
        await restore(owner, d.id, 1, options),
        await putContact(owner, d.id, person.id, { expectedVersion: 1, isPrimary: true }, options),
        await removeContact(owner, d.id, person.id, 1, options),
      ];
      assert.deepEqual(results.map((r) => r.status), Array(6).fill(403), JSON.stringify(options));
    }
    assert.equal(await count("select count(*) from deals"), deals);
    assert.deepEqual((await admin.query("select title, version, archived_at from deals where id = $1", [d.id])).rows[0], before);
  });

  await t.test("RLS: the app role sees no deal, contact link or history without tenant context", async () => {
    for (const table of ["deals", "deal_contacts", "deal_history"]) {
      assert.equal(Number((await appRole.query(`select count(*) from ${table}`)).rows[0].count), 0, table);
    }
  });
});
