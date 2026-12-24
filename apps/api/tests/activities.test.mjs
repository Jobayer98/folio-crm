import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  activities: `${W}/activities`,
  activity: `${W}/activities/{activityId}`,
  timeline: `${W}/timeline`,
  pipelines: `${W}/pipelines`,
  deals: `${W}/deals`,
  companies: `${W}/companies`,
  contacts: `${W}/contacts`,
  leads: `${W}/leads`,
};
const template = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString();

// Integration against PostgreSQL and Redis; every response is validated against the bundled contract (TC-ENG-007 for
// the activity operations). Covers TC-ENG-001: AC-ENG-001 to AC-ENG-007 and AC-ENG-037, and the activity operations of
// AC-ENG-038.
test("Activities against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_activities_test");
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
  const ws = await workspace("Engage Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" }, { user: otherRep, role: "REP" },
  ]);
  const [ownerId, , managerId, repId, otherRepId] = ws.memberships;
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }
  const stranger = await user("Sid Stranger");
  const elsewhere = await workspace("Elsewhere Ltd", [{ user: stranger, role: "OWNER" }]);

  const at = (tpl, ids = {}, workspaceId = ws.id) => path(tpl, { workspaceId, ...ids });
  let serial = 0;
  const unique = (prefix) => `${prefix} ${++serial}`;
  const made = async (pending) => {
    const res = await pending;
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const company = (ownerMembershipId, workspaceId = ws.id, as = owner) =>
    made(call("POST", T.companies, { path: at(T.companies, {}, workspaceId), as, body: { name: unique("Company"), ownerMembershipId } }));
  const contact = (ownerMembershipId, workspaceId = ws.id, as = owner) =>
    made(call("POST", T.contacts, { path: at(T.contacts, {}, workspaceId), as, body: { lastName: unique("Person"), email: `${randomUUID()}@example.test`, ownerMembershipId } }));
  const lead = (ownerMembershipId) =>
    made(call("POST", T.leads, { path: at(T.leads), as: owner, body: { lastName: unique("Lead"), email: `${randomUUID()}@example.test`, ownerMembershipId } }));
  const pipeline = await made(call("POST", T.pipelines, { path: at(T.pipelines), as: owner, body: { name: "Sales", stages: template } }));
  const deal = (ownerMembershipId) =>
    made(call("POST", T.deals, {
      path: at(T.deals),
      as: owner,
      body: { title: unique("Deal"), amount: "100", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ownerMembershipId },
    }));

  const log = (as, body, options = {}) => call("POST", T.activities, { path: at(T.activities, {}, options.workspaceId), as, body, ...options });
  const update = (as, activityId, body, options = {}) =>
    call("PATCH", T.activity, { path: at(T.activity, { activityId }, options.workspaceId), as, body, ...options });
  const archive = (as, activityId, version, options = {}) =>
    call("DELETE", T.activity, { path: `${at(T.activity, { activityId }, options.workspaceId)}?expectedVersion=${version}`, as, ...options });
  const timeline = (as, type, id, query = "", workspaceId = ws.id) =>
    call("GET", T.timeline, { path: `${at(T.timeline, {}, workspaceId)}?targetType=${type}&targetId=${id}${query}`, as });
  const activity = async (as, target, overrides = {}) =>
    made(log(as, { type: "CALL", subject: unique("Call"), target, ...overrides }));
  const row = async (id) => (await admin.query("select * from activities where id = $1", [id])).rows[0];
  const audit = async (entityId) =>
    (await admin.query("select action, changes, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at, id", [entityId])).rows;
  const expectInvalid = (res, field) => {
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error.code, "INVALID_INPUT");
    if (field) assert.ok(res.body.error.details?.[field], `${field}: ${JSON.stringify(res.body.error.details)}`);
  };

  const repContact = await contact(repId);
  const repDeal = await deal(repId);

  await t.test("AC-ENG-001 a call logged on a visible contact has exactly that target, is audited and comes first on its timeline", async () => {
    const earlier = await activity(rep, { type: "contact", id: repContact.id }, { occurredAt: minutes(-60) });
    const before = Date.now();
    const res = await log(rep, { type: "CALL", subject: "Discussed the spring order", description: "Wants a quote.\nBy Friday.", target: { type: "contact", id: repContact.id } });
    const created = await made(res);
    assert.deepEqual(
      [created.type, created.subject, created.description, created.target, created.authorMembershipId, created.authorName, created.version, created.archivedAt],
      ["CALL", "Discussed the spring order", "Wants a quote.\nBy Friday.", { type: "contact", id: repContact.id }, repId, "Rae Rep", 1, null],
    );
    // occurredAt defaults to now.
    assert.ok(Math.abs(Date.parse(created.occurredAt) - before) < 10_000, created.occurredAt);
    const stored = await row(created.id);
    assert.deepEqual(
      [stored.contact_id, stored.lead_id, stored.company_id, stored.deal_id, stored.workspace_id, stored.author_membership_id],
      [repContact.id, null, null, null, ws.id, repId],
    );
    const entries = await audit(created.id);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].action, "activity.logged");
    assert.equal(entries[0].actor_membership_id, repId);
    assert.deepEqual(entries[0].changes.description, { changed: true });
    assert.equal(entries[0].changes.subject, "Discussed the spring order");
    assert.deepEqual(entries[0].changes.target, { type: "contact", id: repContact.id });
    assert.ok(!JSON.stringify(entries[0].changes).includes("Wants a quote"), "the description text is not audited");
    const page = await timeline(rep, "contact", repContact.id);
    assert.equal(page.status, 200);
    assert.deepEqual(page.body.data.map((a) => a.id), [created.id, earlier.id], "newest first");
  });

  await t.test("REQ-ENG-001 every target type: lead, contact, company and deal", async () => {
    const targets = [
      { type: "lead", id: (await lead(repId)).id, column: "lead_id" },
      { type: "company", id: (await company(repId)).id, column: "company_id" },
      { type: "deal", id: repDeal.id, column: "deal_id" },
    ];
    for (const target of targets) {
      for (const type of ["CALL", "EMAIL", "MEETING", "NOTE"]) {
        const created = await activity(rep, { type: target.type, id: target.id }, { type });
        assert.equal(created.type, type);
        const stored = await row(created.id);
        assert.equal(stored[target.column], target.id);
        assert.equal(["lead_id", "contact_id", "company_id", "deal_id"].filter((c) => stored[c] !== null).length, 1);
      }
      const page = await timeline(rep, target.type, target.id);
      assert.deepEqual(page.body.data.map((a) => a.type).sort(), ["CALL", "EMAIL", "MEETING", "NOTE"]);
    }
  });

  await t.test("AC-ENG-002 no target, or more than one, is 400; the database refuses two or none", async () => {
    const activities = await count("select count(*) from activities");
    const valid = { type: "NOTE", subject: "Note" };
    for (const body of [
      valid,
      { ...valid, target: null },
      { ...valid, target: [{ type: "contact", id: repContact.id }, { type: "deal", id: repDeal.id }] },
      { ...valid, target: { type: "contact", id: repContact.id, dealId: repDeal.id } },
      { ...valid, target: { type: "contact" } },
      { ...valid, target: { id: repContact.id } },
      { ...valid, target: { type: "task", id: repContact.id } },
      { ...valid, target: { type: "contact", id: "not-a-uuid" } },
    ]) {
      expectInvalid(await log(rep, body), "target");
    }
    expectInvalid(await log(rep, { ...valid, target: { type: "contact", id: repContact.id }, dealId: repDeal.id }));
    assert.equal(await count("select count(*) from activities"), activities, "nothing saved");
    const insert = (targets) =>
      admin.query(
        "insert into activities (workspace_id, type, subject, occurred_at, contact_id, deal_id, author_membership_id) values ($1, 'NOTE', 'Direct', now(), $2, $3, $4)",
        [ws.id, ...targets, repId],
      );
    await assert.rejects(insert([repContact.id, repDeal.id]), (e) => e.code === "23514" && e.constraint === "activities_one_target");
    await assert.rejects(insert([null, null]), (e) => e.code === "23514" && e.constraint === "activities_one_target");
    // A target of another workspace fails the composite foreign key.
    const foreign = await contact(elsewhere.memberships[0], elsewhere.id, stranger);
    await assert.rejects(insert([foreign.id, null]), (e) => e.code === "23503");
  });

  await t.test("AC-ENG-003 a hidden, missing or other workspace's target is 404 and nothing is saved", async () => {
    const hiddenDeal = await deal(ownerId);
    const hiddenLead = await lead(otherRepId);
    const hiddenCompany = await company(ownerId);
    const unassignedContact = await contact(null);
    const foreign = await contact(elsewhere.memberships[0], elsewhere.id, stranger);
    const activities = await count("select count(*) from activities");
    for (const [as, target] of [
      [rep, { type: "deal", id: hiddenDeal.id }],
      [rep, { type: "lead", id: hiddenLead.id }],
      [rep, { type: "company", id: hiddenCompany.id }],
      [manager, { type: "contact", id: unassignedContact.id }],
      [manager, { type: "lead", id: hiddenLead.id }],
      [rep, { type: "contact", id: randomUUID() }],
      [owner, { type: "deal", id: randomUUID() }],
      [owner, { type: "contact", id: foreign.id }],
      // The ID of one kind of record does not reach another.
      [owner, { type: "deal", id: repContact.id }],
    ]) {
      const res = await log(as, { type: "CALL", subject: "Hidden", target });
      assert.equal(res.status, 404, JSON.stringify(target));
      assert.equal(res.body.error.code, "NOT_FOUND");
    }
    assert.equal(await count("select count(*) from activities"), activities, "nothing saved");
    // Seeing the record is enough: a Manager logs on a team member's deal without owning it (BR-ENG-011).
    assert.equal((await activity(manager, { type: "deal", id: repDeal.id })).authorMembershipId, managerId);
    // Archived records stay visible, so they can still be logged on.
    const archivedContact = await contact(repId);
    assert.equal((await call("DELETE", `${W}/contacts/{contactId}`, { path: `${at(`${W}/contacts/{contactId}`, { contactId: archivedContact.id })}?expectedVersion=1`, as: owner })).status, 204);
    await activity(rep, { type: "contact", id: archivedContact.id });
    // The timeline of a hidden or missing record is 404 too.
    assert.equal((await timeline(rep, "deal", hiddenDeal.id)).status, 404);
    assert.equal((await timeline(owner, "contact", foreign.id)).status, 404);
    assert.equal((await timeline(stranger, "contact", repContact.id, "", elsewhere.id)).status, 404);
  });

  await t.test("AC-ENG-004 occurredAt: 10 minutes ahead is 400, 4 and exactly 5 minutes ahead are accepted, 5 minutes and 1 second is not", async () => {
    const target = { type: "contact", id: repContact.id };
    expectInvalid(await log(rep, { type: "CALL", subject: "Future", occurredAt: minutes(10), target }), "occurredAt");
    expectInvalid(await log(rep, { type: "CALL", subject: "Future", occurredAt: new Date(Date.now() + 5 * 60_000 + 1000).toISOString(), target }), "occurredAt");
    const four = await activity(rep, target, { occurredAt: minutes(4) });
    assert.ok(Date.parse(four.occurredAt) > Date.now());
    await activity(rep, target, { occurredAt: minutes(5) });
    const past = await activity(rep, target, { occurredAt: "2019-03-01T09:30:00+02:00" });
    assert.equal(past.occurredAt, "2019-03-01T07:30:00.000Z", "stored in UTC");
    for (const occurredAt of ["2027-03-01T09:30:00", "2027-03-01", "tomorrow", "2027-02-30T10:00:00Z", "", 1767225600000, null]) {
      expectInvalid(await log(rep, { type: "CALL", subject: "Bad time", occurredAt, target }), "occurredAt");
    }
    // Nothing before 1 January 2000, judged where that day begins first.
    for (const occurredAt of ["1000-06-15T10:00:00Z", "1999-12-31T09:59:59Z"]) {
      expectInvalid(await log(rep, { type: "CALL", subject: "Long ago", occurredAt, target }), "occurredAt");
    }
    await activity(rep, target, { occurredAt: "1999-12-31T10:00:00Z" });
    await activity(rep, target, { occurredAt: "2000-01-01T00:00:00+06:00" });
    // The same rules apply to an edit.
    expectInvalid(await update(rep, four.id, { expectedVersion: 1, occurredAt: minutes(10) }), "occurredAt");
    expectInvalid(await update(rep, four.id, { expectedVersion: 1, occurredAt: "1999-01-01T00:00:00Z" }), "occurredAt");
    assert.equal((await row(four.id)).version, 1);
  });

  await t.test("AC-ENG-005 subject 1–200 and description up to 5,000 code points; other bad input is 400", async () => {
    const target = { type: "deal", id: repDeal.id };
    const base = { type: "NOTE", target };
    const activities = await count("select count(*) from activities");
    for (const [body, field] of [
      [{ ...base, subject: "" }, "subject"],
      [{ ...base, subject: "   " }, "subject"],
      [{ ...base, subject: "x".repeat(201) }, "subject"],
      [{ ...base, subject: "😀".repeat(201) }, "subject"],
      [{ ...base, subject: "Tab\there" }, "subject"],
      [{ ...base, subject: "Line\nbreak" }, "subject"],
      [{ ...base, subject: 42 }, "subject"],
      [{ type: "NOTE", target }, "subject"],
      [{ ...base, subject: "Ok", description: "x".repeat(5001) }, "description"],
      [{ ...base, subject: "Ok", description: "Bell\u0007" }, "description"],
      [{ ...base, subject: "Ok", description: 5 }, "description"],
      [{ subject: "Ok", target }, "type"],
      [{ ...base, type: "SMS", subject: "Ok" }, "type"],
      [{ ...base, type: "call", subject: "Ok" }, "type"],
      [{ ...base, subject: "Ok", author: ownerId }, undefined],
    ]) {
      expectInvalid(await log(rep, body), field);
    }
    expectInvalid(await call("POST", T.activities, { path: `${at(T.activities)}?draft=1`, as: rep, body: { ...base, subject: "Ok" } }));
    expectInvalid(await call("POST", T.activities, { path: at(T.activities), as: rep, body: "not an object" }));
    assert.equal(await count("select count(*) from activities"), activities, "nothing saved");
    assert.equal((await activity(rep, target, { subject: "x" })).subject, "x", "1 code point");
    assert.equal((await activity(rep, target, { subject: "😀".repeat(200) })).subject, "😀".repeat(200), "200 code points");
    assert.equal((await activity(rep, target, { subject: "  Trimmed  " })).subject, "Trimmed");
    // 4,998 emoji, CRLF and one letter: 5,000 code points once CRLF is stored as LF.
    const long = await activity(rep, target, { description: `${"😀".repeat(4998)}\r\nx` });
    assert.equal(Array.from(long.description).length, 5000, "5,000 code points with CRLF stored as LF");
    expectInvalid(await log(rep, { ...base, subject: "Ok", description: `${"😀".repeat(4999)}\r\nx` }), "description");
    assert.ok(long.description.includes("\nx") && !long.description.includes("\r"));
    assert.equal((await activity(rep, target, { description: "x".repeat(5000) })).description.length, 5000);
    assert.equal((await activity(rep, target, { description: "   " })).description, null, "blank means none");
    assert.equal((await activity(rep, target, { description: null })).description, null);
    // The database backs the bounds.
    await assert.rejects(
      admin.query("update activities set subject = $2 where id = $1", [long.id, "x".repeat(201)]),
      (e) => e.code === "23514" && e.constraint === "activities_subject_bounds",
    );
    await assert.rejects(
      admin.query("update activities set description = $2 where id = $1", [long.id, "x".repeat(5001)]),
      (e) => e.code === "23514" && e.constraint === "activities_description_bounds",
    );
    await assert.rejects(admin.query("update activities set type = 'SMS' where id = $1", [long.id]), (e) => e.code === "23514");
    // Edits follow the same bounds.
    expectInvalid(await update(rep, long.id, { expectedVersion: 1, subject: "x".repeat(201) }), "subject");
    expectInvalid(await update(rep, long.id, { expectedVersion: 1, description: "x".repeat(5001) }), "description");
    expectInvalid(await update(rep, long.id, { expectedVersion: 1, type: "FAX" }), "type");
    expectInvalid(await update(rep, long.id, { expectedVersion: 1, target: { type: "contact", id: repContact.id } }));
    expectInvalid(await update(rep, long.id, { expectedVersion: 1 }));
    expectInvalid(await update(rep, long.id, { subject: "No version" }), "expectedVersion");
    expectInvalid(await call("PATCH", T.activity, { path: at(T.activity, { activityId: "not-a-uuid" }), as: rep, body: { expectedVersion: 1, subject: "x" } }));
  });

  await t.test("AC-ENG-006 a Manager editing another member's activity gets 403; the author's edit succeeds and is audited without the description", async () => {
    const mine = await activity(rep, { type: "deal", id: repDeal.id }, { description: "Secret detail" });
    for (const as of [manager, owner, adminUser]) {
      const res = await update(as, mine.id, { expectedVersion: 1, subject: "Not yours" });
      assert.equal(res.status, 403, as.name);
      assert.equal(res.body.error.code, "FORBIDDEN");
    }
    assert.equal((await row(mine.id)).subject, mine.subject);
    const occurred = minutes(-30);
    const edited = await update(rep, mine.id, { expectedVersion: 1, type: "MEETING", subject: "Met in person", description: "New private text", occurredAt: occurred });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.deepEqual(
      [edited.body.data.type, edited.body.data.subject, edited.body.data.description, edited.body.data.occurredAt, edited.body.data.version],
      ["MEETING", "Met in person", "New private text", occurred, 2],
    );
    const [, entry, ...rest] = await audit(mine.id);
    assert.equal(rest.length, 0);
    assert.equal(entry.action, "activity.updated");
    assert.deepEqual(entry.changes.type, { old: "CALL", new: "MEETING" });
    assert.deepEqual(entry.changes.subject, { old: mine.subject, new: "Met in person" });
    assert.deepEqual(entry.changes.description, { changed: true });
    assert.ok(!/Secret detail|New private text/.test(JSON.stringify(entry.changes)), "no description text in the audit");
    // The description can be cleared.
    assert.equal((await update(rep, mine.id, { expectedVersion: 2, description: null })).body.data.description, null);
    // An author who no longer sees the target gets 404, as does anyone for missing or foreign IDs.
    const moved = await deal(repId);
    const onMoved = await activity(rep, { type: "deal", id: moved.id });
    await admin.query("update deals set owner_membership_id = $2 where id = $1", [moved.id, otherRepId]);
    assert.equal((await update(rep, onMoved.id, { expectedVersion: 1, subject: "Lost sight" })).status, 404);
    assert.equal((await update(rep, randomUUID(), { expectedVersion: 1, subject: "Missing" })).status, 404);
    const foreignContact = await contact(elsewhere.memberships[0], elsewhere.id, stranger);
    const foreign = await made(log(stranger, { type: "NOTE", subject: "Theirs", target: { type: "contact", id: foreignContact.id } }, { workspaceId: elsewhere.id }));
    assert.equal((await update(owner, foreign.id, { expectedVersion: 1, subject: "Cross-tenant" })).status, 404);
    assert.equal((await archive(owner, foreign.id, 1)).status, 404);
    assert.equal((await row(foreign.id)).subject, "Theirs");
  });

  await t.test("AC-ENG-007 an Admin archives an activity: it leaves every timeline and still exists; Reps and Managers get 403", async () => {
    const target = { type: "contact", id: repContact.id };
    const kept = await activity(rep, target);
    for (const as of [rep, manager]) {
      const res = await archive(as, kept.id, 1);
      assert.equal(res.status, 403, as.name);
    }
    assert.equal((await row(kept.id)).archived_at, null);
    assert.equal((await archive(adminUser, kept.id, 2)).status, 409, "stale version");
    assert.equal((await archive(adminUser, kept.id, 1)).status, 204);
    const stored = await row(kept.id);
    assert.ok(stored.archived_at, "kept, marked archived");
    assert.equal(stored.version, 2);
    for (const as of [rep, owner, adminUser]) {
      const page = await timeline(as, "contact", repContact.id, "&limit=100");
      assert.ok(!page.body.data.some((a) => a.id === kept.id), `hidden from ${as.name}`);
    }
    const again = await archive(owner, kept.id, 2);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "ALREADY_ARCHIVED");
    const edit = await update(rep, kept.id, { expectedVersion: 2, subject: "After archive" });
    assert.equal(edit.status, 409);
    assert.equal(edit.body.error.code, "ACTIVITY_ARCHIVED");
    assert.equal((await update(manager, kept.id, { expectedVersion: 2, subject: "Not the author" })).status, 403);
    expectInvalid(await call("DELETE", T.activity, { path: at(T.activity, { activityId: kept.id }), as: owner }), "expectedVersion");
    expectInvalid(await call("DELETE", T.activity, { path: `${at(T.activity, { activityId: kept.id })}?expectedVersion=0`, as: owner }), "expectedVersion");
    // Nobody deletes: the app role has no DELETE or TRUNCATE.
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      await assert.rejects(appRole.query("delete from activities where id = $1", [kept.id]), (e) => e.code === "42501");
    } finally {
      await appRole.query("rollback");
    }
    assert.equal(await count("select count(*) from activities where id = $1", [kept.id]), 1);
  });

  await t.test("AC-ENG-006 optimistic concurrency: two edits from the same version, one wins; no-op edits change nothing", async () => {
    const mine = await activity(rep, { type: "deal", id: repDeal.id });
    const results = await Promise.all([
      update(rep, mine.id, { expectedVersion: 1, subject: "One" }),
      update(rep, mine.id, { expectedVersion: 1, subject: "Two" }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(results.find((r) => r.status === 409).body.error.code, "VERSION_CONFLICT");
    const winner = results.find((r) => r.status === 200).body.data;
    assert.equal((await row(mine.id)).subject, winner.subject);
    const unchanged = await update(rep, mine.id, { expectedVersion: 2, subject: winner.subject, type: "CALL" });
    assert.equal(unchanged.body.data.version, 2);
    assert.equal((await audit(mine.id)).length, 2, "activity.logged and one activity.updated");
    // A concurrent archive and edit commit one outcome.
    const raced = await Promise.all([update(rep, mine.id, { expectedVersion: 2, subject: "Three" }), archive(owner, mine.id, 2)]);
    const statuses = raced.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 200 || s === 204).length, 1, JSON.stringify(statuses));
    assert.equal(statuses.filter((s) => s === 409).length, 1, JSON.stringify(statuses));
  });

  await t.test("AC-ENG-037 one audit entry per action, descriptions without text; a failed audit write rolls the change back", async () => {
    const mine = await activity(rep, { type: "contact", id: repContact.id }, { description: "Private words" });
    assert.equal((await update(rep, mine.id, { expectedVersion: 1, description: "Other private words" })).status, 200);
    assert.equal((await archive(owner, mine.id, 2)).status, 204);
    const entries = await audit(mine.id);
    assert.deepEqual(entries.map((e) => e.action), ["activity.logged", "activity.updated", "activity.archived"]);
    assert.deepEqual(entries[1].changes, { description: { changed: true } });
    assert.deepEqual(entries[2].changes, { archived: { old: false, new: true } });
    assert.deepEqual(entries.map((e) => e.actor_membership_id), [repId, repId, ownerId]);
    assert.ok(!JSON.stringify(entries).includes("Private words"));

    // A test-only trigger refuses the audit insert for one subject, or for activities listed in a table.
    await admin.query("create table refused_audit (entity_id uuid primary key)");
    await admin.query(`create function refuse_audit() returns trigger language plpgsql as $$
      begin
        if new.entity_type = 'activity' and (new.changes->>'subject' = 'Audit refused'
          or new.entity_id in (select entity_id from refused_audit)) then
          raise exception 'audit refused';
        end if;
        return new;
      end $$`);
    await admin.query("create trigger refuse_audit before insert on audit_logs for each row execute function refuse_audit()");
    try {
      const activities = await count("select count(*) from activities");
      const failed = await log(rep, { type: "NOTE", subject: "Audit refused", target: { type: "contact", id: repContact.id } });
      assert.ok(failed.status >= 500, `got ${failed.status}`);
      assert.equal(await count("select count(*) from activities"), activities, "the activity rolled back");
      const target = await activity(rep, { type: "contact", id: repContact.id });
      await admin.query("insert into refused_audit values ($1)", [target.id]);
      assert.ok((await update(rep, target.id, { expectedVersion: 1, subject: "Changed" })).status >= 500);
      assert.ok((await archive(owner, target.id, 1)).status >= 500);
      const stored = await row(target.id);
      assert.deepEqual([stored.subject, stored.version, stored.archived_at], [target.subject, 1, null]);
      assert.deepEqual((await audit(target.id)).map((e) => e.action), ["activity.logged"]);
    } finally {
      await admin.query("drop trigger refuse_audit on audit_logs");
      await admin.query("drop function refuse_audit()");
      await admin.query("drop table refused_audit");
    }
  });

  await t.test("AC-ENG-038 unsafe activity operations need CSRF proof and the configured Origin", async () => {
    const mine = await activity(rep, { type: "deal", id: repDeal.id });
    const before = await row(mine.id);
    const activities = await count("select count(*) from activities");
    for (const options of [{ headers: { "X-CSRF-Token": "" } }, { headers: { "X-CSRF-Token": "forged" } }, { headers: { Origin: "https://evil.example" } }]) {
      const results = [
        await log(rep, { type: "CALL", subject: "Forged", target: { type: "deal", id: repDeal.id } }, options),
        await update(rep, mine.id, { expectedVersion: 1, subject: "Forged" }, options),
        await archive(owner, mine.id, 1, options),
      ];
      assert.deepEqual(results.map((r) => r.status), [403, 403, 403], JSON.stringify(options));
    }
    assert.equal(await count("select count(*) from activities"), activities);
    assert.deepEqual(await row(mine.id), before);
    // Without a session: 401.
    assert.equal((await log(undefined, { type: "CALL", subject: "Anonymous", target: { type: "deal", id: repDeal.id } })).status, 401);
    assert.equal((await call("GET", T.timeline, { path: `${at(T.timeline)}?targetType=deal&targetId=${repDeal.id}` })).status, 401);
  });

  await t.test("getTimeline: pages by cursor without repeats; bad queries are 400", async () => {
    const target = await deal(repId);
    const ids = [];
    for (let i = 0; i < 5; i += 1) ids.push((await activity(rep, { type: "deal", id: target.id }, { occurredAt: minutes(-10 - (i % 2)) })).id);
    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      const res = await timeline(rep, "deal", target.id, `&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      assert.equal(res.status, 200);
      seen.push(...res.body.data);
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor);
    assert.equal(pages, 3);
    assert.deepEqual(seen.map((a) => a.id).sort(), [...ids].sort(), "each once");
    for (let i = 1; i < seen.length; i += 1) {
      const [a, b] = [seen[i - 1], seen[i]];
      assert.ok(a.occurredAt > b.occurredAt || (a.occurredAt === b.occurredAt && a.id < b.id), "newest first, then by ID");
    }
    const first = await timeline(rep, "deal", target.id, "&limit=2");
    // A cursor belongs to its record.
    expectInvalid(await timeline(rep, "deal", repDeal.id, `&cursor=${encodeURIComponent(first.body.nextCursor)}`), "cursor");
    expectInvalid(await timeline(rep, "deal", target.id, "&cursor=tampered"), "cursor");
    expectInvalid(await timeline(rep, "deal", target.id, "&limit=0"), "limit");
    expectInvalid(await timeline(rep, "deal", target.id, "&limit=101"), "limit");
    expectInvalid(await timeline(rep, "task", target.id), "targetType");
    expectInvalid(await timeline(rep, "deal", "nope"), "targetId");
    expectInvalid(await call("GET", T.timeline, { path: `${at(T.timeline)}?targetType=deal`, as: rep }), "targetId");
    expectInvalid(await timeline(rep, "deal", target.id, "&sort=asc"));
  });

  await t.test("RLS: the app role sees no activity without tenant context", async () => {
    assert.ok((await count("select count(*) from activities")) > 0);
    assert.equal(Number((await appRole.query("select count(*) from activities")).rows[0].count), 0);
  });
});
