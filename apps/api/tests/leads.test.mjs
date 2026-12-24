import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  leads: "/api/v1/workspaces/{workspaceId}/leads",
  lead: "/api/v1/workspaces/{workspaceId}/leads/{leadId}",
  assign: "/api/v1/workspaces/{workspaceId}/leads/{leadId}/assign",
  transition: "/api/v1/workspaces/{workspaceId}/leads/{leadId}/transition",
  restore: "/api/v1/workspaces/{workspaceId}/leads/{leadId}/restore",
};
const statuses = ["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "DISQUALIFIED"];
const allowed = new Set(["NEW>CONTACTED", "NEW>QUALIFIED", "CONTACTED>QUALIFIED", "CONTACTED>NEW", "QUALIFIED>CONTACTED", "NEW>DISQUALIFIED", "CONTACTED>DISQUALIFIED", "QUALIFIED>DISQUALIFIED"]);

// Integration against PostgreSQL and Redis. Every response is validated against the bundled contract by the
// client (TC-LEA-007). Covers TC-LEA-002 (capture, edit, finality, archive and restore, validation), TC-LEA-003
// (assignment per role, self-claim, inactive owner), TC-LEA-004 (visibility, cross-tenant IDs, RLS with the app role)
// and the HTTP side of TC-LEA-001 (every status pair).
test("Leads against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_leads_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  const audit = async (leadId) =>
    (await admin.query("select action, changes, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at", [leadId])).rows;

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const formerRep = await user("Fern Former");
  const ws = await workspace("Leads Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" }, { user: otherRep, role: "REP" }, { user: formerRep, role: "REP", status: "DEACTIVATED" },
  ]);
  const [ownerId, adminId, managerId, repId, otherRepId, formerId] = ws.memberships;
  // Max manages a team holding Rae and Fern (deactivated), not Otto.
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false], [formerId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }
  await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);

  const at = (template, leadId, workspaceId = ws.id) => path(template, { workspaceId, leadId });
  const list = (as, query = "", workspaceId = ws.id) => call("GET", T.leads, { path: `${path(T.leads, { workspaceId })}${query}`, as });
  /**
   * D62 minimum for fixtures: a last name, and a phone when the body gives neither email nor phone. Tests of the
   * rule itself use `createRaw`, which sends the body exactly as written.
   */
  const complete = (body) => ({
    lastName: "Person",
    ...(body.email === undefined && body.phone === undefined ? { phone: "+4930901820" } : {}),
    ...body,
  });
  const createRaw = (as, body, options = {}) => call("POST", T.leads, { path: path(T.leads, { workspaceId: ws.id }), as, body, ...options });
  const create = (as, body, options = {}) => createRaw(as, complete(body), options);
  const get = (as, leadId, workspaceId = ws.id) => call("GET", T.lead, { path: at(T.lead, leadId, workspaceId), as });
  const update = (as, leadId, body, options = {}) => call("PATCH", T.lead, { path: at(T.lead, leadId), as, body, ...options });
  const assign = (as, leadId, body, options = {}) => call("POST", T.assign, { path: at(T.assign, leadId), as, body, ...options });
  const transition = (as, leadId, body, options = {}) =>
    call("POST", T.transition, { path: at(T.transition, leadId), as, body, ...options });
  const archive = (as, leadId, version, options = {}) =>
    call("DELETE", T.lead, { path: `${at(T.lead, leadId)}?expectedVersion=${version}`, as, ...options });
  const restore = (as, leadId, expectedVersion, options = {}) =>
    call("POST", T.restore, { path: at(T.restore, leadId), as, body: { expectedVersion }, ...options });
  const ids = (res) => res.body.data.map((lead) => lead.id);
  /**
   * A lead in a given status, written directly. A CONVERTED seed points at a real contact, as the converted-record
   * foreign keys require; conversion itself is tested in lead-conversion.test.mjs.
   */
  const seed = async (status, ownerMembershipId = ownerId, extra = {}) => {
    const contactId =
      status === "CONVERTED"
        ? (await admin.query("insert into contacts (workspace_id, last_name, owner_membership_id) values ($1, 'Seeded', $2) returning id", [ws.id, ownerMembershipId])).rows[0].id
        : null;
    const { rows: [row] } = await admin.query(
      `insert into leads (workspace_id, first_name, status, owner_membership_id, disqualification_reason, converted_at, converted_contact_id)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [ws.id, extra.name ?? `Seed ${status}`, status, ownerMembershipId, status === "DISQUALIFIED" ? "No budget" : null,
        status === "CONVERTED" ? new Date() : null, contactId],
    );
    return row.id;
  };

  await t.test("AC-LEA-001 a Rep captures a lead with a last name and a phone only: New, theirs, audited, version 1", async () => {
    // 07911 123456 is a valid GB mobile; the 07700 900xxx drama range is rejected by the phone library.
    const res = await createRaw(rep, { lastName: "Price", phone: "07911 123456" });
    assert.equal(res.status, 201);
    const lead = res.body.data;
    assert.deepEqual(
      [lead.status, lead.phone, lead.ownerMembershipId, lead.ownerName, lead.version, lead.firstName, lead.source],
      ["NEW", "+447911123456", repId, "Rae Rep", 1, null, null],
    );
    assert.deepEqual([lead.convertedAt, lead.convertedContactId, lead.disqualificationReason, lead.archivedAt], [null, null, null, null]);
    const [entry] = await audit(lead.id);
    assert.deepEqual([entry.action, entry.actor_membership_id], ["lead.created", repId]);
    assert.deepEqual(entry.changes, { status: "NEW", ownerMembershipId: repId, lastName: "Price", phone: "+447911123456" });
  });

  await t.test("AC-LEA-002, AC-LEA-003 and D62 required fields: a last name and an email or phone; company optional", async () => {
    for (const body of [{}, { firstName: " ", email: "" }, { source: "PHONE" }, { firstName: null, phone: null }]) {
      const res = await createRaw(owner, body);
      assert.deepEqual([res.status, res.body.error.code], [400, "INVALID_INPUT"], JSON.stringify(body));
    }
    // Missing or blank last name: 400 under lastName, even with company, email and phone.
    for (const body of [{ firstName: "Ana", email: "a@example.test" }, { companyName: "Lima Ltd", phone: "+4930901821" }, { lastName: " ", email: "a@example.test" }, { lastName: null, phone: "+4930901821" }]) {
      const res = await createRaw(owner, body);
      assert.deepEqual([res.status, typeof res.body.error.details.lastName], [400, "string"], JSON.stringify(body));
    }
    // Neither email nor phone: 400 under emailOrPhone, even with first name and company.
    for (const body of [{ lastName: "Lima" }, { firstName: "Ana", lastName: "Lima", companyName: "Lima Ltd" }, { lastName: "Lima", email: "  ", phone: "" }]) {
      const res = await createRaw(owner, body);
      assert.deepEqual([res.status, res.body.error.details.emailOrPhone], [400, "Enter an email address or a phone number."], JSON.stringify(body));
    }
    assert.equal(await count("select count(*) from leads where last_name = 'Lima' or first_name = 'Ana'"), 0, "nothing saved");
    // The company name is optional (B2C, D62); the minimum alone passes.
    const b2c = await createRaw(owner, { lastName: "Lima", phone: "+4930901821" });
    assert.deepEqual([b2c.status, b2c.body.data.companyName], [201, null]);
    await assert.rejects(admin.query("insert into leads (workspace_id) values ($1)", [ws.id]), (error) => error.code === "23514");
    const billboard = await create(owner, { companyName: "Ads Ltd", source: "BILLBOARD" });
    assert.deepEqual([billboard.status, typeof billboard.body.error.details.source], [400, "string"]);
    assert.equal((await create(owner, { companyName: "Walk Ltd", source: "WALK_IN" })).body.data.source, "WALK_IN");
    // Lead emails are not unique (BR-LEA-011).
    for (const body of [{ lastName: "Same", email: "same@example.test" }, { lastName: "Same", email: "SAME@example.test" }]) {
      assert.equal((await createRaw(owner, body)).status, 201, JSON.stringify(body));
    }
    for (const body of [{ firstName: "x".repeat(201) }, { email: "not-an-email" }, { phone: "12345", phoneRegion: "GB" }, { firstName: "A", extra: 1 }]) {
      assert.equal((await create(owner, body)).status, 400, JSON.stringify(body).slice(0, 40));
    }
    // Edits: the last name can change but never be cleared; the last remaining email or phone cannot be cleared.
    const solo = (await createRaw(owner, { lastName: "Solo", email: "solo@example.test" })).body.data;
    for (const body of [{ lastName: null }, { lastName: "" }]) {
      assert.equal(typeof (await update(owner, solo.id, { expectedVersion: 1, ...body })).body.error.details.lastName, "string");
    }
    const cleared = await update(owner, solo.id, { expectedVersion: 1, email: null, companyName: "Solo Ltd" });
    assert.deepEqual([cleared.status, typeof cleared.body.error.details.emailOrPhone], [400, "string"], "a company does not replace email or phone");
    assert.equal((await update(owner, solo.id, { expectedVersion: 1, email: null, phone: "+4930901826" })).status, 200);
    assert.equal((await update(owner, solo.id, { expectedVersion: 2, companyName: null })).body.data.companyName, null);
    // A lead created before D62 (company only) is completed on its next edit; status and owner changes still work.
    const { rows: [legacy] } = await admin.query("insert into leads (workspace_id, company_name, owner_membership_id) values ($1, 'Legacy Ltd', $2) returning id", [ws.id, ownerId]);
    assert.equal(typeof (await update(owner, legacy.id, { expectedVersion: 1, source: "EVENT" })).body.error.details.lastName, "string");
    assert.equal((await transition(owner, legacy.id, { expectedVersion: 1, toStatus: "CONTACTED" })).status, 200);
    assert.equal((await assign(owner, legacy.id, { expectedVersion: 2, ownerMembershipId: repId })).status, 200);
    assert.equal((await update(owner, legacy.id, { expectedVersion: 3, lastName: "Legacy", email: "legacy@example.test" })).status, 200);
  });

  await t.test("AC-LEA-005 and AC-LEA-006 owner on capture: Rep self only; an unassigned lead is seen by Owner and Admin only", async () => {
    const res = await create(rep, { firstName: "Not Mine", ownerMembershipId: otherRepId });
    assert.equal(res.status, 403);
    assert.equal(await count("select count(*) from leads where first_name = 'Not Mine'"), 0);
    assert.equal((await create(manager, { firstName: "For Otto", ownerMembershipId: otherRepId })).status, 403, "out of scope");
    assert.equal((await create(manager, { firstName: "For Rae", ownerMembershipId: repId })).body.data.ownerMembershipId, repId);
    const orphan = (await create(adminUser, { firstName: "Orphan", ownerMembershipId: null })).body.data;
    assert.equal(orphan.ownerMembershipId, null);
    for (const as of [owner, adminUser]) assert.equal((await get(as, orphan.id)).status, 200);
    for (const as of [manager, rep]) {
      assert.equal((await get(as, orphan.id)).status, 404);
      assert.ok(!ids(await list(as, "?limit=100")).includes(orphan.id));
      assert.equal((await list(as, "?owner=unassigned")).body.data.length, 0);
    }
    assert.ok(ids(await list(adminUser, "?owner=unassigned&limit=100")).includes(orphan.id));
  });

  await t.test("AC-LEA-007 two edits from the same version: one wins, the other gets 409 and overwrites nothing", async () => {
    const lead = (await create(owner, { firstName: "Race" })).body.data;
    const [first, second] = await Promise.all([
      update(owner, lead.id, { expectedVersion: 1, lastName: "One" }),
      update(adminUser, lead.id, { expectedVersion: 1, lastName: "Two" }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    assert.equal((first.status === 409 ? first : second).body.error.code, "VERSION_CONFLICT");
    const stored = (await get(owner, lead.id)).body.data;
    assert.deepEqual([stored.lastName, stored.version], [(first.status === 200 ? first : second).body.data.lastName, 2]);
    const before = (await audit(lead.id)).length;
    assert.equal((await update(owner, lead.id, { expectedVersion: 2, lastName: stored.lastName })).body.data.version, 2);
    assert.equal((await audit(lead.id)).length, before, "no change, no audit");
    const changed = await update(owner, lead.id, { expectedVersion: 2, source: "EVENT", companyName: "Race Ltd" });
    assert.deepEqual((await audit(lead.id)).at(-1), {
      action: "lead.updated",
      actor_membership_id: ownerId,
      changes: { companyName: { old: null, new: "Race Ltd" }, source: { old: null, new: "EVENT" } },
    });
    assert.equal(changed.body.data.version, 3);
    assert.equal((await update(owner, lead.id, { expectedVersion: 3 })).status, 400, "at least one change");
    assert.equal((await update(owner, lead.id, { expectedVersion: 3, status: "QUALIFIED" })).status, 400, "status is not editable here");
  });

  await t.test("AC-LEA-008 and AC-LEA-010 every status pair: exactly BR-LEA-013 succeeds; CONVERTED never", async () => {
    for (const from of ["NEW", "CONTACTED", "QUALIFIED"]) {
      for (const to of statuses) {
        const leadId = await seed(from, ownerId, { name: `${from} to ${to}` });
        const res = await transition(owner, leadId, { expectedVersion: 1, toStatus: to, ...(to === "DISQUALIFIED" ? { reason: "Not a fit" } : {}) });
        if (allowed.has(`${from}>${to}`)) {
          assert.deepEqual([res.status, res.body.data.status, res.body.data.version], [200, to, 2], `${from} -> ${to}`);
        } else {
          assert.deepEqual([res.status, res.body.error.code], [409, "INVALID_TRANSITION"], `${from} -> ${to}`);
          assert.equal((await get(owner, leadId)).body.data.status, from, "nothing changed");
        }
      }
    }
    const step = await seed("NEW");
    await transition(owner, step, { expectedVersion: 1, toStatus: "CONTACTED" });
    assert.deepEqual((await audit(step)).at(-1).changes, { status: { old: "NEW", new: "CONTACTED" } });
    assert.equal((await audit(step)).at(-1).action, "lead.status-changed");
    assert.equal((await transition(owner, step, { expectedVersion: 1, toStatus: "QUALIFIED" })).body.error.code, "VERSION_CONFLICT");
  });

  await t.test("AC-LEA-009 and AC-LEA-032 disqualify: reason required and bounded; audited without its text", async () => {
    const leadId = await seed("CONTACTED");
    for (const body of [{}, { reason: "" }, { reason: "x".repeat(501) }]) {
      const res = await transition(owner, leadId, { expectedVersion: 1, toStatus: "DISQUALIFIED", ...body });
      assert.deepEqual([res.status, typeof res.body.error.details.reason], [400, "string"], JSON.stringify(body).slice(0, 30));
    }
    assert.equal((await transition(owner, leadId, { expectedVersion: 1, toStatus: "QUALIFIED", reason: "no" })).status, 400);
    const reason = `Budget frozen ${"x".repeat(486)}`;
    const res = await transition(rep, await seed("CONTACTED", repId), { expectedVersion: 1, toStatus: "DISQUALIFIED", reason: "Rep may" });
    assert.equal(res.status, 200, "a Rep changes the status of their own lead");
    const done = await transition(owner, leadId, { expectedVersion: 1, toStatus: "DISQUALIFIED", reason });
    assert.deepEqual([done.status, done.body.data.status, done.body.data.disqualificationReason], [200, "DISQUALIFIED", reason]);
    const entry = (await audit(leadId)).at(-1);
    assert.equal(entry.action, "lead.disqualified");
    assert.deepEqual(entry.changes, { status: { old: "CONTACTED", new: "DISQUALIFIED" }, disqualificationReason: { changed: true } });
    assert.ok(!JSON.stringify(entry.changes).includes("Budget"), "the reason's text is not audited");
  });

  await t.test("AC-LEA-011, 012, 014 and 033 assignment rules", async () => {
    const orphan = (await create(owner, { firstName: "Unclaimed", ownerMembershipId: null })).body.data;
    for (const [as, self] of [[owner, ownerId], [adminUser, adminId]]) {
      const res = await assign(as, orphan.id, { expectedVersion: 1, ownerMembershipId: self });
      assert.deepEqual([res.status, res.body.error.code], [403, "FORBIDDEN"], "no self-claim (AC-LEA-011)");
    }
    assert.equal((await assign(manager, orphan.id, { expectedVersion: 1, ownerMembershipId: managerId })).status, 404, "AC-LEA-033");
    const toRep = await assign(adminUser, orphan.id, { expectedVersion: 1, ownerMembershipId: repId });
    assert.deepEqual([toRep.status, toRep.body.data.ownerMembershipId, toRep.body.data.version], [200, repId, 2]);
    assert.deepEqual((await audit(orphan.id)).at(-1), {
      action: "lead.reassigned",
      actor_membership_id: adminId,
      changes: { ownerMembershipId: { old: null, new: repId } },
    });
    // AC-LEA-012: a Rep cannot reassign, even their own; a Manager stays inside their scope.
    assert.equal((await assign(rep, orphan.id, { expectedVersion: 2, ownerMembershipId: managerId })).status, 403);
    assert.equal((await assign(manager, orphan.id, { expectedVersion: 2, ownerMembershipId: otherRepId })).status, 403);
    assert.equal((await assign(manager, orphan.id, { expectedVersion: 2, ownerMembershipId: formerId })).status, 400, "AC-LEA-014");
    assert.equal((await assign(adminUser, orphan.id, { expectedVersion: 2, ownerMembershipId: formerId })).status, 400, "AC-LEA-014");
    assert.equal((await assign(manager, orphan.id, { expectedVersion: 2, ownerMembershipId: null })).status, 403, "only Owner and Admin unassign");
    assert.equal((await assign(manager, orphan.id, { expectedVersion: 2, ownerMembershipId: managerId })).body.data.version, 3);
    assert.equal((await assign(owner, orphan.id, { expectedVersion: 3, ownerMembershipId: null })).body.data.ownerMembershipId, null);
    assert.equal((await assign(owner, orphan.id, { expectedVersion: 9, ownerMembershipId: repId })).body.error.code, "VERSION_CONFLICT");
    // Assigning the current owner changes nothing.
    const same = await assign(owner, orphan.id, { expectedVersion: 4, ownerMembershipId: null });
    assert.deepEqual([same.status, same.body.data.version], [200, 4]);
    assert.equal((await assign(owner, orphan.id, { expectedVersion: 4 })).status, 400, "the owner is required (null unassigns)");
  });

  await t.test("AC-LEA-013 final leads: edit, status and owner are refused with LEAD_FINAL; archive and restore work", async () => {
    for (const status of ["CONVERTED", "DISQUALIFIED"]) {
      const leadId = await seed(status);
      assert.equal((await update(adminUser, leadId, { expectedVersion: 1, lastName: "Late" })).body.error.code, "LEAD_FINAL");
      for (const to of statuses) {
        const res = await transition(adminUser, leadId, { expectedVersion: 1, toStatus: to, ...(to === "DISQUALIFIED" ? { reason: "x" } : {}) });
        assert.deepEqual([res.status, res.body.error.code], [409, "LEAD_FINAL"], `${status} -> ${to}`);
      }
      assert.equal((await assign(adminUser, leadId, { expectedVersion: 1, ownerMembershipId: repId })).body.error.code, "LEAD_FINAL");
      assert.equal((await archive(adminUser, leadId, 1)).status, 204);
      const restored = await restore(adminUser, leadId, 2);
      assert.deepEqual([restored.status, restored.body.data.status, restored.body.data.archivedAt], [200, status, null]);
    }
    // The database keeps the status and its data together.
    await assert.rejects(
      admin.query("insert into leads (workspace_id, first_name, status) values ($1, 'Broken', 'DISQUALIFIED')", [ws.id]),
      (error) => error.code === "23514",
    );
    await assert.rejects(
      admin.query("insert into leads (workspace_id, first_name, status) values ($1, 'Broken', 'CONVERTED')", [ws.id]),
      (error) => error.code === "23514",
    );
  });

  await t.test("AC-LEA-017 and REQ-LEA-005 archive and restore: rights, version, default list, direct link, edits", async () => {
    const lead = (await create(rep, { firstName: "Archive Me" })).body.data;
    assert.equal((await archive(rep, lead.id, 1)).status, 403, "Reps cannot archive");
    assert.equal((await archive(manager, lead.id, 9)).body.error.code, "VERSION_CONFLICT");
    assert.equal((await archive(manager, lead.id, 1)).status, 204);
    assert.deepEqual((await audit(lead.id)).at(-1).changes, { archived: { old: false, new: true } });
    assert.ok(!ids(await list(owner, "?limit=100")).includes(lead.id), "absent by default");
    assert.ok(ids(await list(owner, "?archived=true&limit=100")).includes(lead.id));
    assert.ok(ids(await list(owner, "?archived=all&limit=100")).includes(lead.id));
    assert.ok(!ids(await list(owner, "?archived=true&limit=100")).includes((await create(owner, { firstName: "Active" })).body.data.id));
    assert.equal((await get(rep, lead.id)).status, 200, "readable by direct link");
    assert.equal((await archive(owner, lead.id, 2)).body.error.code, "ALREADY_ARCHIVED");
    assert.equal((await update(rep, lead.id, { expectedVersion: 2, lastName: "Still open" })).status, 200, "archived open leads stay editable");
    assert.equal((await restore(rep, lead.id, 3)).status, 403);
    const restored = await restore(manager, lead.id, 3);
    assert.deepEqual([restored.status, restored.body.data.archivedAt, restored.body.data.version], [200, null, 4]);
    assert.equal((await restore(manager, lead.id, 4)).body.error.code, "NOT_ARCHIVED");
    assert.equal((await audit(lead.id)).at(-1).action, "lead.restored");
    assert.equal(await count("select count(*) from leads where id = $1", [lead.id]), 1, "never deleted");
  });

  await t.test("AC-LEA-018 a Manager filters New and Contacted by creation date: every match once, none outside scope", async () => {
    const paging = await workspace("Paging Leads", [
      { user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }, { user: otherRep, role: "REP" },
    ]);
    const [, pManager, pRep, pOther] = paging.memberships;
    const { rows: [crew] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'Crew') returning id", [paging.id]);
    await admin.query(
      "insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, true), ($1, $2, $4, false)",
      [paging.id, crew.id, pManager, pRep],
    );
    // 120 visible leads (the Rep's), cycling through statuses; 30 more outside scope; equal timestamps force ID ties.
    await admin.query(
      `insert into leads (workspace_id, first_name, status, owner_membership_id, disqualification_reason, created_at)
       select $1, 'Visible ' || n, (array['NEW','CONTACTED','QUALIFIED','DISQUALIFIED'])[1 + n % 4], $2,
              case when n % 4 = 3 then 'No' end, timestamptz '2026-12-01' + (n / 3) * interval '1 minute'
       from generate_series(1, 120) as n`,
      [paging.id, pRep],
    );
    await admin.query(
      "insert into leads (workspace_id, first_name, status, owner_membership_id) select $1, 'Hidden ' || n, 'NEW', $2 from generate_series(1, 30) as n",
      [paging.id, pOther],
    );
    const expected = Number((await admin.query(
      "select count(*) from leads where workspace_id = $1 and owner_membership_id = $2 and status in ('NEW', 'CONTACTED')",
      [paging.id, pRep],
    )).rows[0].count);
    const seen = [];
    const created = [];
    let cursor = null;
    do {
      const res = await list(manager, `?status=NEW&status=CONTACTED&sort=createdAt&limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, paging.id);
      assert.equal(res.status, 200);
      assert.equal(res.body.total, expected, "the total counts only visible matches (D61)");
      for (const lead of res.body.data) {
        assert.ok(["NEW", "CONTACTED"].includes(lead.status) && lead.ownerMembershipId === pRep, lead.firstName);
        seen.push(lead.id);
        created.push(lead.createdAt);
      }
      cursor = res.body.nextCursor;
    } while (cursor);
    assert.equal(seen.length, expected);
    assert.equal(new Set(seen).size, expected, "every match exactly once");
    assert.deepEqual(created, [...created].sort().reverse(), "newest first by default");
    const second = await list(manager, "?status=CONTACTED&status=NEW&sort=createdAt&limit=25&page=2", paging.id);
    assert.deepEqual(ids(second), seen.slice(25, 50), "numbered pages match the cursor pages; status order is irrelevant");
    // Filters and validation.
    assert.equal((await list(owner, "?source=WALK_IN")).body.data.every((lead) => lead.source === "WALK_IN"), true);
    assert.ok((await list(owner, "?q=WALK%20LTD")).body.data.some((lead) => lead.companyName === "Walk Ltd"), "company name, case-insensitive");
    assert.deepEqual((await list(owner, "?q=%25")).body.data, [], "% matches literally");
    const byName = (await list(owner, "?sort=name&direction=asc&limit=100&archived=all")).body.data.map((lead) => lead.firstName ?? lead.lastName ?? lead.companyName ?? lead.email ?? lead.phone);
    assert.ok(byName.length > 5);
    const first = await list(owner, "?limit=2");
    assert.equal((await list(owner, `?limit=2&status=NEW&cursor=${encodeURIComponent(first.body.nextCursor)}`)).status, 400, "cursor bound to filters");
    // Sources are a workspace pick list: a well-formed key the workspace lacks matches nothing; a malformed one is 400.
    assert.deepEqual((await list(owner, "?source=BILLBOARD")).body.data, []);
    for (const query of ["?status=WON", "?source=billboard", "?source=A%20B", "?archived=yes", "?sort=email", "?status=NEW&status=NEW&status=NEW&status=NEW&status=NEW&status=NEW", "?owner=me", "?q=", "?extra=1", `?page=2&cursor=${encodeURIComponent(first.body.nextCursor)}`]) {
      assert.equal((await list(owner, query)).status, 400, query);
    }
  });

  await t.test("AC-LEA-015 another workspace's lead looks missing for read, edit, transition and assign", async () => {
    const stranger = await user("Sid Stranger");
    const other = await workspace("Elsewhere", [{ user: stranger, role: "OWNER" }]);
    const { rows: [foreign] } = await admin.query("insert into leads (workspace_id, first_name) values ($1, 'Foreign') returning id", [other.id]);
    assert.equal((await get(owner, foreign.id)).status, 404);
    assert.equal((await update(owner, foreign.id, { expectedVersion: 1, firstName: "Taken" })).status, 404);
    assert.equal((await transition(owner, foreign.id, { expectedVersion: 1, toStatus: "CONTACTED" })).status, 404);
    assert.equal((await assign(owner, foreign.id, { expectedVersion: 1, ownerMembershipId: repId })).status, 404);
    assert.equal((await archive(owner, foreign.id, 1)).status, 404);
    assert.equal((await get(owner, foreign.id, other.id)).status, 404, "a workspace the caller is not in looks missing");
    const { rows: [stored] } = await admin.query("select first_name, status, version, owner_membership_id from leads where id = $1", [foreign.id]);
    assert.deepEqual([stored.first_name, stored.status, stored.version, stored.owner_membership_id], ["Foreign", "NEW", 1, null]);
    // Another Rep's lead in the same workspace looks missing too (TC-LEA-004).
    const ottoLead = (await create(otherRep, { firstName: "Otto's" })).body.data;
    for (const res of [await get(rep, ottoLead.id), await update(rep, ottoLead.id, { expectedVersion: 1, firstName: "x" }), await transition(rep, ottoLead.id, { expectedVersion: 1, toStatus: "CONTACTED" })]) {
      assert.equal(res.status, 404);
    }
    assert.ok(!ids(await list(rep, `?owner=${otherRepId}`)).length);
  });

  await t.test("Edge: field boundaries one under and one over, whitespace, Unicode and wrong types", async () => {
    const astral = (n) => `${"é".repeat(n - 1)}😀`;
    // 200 code points pass for every name field, 201 fail; surrounding whitespace is trimmed before counting.
    for (const field of ["firstName", "lastName", "companyName"]) {
      assert.equal((await create(owner, { [field]: astral(200) })).status, 201, `${field} 200`);
      assert.equal((await create(owner, { [field]: `  ${astral(200)}  ` })).status, 201, `${field} 200 after trim`);
      const over = await create(owner, { [field]: astral(201) });
      assert.deepEqual([over.status, typeof over.body.error.details[field]], [400, "string"], `${field} 201`);
      assert.equal((await create(owner, { [field]: "bad\u0000name" })).status, 400, `${field} control character`);
    }
    // Email: 254 bytes pass, 255 fail; the display case is kept.
    const local = (bytes) => "a".repeat(bytes - "@example.test".length);
    assert.equal((await create(owner, { email: `${local(254)}@example.test` })).status, 201, "254 bytes");
    assert.equal((await create(owner, { email: `${local(255)}@example.test` })).status, 400, "255 bytes");
    assert.equal((await create(owner, { email: " Mixed@Case.TEST " })).body.data.email, "Mixed@Case.TEST");
    for (const email of ["@x.test", "a@", "a b@x.test", "a@@x.test"]) assert.equal((await create(owner, { email })).status, 400, email);
    // Phone: + needs no region; local input with no region and no workspace default is refused, never guessed.
    assert.equal((await create(owner, { phone: "+49 30 901820" })).body.data.phone, "+4930901820");
    assert.equal((await create(owner, { phone: "030 901820", phoneRegion: "DE" })).body.data.phone, "+4930901820");
    await admin.query("update workspaces set default_phone_region = null where id = $1", [ws.id]);
    const noRegion = await create(owner, { phone: "07911 123456" });
    assert.deepEqual([noRegion.status, typeof noRegion.body.error.details.phone], [400, "string"]);
    await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);
    for (const body of [{ phone: "abc" }, { phone: "+1" }, { phone: "1".repeat(33) }, { firstName: "A", phoneRegion: "XX" }, { firstName: "A", phoneRegion: "gb" }]) {
      assert.equal((await create(owner, body)).status, 400, JSON.stringify(body));
    }
    // Whitespace-only values count as empty, so they never satisfy BR-LEA-010.
    assert.equal((await create(owner, { firstName: "   ", lastName: "\t", companyName: " ", email: " ", phone: " " })).status, 400);
    // Wrong types and wrong values are refused, not coerced.
    for (const body of [
      { firstName: 42 }, { firstName: ["A"] }, { email: true }, { source: "walk_in" }, { source: "" }, { firstName: "A", ownerMembershipId: "me" },
      { firstName: "A", status: "QUALIFIED" }, { firstName: "A", version: 3 }, { firstName: "A", disqualificationReason: "x" },
    ]) {
      assert.equal((await create(owner, body)).status, 400, JSON.stringify(body));
    }
    // An owner that is not a member of this workspace (or does not exist) is refused.
    assert.equal((await create(owner, { firstName: "Ghost", ownerMembershipId: randomUUID() })).status, 400);
    // source null clears it; omitted keeps it.
    const sourced = (await create(owner, { firstName: "Sourced", source: "EMAIL" })).body.data;
    assert.equal((await update(owner, sourced.id, { expectedVersion: 1, lastName: "Kept" })).body.data.source, "EMAIL");
    assert.equal((await update(owner, sourced.id, { expectedVersion: 2, source: null })).body.data.source, null);
  });

  await t.test("Negative: malformed IDs, versions, bodies and query strings", async () => {
    const lead = (await create(owner, { firstName: "Target" })).body.data;
    const leadPath = (id) => `${path(T.leads, { workspaceId: ws.id })}/${id}`;
    // Malformed path IDs are 400; well-formed unknown IDs are 404.
    for (const id of ["not-a-uuid", "123", `${lead.id}x`]) {
      assert.equal((await call("GET", T.lead, { path: leadPath(id), as: owner })).status, 400, id);
    }
    assert.equal((await get(owner, randomUUID())).status, 404);
    assert.equal((await call("GET", T.lead, { path: `/api/v1/workspaces/not-a-uuid/leads/${lead.id}`, as: owner })).status, 400);
    // expectedVersion must be a positive 32-bit integer everywhere.
    for (const expectedVersion of [0, -1, 1.5, "1", null, 2147483648]) {
      assert.equal((await update(owner, lead.id, { expectedVersion, firstName: "X" })).status, 400, `update ${expectedVersion}`);
      assert.equal((await transition(owner, lead.id, { expectedVersion, toStatus: "CONTACTED" })).status, 400, `transition ${expectedVersion}`);
      assert.equal((await assign(owner, lead.id, { expectedVersion, ownerMembershipId: repId })).status, 400, `assign ${expectedVersion}`);
      assert.equal((await restore(owner, lead.id, expectedVersion)).status, 400, `restore ${expectedVersion}`);
    }
    for (const version of ["0", "abc", "-1", "2147483648", ""]) assert.equal((await archive(owner, lead.id, version)).status, 400, `archive ${version}`);
    // Bodies: missing required fields, unknown fields, wrong enum spellings.
    for (const body of [{ expectedVersion: 1 }, { toStatus: "CONTACTED" }, { expectedVersion: 1, toStatus: "contacted" }, { expectedVersion: 1, toStatus: "CONTACTED", note: "x" }]) {
      assert.equal((await transition(owner, lead.id, body)).status, 400, JSON.stringify(body));
    }
    for (const body of [{ expectedVersion: 1 }, { ownerMembershipId: repId }, { expectedVersion: 1, ownerMembershipId: "rae" }, { expectedVersion: 1, ownerMembershipId: repId, force: true }]) {
      assert.equal((await assign(owner, lead.id, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await assign(owner, lead.id, { expectedVersion: 1, ownerMembershipId: randomUUID() })).status, 400, "not a member");
    assert.equal((await call("POST", T.restore, { path: at(T.restore, lead.id), as: owner, body: { expectedVersion: 1, extra: 1 } })).status, 400);
    // Commands take no query parameters except archive's expectedVersion (D54); archive takes no body.
    assert.equal((await call("PATCH", T.lead, { path: `${at(T.lead, lead.id)}?force=1`, as: owner, body: { expectedVersion: 1, firstName: "Q" } })).status, 400);
    assert.equal((await call("DELETE", T.lead, { path: `${at(T.lead, lead.id)}?expectedVersion=1&force=1`, as: owner })).status, 400);
    assert.equal((await call("DELETE", T.lead, { path: `${at(T.lead, lead.id)}?expectedVersion=1`, as: owner, body: { reason: "x" } })).status, 400);
    assert.equal((await call("GET", T.lead, { path: `${at(T.lead, lead.id)}?x=1`, as: owner })).status, 400);
    // List bounds.
    for (const query of ["?limit=0", "?limit=101", "?limit=abc", "?page=0", "?page=10001", "?direction=up", "?cursor=abc", `?q=${"x".repeat(101)}`]) {
      assert.equal((await list(owner, query)).status, 400, query);
    }
    assert.equal((await list(owner, "?limit=100&page=10000")).body.data.length, 0, "far past the end is an empty page, not an error");
    // Nothing above changed the lead.
    const stored = (await get(owner, lead.id)).body.data;
    assert.deepEqual([stored.firstName, stored.version, stored.status, stored.archivedAt], ["Target", 1, "NEW", null]);
  });

  await t.test("Negative: unauthenticated, deactivated and non-member callers", async () => {
    const lead = (await create(owner, { firstName: "Guarded" })).body.data;
    assert.equal((await list(undefined)).status, 401);
    assert.equal((await get(undefined, lead.id)).status, 401);
    assert.equal((await create(undefined, { firstName: "Anon" })).status, 401);
    // A deactivated member's own requests look like a workspace they are not in (AC-TEN-017).
    assert.equal((await list(formerRep)).status, 404);
    assert.equal((await create(formerRep, { firstName: "Former" })).status, 404);
    const outsider = await user("Ola Outsider");
    assert.equal((await get(outsider, lead.id)).status, 404);
    assert.equal((await transition(outsider, lead.id, { expectedVersion: 1, toStatus: "CONTACTED" })).status, 404);
    assert.equal(await count("select count(*) from leads where first_name in ('Anon', 'Former')"), 0);
    assert.equal((await get(owner, lead.id)).body.data.version, 1);
  });

  await t.test("Edge: scope for Managers, and concurrent status and owner changes", async () => {
    // A Manager edits, moves and assigns a team member's lead, but another Rep's lead looks missing.
    const raes = (await create(rep, { firstName: "Team Lead" })).body.data;
    const ottos = (await create(otherRep, { firstName: "Outside Lead" })).body.data;
    assert.equal((await update(manager, raes.id, { expectedVersion: 1, lastName: "Edited" })).status, 200);
    assert.equal((await transition(manager, raes.id, { expectedVersion: 2, toStatus: "CONTACTED" })).status, 200);
    assert.equal((await update(manager, ottos.id, { expectedVersion: 1, lastName: "No" })).status, 404);
    assert.equal((await assign(manager, ottos.id, { expectedVersion: 1, ownerMembershipId: repId })).status, 404);
    assert.equal((await archive(manager, ottos.id, 1)).status, 404);
    // A Manager who hands a lead to someone outside their scope is refused, and the lead stays visible to them.
    assert.equal((await assign(manager, raes.id, { expectedVersion: 3, ownerMembershipId: otherRepId })).status, 403);
    // A transition and an assignment from the same version: exactly one wins.
    const [moved, handed] = await Promise.all([
      transition(owner, raes.id, { expectedVersion: 3, toStatus: "QUALIFIED" }),
      assign(adminUser, raes.id, { expectedVersion: 3, ownerMembershipId: managerId }),
    ]);
    assert.deepEqual([moved.status, handed.status].sort(), [200, 409]);
    const after = (await get(owner, raes.id)).body.data;
    assert.equal(after.version, 4);
    assert.ok(moved.status === 200 ? after.status === "QUALIFIED" && after.ownerMembershipId === repId : after.status === "CONTACTED" && after.ownerMembershipId === managerId);
    // Two disqualifications racing: one succeeds, the other sees a version conflict, never a second audit entry.
    const racing = await seed("NEW");
    const results = await Promise.all([1, 2].map(() => transition(owner, racing, { expectedVersion: 1, toStatus: "DISQUALIFIED", reason: "Race" })));
    assert.deepEqual(results.map((res) => res.status).sort(), [200, 409]);
    assert.equal((await audit(racing)).filter((entry) => entry.action === "lead.disqualified").length, 1);
    // Archive racing an edit from the same version: whichever commits first wins; the other gets 409 VERSION_CONFLICT.
    const pair = (await create(owner, { firstName: "Pair" })).body.data;
    const [archived, edited] = await Promise.all([archive(owner, pair.id, 1), update(adminUser, pair.id, { expectedVersion: 1, lastName: "B" })]);
    assert.ok(
      (archived.status === 204 && edited.status === 409) || (archived.status === 409 && edited.status === 200),
      `exactly one wins (archive ${archived.status}, edit ${edited.status})`,
    );
    assert.equal((archived.status === 409 ? archived : edited).body.error.code, "VERSION_CONFLICT");
    assert.equal((await get(owner, pair.id)).body.data.version, 2);
  });

  await t.test("AC-LEA-034 unsafe lead operations need CSRF proof and the configured Origin", async () => {
    const lead = (await create(owner, { firstName: "Csrf" })).body.data;
    const refusals = [{ headers: { "X-CSRF-Token": "" } }, { headers: { "X-CSRF-Token": "forged" } }, { headers: { Origin: "https://evil.example" } }];
    for (const options of refusals) {
      assert.equal((await create(owner, { firstName: "Should Not Exist" }, options)).status, 403);
      assert.equal((await update(owner, lead.id, { expectedVersion: 1, firstName: "Changed" }, options)).status, 403);
      assert.equal((await assign(owner, lead.id, { expectedVersion: 1, ownerMembershipId: repId }, options)).status, 403);
      assert.equal((await transition(owner, lead.id, { expectedVersion: 1, toStatus: "CONTACTED" }, options)).status, 403);
      assert.equal((await archive(owner, lead.id, 1, options)).status, 403);
      assert.equal((await restore(owner, lead.id, 1, options)).status, 403);
    }
    assert.equal(await count("select count(*) from leads where first_name = 'Should Not Exist'"), 0);
    const stored = (await get(owner, lead.id)).body.data;
    assert.deepEqual([stored.firstName, stored.version, stored.status, stored.ownerMembershipId, stored.archivedAt], ["Csrf", 1, "NEW", ownerId, null]);
  });

  await t.test("TC-LEA-004 RLS: the app role sees no lead without tenant context and cannot delete", async () => {
    assert.equal(Number((await appRole.query("select count(*) from leads")).rows[0].count), 0);
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
    assert.ok(Number((await appRole.query("select count(*) from leads")).rows[0].count) > 0);
    await assert.rejects(appRole.query("delete from leads"), (error) => error.code === "42501");
    await appRole.query("rollback");
  });
});
