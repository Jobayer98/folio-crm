import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { ErasurePurgers, Participants } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  tags: `${W}/tags`,
  tag: `${W}/tags/{tagId}`,
  archive: `${W}/tags/{tagId}/archive`,
  leads: `${W}/leads`,
  lead: `${W}/leads/{leadId}`,
  contacts: `${W}/contacts`,
  contact: `${W}/contacts/{contactId}`,
  companies: `${W}/companies`,
  pipelines: `${W}/pipelines`,
  deals: `${W}/deals`,
  deal: `${W}/deals/{dealId}`,
};

// TC-CFG-004 (tags part) AC-CFG-010: tags are defined by tags.manage, added and removed with the record's update
// permission within 20 per record; archived tags stay on records but cannot be newly added; lists filter by tag.
test("TC-CFG-004 tags on records", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_customization_tags_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Olga Owner");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const other = await user("Otto Other");
  const ws = await workspace("Tag Co", [
    { user: owner, role: "OWNER" },
    { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: other, role: "OWNER" }]);
  const at = (template, ids = {}, workspaceId = ws.id) =>
    template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent({ workspaceId, ...ids }[key]));
  const list = (as, query = "") => call("GET", T.tags, { path: `${at(T.tags)}${query}`, as });
  const create = (body, as = manager, workspaceId = ws.id) => call("POST", T.tags, { path: at(T.tags, {}, workspaceId), as, body });
  const update = (tag, body, as = manager) => call("PATCH", T.tag, { path: at(T.tag, { tagId: tag.id }), as, body: { expectedVersion: tag.version, ...body } });
  const archive = (tag, as = manager) => call("POST", T.archive, { path: at(T.archive, { tagId: tag.id }), as, body: { expectedVersion: tag.version } });
  const newLead = (body, as = owner) => call("POST", T.leads, { path: at(T.leads), as, body: { lastName: "Lead", email: `${randomUUID()}@example.com`, ...body }, headers: { "Idempotency-Key": randomUUID() } });
  const editLead = (lead, body, as = owner) => call("PATCH", T.lead, { path: at(T.lead, { leadId: lead.id }), as, body: { expectedVersion: lead.version, ...body } });
  const audits = async (entityId, action) =>
    (await admin.query("select changes from audit_logs where entity_id = $1 and action = $2 order by occurred_at, id", [entityId, action])).rows.map((r) => r.changes);
  const invalidOn = (res, field) => {
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.ok(field in res.body.error.details, `${field} in ${JSON.stringify(res.body.error.details)}`);
  };

  let newsletter;
  let sample;
  await t.test("a Manager creates tags; a Rep cannot; names are unique among active tags", async () => {
    assert.deepEqual((await list(rep)).body.data, []);
    const made = await create({ name: "  Newsletter ", color: "BLUE" });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    newsletter = made.body.data;
    assert.deepEqual({ ...newsletter, id: undefined }, { id: undefined, name: "Newsletter", color: "BLUE", archived: false, records: 0, version: 1 });
    sample = (await create({ name: "Sample requested", color: "AMBER" }, owner)).body.data;
    assert.equal((await create({ name: "Rep tag", color: "RED" }, rep)).status, 403);
    const taken = await create({ name: "NEWSLETTER", color: "GREEN" });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, "TAG_EXISTS");
    for (const body of [{ name: "", color: "BLUE" }, { name: "x".repeat(41), color: "BLUE" }, { name: "Bad\u0007", color: "BLUE" }, { name: "Okay", color: "ORANGE" }, { name: "Okay" }, { name: "Okay", color: "BLUE", extra: 1 }]) {
      assert.equal((await create(body)).status, 400, JSON.stringify(body));
    }
    assert.deepEqual((await list(rep)).body.data.map((tag) => [tag.name, tag.records]), [["Newsletter", null], ["Sample requested", null]], "Reps see no counts");
    const created = await audits(newsletter.id, "tag.created");
    assert.deepEqual(created, [{ name: "Newsletter", color: "BLUE" }]);
  });

  await t.test("rename and recolour with version checks; unchanged values write nothing", async () => {
    const renamed = await update(newsletter, { name: "Monthly newsletter", color: "TEAL" });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.deepEqual([renamed.body.data.name, renamed.body.data.color, renamed.body.data.version], ["Monthly newsletter", "TEAL", 2]);
    assert.equal((await update(newsletter, { name: "Stale" })).status, 409, "stale version");
    newsletter = renamed.body.data;
    const same = await update(newsletter, { name: "Monthly newsletter" });
    assert.equal(same.body.data.version, 2);
    assert.equal((await update(newsletter, { name: "sample REQUESTED" })).body.error.code, "TAG_EXISTS");
    assert.equal((await update(newsletter, {})).status, 400);
    assert.equal((await update(newsletter, { name: "x" }, rep)).status, 403);
    assert.equal((await call("PATCH", T.tag, { path: at(T.tag, { tagId: randomUUID() }), as: manager, body: { expectedVersion: 1, name: "Ghost" } })).status, 404);
    assert.deepEqual((await audits(newsletter.id, "tag.updated")).at(-1), { name: { old: "Newsletter", new: "Monthly newsletter" }, color: { old: "BLUE", new: "TEAL" } });
  });

  let lead;
  await t.test("records carry tags through their own commands, audited by the owner", async () => {
    const made = await newLead({ tagIds: [newsletter.id.toUpperCase(), sample.id] });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    lead = made.body.data;
    assert.deepEqual(lead.tagIds, [newsletter.id, sample.id], "stored lower-case in the given order");
    assert.deepEqual((await audits(lead.id, "lead.created"))[0].tagIds, [newsletter.id, sample.id]);
    const removed = await editLead(lead, { tagIds: [sample.id] });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body.data.tagIds, [sample.id]);
    assert.deepEqual((await audits(lead.id, "lead.updated")).at(-1), { tagIds: { old: [newsletter.id, sample.id], new: [sample.id] } });
    lead = removed.body.data;
    const reordered = await editLead(lead, { tagIds: [sample.id] });
    assert.equal(reordered.body.data.version, lead.version, "the same set changes nothing");
    // A Rep tags their own lead: the record's update permission is enough.
    const repLead = (await newLead({}, rep)).body.data;
    const tagged = await editLead(repLead, { tagIds: [newsletter.id] }, rep);
    assert.equal(tagged.status, 200, JSON.stringify(tagged.body));
    const counts = (await list(manager)).body.data.map((tag) => [tag.name, tag.records]);
    assert.deepEqual(counts, [["Monthly newsletter", 1], ["Sample requested", 1]]);
  });

  await t.test("refusals: unknown, foreign, repeated and too many tags; nothing stored", async () => {
    invalidOn(await newLead({ tagIds: [randomUUID()] }), "tagIds");
    const foreign = (await create({ name: "Foreign", color: "PINK" }, other, elsewhere.id)).body.data;
    invalidOn(await newLead({ tagIds: [foreign.id] }), "tagIds");
    invalidOn(await newLead({ tagIds: [sample.id, sample.id.toUpperCase()] }), "tagIds");
    invalidOn(await newLead({ tagIds: ["not-a-uuid"] }), "tagIds");
    const many = [];
    for (let i = 0; i < 21; i += 1) many.push((await create({ name: `Bulk ${i}`, color: "GRAY" })).body.data.id);
    invalidOn(await newLead({ tagIds: many }), "tagIds");
    const twenty = await newLead({ tagIds: many.slice(0, 20) });
    assert.equal(twenty.status, 201, "twenty is the limit");
    assert.equal((await admin.query("select count(*)::int n from leads where $1 = any(tag_ids)", [foreign.id])).rows[0].n, 0);
    // The database refuses more than twenty too.
    await assert.rejects(admin.query("update leads set tag_ids = $1 where id = $2", [many, twenty.body.data.id]), /leads_tag_ids/);
  });

  await t.test("an archived tag stays on records and is offered no more", async () => {
    const archived = await archive(sample);
    assert.equal(archived.status, 200);
    assert.equal(archived.body.data.archived, true);
    sample = archived.body.data;
    assert.equal((await archive(sample)).body.data.version, sample.version, "archiving again changes nothing");
    assert.ok(!(await list(rep)).body.data.some((tag) => tag.id === sample.id), "hidden by default");
    assert.ok((await list(rep, "?includeArchived=true")).body.data.at(-1).archived, "archived ones last");
    // The record keeps it, and keeps it when edited; adding it anew is refused.
    const kept = await editLead(lead, { tagIds: [sample.id, newsletter.id] });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    lead = kept.body.data;
    invalidOn(await newLead({ tagIds: [sample.id] }), "tagIds");
    // Its name is free again.
    assert.equal((await create({ name: "Sample requested", color: "AMBER" })).status, 201);
    assert.equal((await archive(newsletter, rep)).status, 403);
  });

  await t.test("lists filter by tag", async () => {
    const query = (entity, filter) => call("POST", `${W}/${entity}/query`, { path: `/api/v1/workspaces/${ws.id}/${entity}/query`, as: owner, body: { filter } });
    const tagsField = (await call("GET", `${W}/metadata/{entity}/fields`, { path: `/api/v1/workspaces/${ws.id}/metadata/leads/fields`, as: rep })).body.data.find((f) => f.key === "tags");
    assert.deepEqual(tagsField.operators, ["in", "isNull"]);
    assert.ok(tagsField.options.some((o) => o.value === sample.id && o.label === "Sample requested (archived)"));
    const any = await query("leads", { op: "and", children: [{ field: "tags", operator: "in", value: [sample.id] }] });
    assert.equal(any.status, 200, JSON.stringify(any.body));
    assert.deepEqual(any.body.data.map((row) => row.id), [lead.id]);
    const plain = (await newLead({})).body.data;
    const none = await query("leads", { op: "and", children: [{ field: "tags", operator: "isNull", value: true }] });
    assert.deepEqual(none.body.data.map((row) => [row.id, row.tagIds]), [[plain.id, []]]);
    const unknown = await query("leads", { op: "and", children: [{ field: "tags", operator: "in", value: [randomUUID()] }] });
    assert.equal(unknown.status, 400, "a tag that is not a choice is refused");

    const contact = await call("POST", T.contacts, { path: at(T.contacts), as: owner, body: { lastName: "Tagged", email: "tagged@example.com", tagIds: [newsletter.id] } });
    assert.equal(contact.status, 201, JSON.stringify(contact.body));
    const company = await call("POST", T.companies, { path: at(T.companies), as: owner, body: { name: "Tagged Co", tagIds: [newsletter.id] } });
    assert.equal(company.status, 201, JSON.stringify(company.body));
    const pipeline = await call("POST", T.pipelines, { path: at(T.pipelines), as: owner, body: { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] } });
    const deal = await call("POST", T.deals, { path: at(T.deals), as: owner, body: { title: "Tagged deal", amount: "10", pipelineId: pipeline.body.data.id, stageId: pipeline.body.data.stages[0].id, tagIds: [newsletter.id] } });
    assert.equal(deal.status, 201, JSON.stringify(deal.body));
    for (const [entity, id] of [["contacts", contact.body.data.id], ["companies", company.body.data.id], ["deals", deal.body.data.id]]) {
      const res = await query(entity, { op: "and", children: [{ field: "tags", operator: "in", value: [newsletter.id] }] });
      assert.deepEqual(res.body.data.map((row) => row.id), [id], entity);
    }
    const untag = await call("PATCH", T.deal, { path: at(T.deal, { dealId: deal.body.data.id }), as: owner, body: { expectedVersion: deal.body.data.version, tagIds: [] } });
    assert.deepEqual(untag.body.data.tagIds, []);
    const counted = (await list(owner, "?includeArchived=true")).body.data.find((tag) => tag.id === newsletter.id);
    assert.equal(counted.records, 4, "two leads, a contact and a company");
  });

  await t.test("the workspace limit holds, archived tags included", async () => {
    const { rows: [{ n }] } = await admin.query("select count(*)::int n from tags where workspace_id = $1", [ws.id]);
    const { rows: [membership] } = await admin.query("select id from workspace_memberships where workspace_id = $1 limit 1", [ws.id]);
    await admin.query(
      "insert into tags (workspace_id, name, color, archived_at, created_by_membership_id) select $1, 'Filler ' || g, 'GRAY', now(), $2 from generate_series(1, $3) g",
      [ws.id, membership.id, 499 - n],
    );
    assert.equal((await create({ name: "Last one", color: "GRAY" })).status, 201);
    const over = await create({ name: "One too many", color: "GRAY" });
    assert.equal(over.status, 409);
    assert.equal(over.body.error.code, "TAG_LIMIT");
  });

  await t.test("RLS isolates tags, the app role may not delete them, and erasure removes them", async () => {
    assert.equal(Number((await appRole.query("select count(*) from tags")).rows[0].count), 0, "nothing without tenant context");
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      assert.ok(Number((await appRole.query("select count(*) from tags")).rows[0].count) > 0);
      assert.equal(Number((await appRole.query("select count(*) from tags where workspace_id = $1", [elsewhere.id])).rows[0].count), 0, "not another workspace's");
      await assert.rejects(appRole.query("delete from tags"), (error) => error.code === "42501");
    } finally {
      await appRole.query("rollback");
    }
    const purger = app.get(Participants).find(ErasurePurgers, "customization.workspace");
    const db = drizzle(admin);
    let removed;
    do {
      removed = await db.transaction((tx) => purger.purge(tx, ws.id, 100));
    } while (removed > 0);
    assert.equal((await admin.query("select count(*)::int n from tags where workspace_id = $1", [ws.id])).rows[0].n, 0);
    assert.equal((await admin.query("select count(*)::int n from tags where workspace_id = $1", [elsewhere.id])).rows[0].n, 1, "not another workspace's");
  });
});
