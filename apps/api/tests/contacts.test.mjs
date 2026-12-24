import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  companies: "/api/v1/workspaces/{workspaceId}/companies",
  company: "/api/v1/workspaces/{workspaceId}/companies/{companyId}",
  contacts: "/api/v1/workspaces/{workspaceId}/contacts",
  contact: "/api/v1/workspaces/{workspaceId}/contacts/{contactId}",
  restore: "/api/v1/workspaces/{workspaceId}/contacts/{contactId}/restore",
};

// Integration against PostgreSQL and Redis. Every response is validated against the bundled contract by the
// client (TC-CUS-006). Covers TC-CUS-001 (create, edit, boundaries, normalization), TC-CUS-002 (email uniqueness and
// races), TC-CUS-003 (visibility, company links, reassignment), TC-CUS-004 (cross-tenant IDs, RLS with the app role)
// and TC-CUS-008 (audit and rollback) for contacts.
test("Contacts against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_contacts_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  const audit = async (contactId) =>
    (await admin.query("select action, changes, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at", [contactId])).rows;

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const formerRep = await user("Fern Former");
  const ws = await workspace("Contacts Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" }, { user: otherRep, role: "REP" }, { user: formerRep, role: "REP", status: "DEACTIVATED" },
  ]);
  const [, adminId, managerId, repId, otherRepId, formerId] = ws.memberships;
  // Max manages a team holding Rae and Fern (deactivated), not Otto.
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false], [formerId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }
  await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);

  const list = (as, query = "", workspaceId = ws.id) =>
    call("GET", T.contacts, { path: `${path(T.contacts, { workspaceId })}${query}`, as });
  /**
   * D62 minimum for fixtures: a last name, and a phone when the body gives neither email nor phone. Tests of the
   * rule itself use `createRaw`, which sends the body exactly as written.
   */
  const complete = (body) => ({
    lastName: "Person",
    ...(body.email === undefined && body.phone === undefined ? { phone: "+4930901820" } : {}),
    ...body,
  });
  const createRaw = (as, body, options = {}) => call("POST", T.contacts, { path: path(T.contacts, { workspaceId: ws.id }), as, body, ...options });
  const create = (as, body, options = {}) => createRaw(as, complete(body), options);
  const get = (as, contactId, workspaceId = ws.id) => call("GET", T.contact, { path: path(T.contact, { workspaceId, contactId }), as });
  const update = (as, contactId, body, options = {}) =>
    call("PATCH", T.contact, { path: path(T.contact, { workspaceId: ws.id, contactId }), as, body, ...options });
  const archive = (as, contactId, version, options = {}) =>
    call("DELETE", T.contact, { path: `${path(T.contact, { workspaceId: ws.id, contactId })}?expectedVersion=${version}`, as, ...options });
  const restore = (as, contactId, expectedVersion, options = {}) =>
    call("POST", T.restore, { path: path(T.restore, { workspaceId: ws.id, contactId }), as, body: { expectedVersion }, ...options });
  const createCompany = async (as, body) =>
    (await call("POST", T.companies, { path: path(T.companies, { workspaceId: ws.id }), as, body })).body.data;
  const archiveCompany = (as, company) =>
    call("DELETE", T.company, { path: `${path(T.company, { workspaceId: ws.id, companyId: company.id })}?expectedVersion=${company.version}`, as });
  const ids = (res) => res.body.data.map((contact) => contact.id);

  await t.test("AC-CUS-004 a Rep creates a contact: display email kept, normalized lowercase, owned by them, audited", async () => {
    const res = await create(rep, { firstName: "  Sam ", lastName: "Okafor", email: " Sam@Example.TEST ", jobTitle: " Head of Ops " });
    assert.equal(res.status, 201);
    const contact = res.body.data;
    assert.deepEqual(
      [contact.firstName, contact.lastName, contact.email, contact.jobTitle, contact.ownerMembershipId, contact.ownerName, contact.version],
      ["Sam", "Okafor", "Sam@Example.TEST", "Head of Ops", repId, "Rae Rep", 1],
    );
    assert.deepEqual(
      [contact.companyId, contact.companyName, contact.companyArchived, contact.companyRestricted, contact.archivedAt],
      [null, null, false, false, null],
    );
    const { rows: [stored] } = await admin.query("select email, normalized_email from contacts where id = $1", [contact.id]);
    assert.deepEqual([stored.email, stored.normalized_email], ["Sam@Example.TEST", "sam@example.test"]);
    const [entry] = await audit(contact.id);
    assert.deepEqual([entry.action, entry.actor_membership_id], ["contact.created", repId]);
    assert.deepEqual(entry.changes, {
      firstName: "Sam", lastName: "Okafor", email: "Sam@Example.TEST", jobTitle: "Head of Ops", ownerMembershipId: repId,
    });
  });

  await t.test("AC-CUS-003, BR-CUS-011 and D62 required fields: a last name, and an email or phone", async () => {
    // The minimum passes: last name plus email, plus phone, or plus both; the first name stays optional.
    for (const body of [{ lastName: "Okafor", email: "min1@example.test" }, { lastName: "Okafor", phone: "+4930901821" }, { lastName: "Okafor", email: "min2@example.test", phone: "+4930901822" }]) {
      const res = await createRaw(owner, body);
      assert.deepEqual([res.status, res.body.data.firstName], [201, null], JSON.stringify(body));
    }
    // Missing or blank last name: 400 under lastName, whatever else is given.
    for (const body of [{}, { firstName: "Sam", email: "a@example.test" }, { lastName: "", email: "a@example.test" }, { lastName: "   ", phone: "+4930901823" }, { lastName: null, email: "a@example.test" }, { lastName: 42, email: "a@example.test" }]) {
      const res = await createRaw(owner, body);
      assert.deepEqual([res.status, res.body.error.code, typeof res.body.error.details.lastName], [400, "INVALID_INPUT", "string"], JSON.stringify(body));
    }
    // Neither email nor phone (missing, blank, whitespace or null): 400 under emailOrPhone, naming the group.
    for (const body of [{ lastName: "Okafor" }, { lastName: "Okafor", email: " " }, { lastName: "Okafor", phone: "  " }, { lastName: "Okafor", email: null, phone: null }, { firstName: "Sam", lastName: "Okafor", jobTitle: "CEO" }]) {
      const res = await createRaw(owner, body);
      assert.deepEqual([res.status, res.body.error.details.emailOrPhone], [400, "Enter an email address or a phone number."], JSON.stringify(body));
    }
    // An invalid phone does not count as a contact method: the phone error is reported.
    assert.equal(typeof (await createRaw(owner, { lastName: "Okafor", phone: "12345", phoneRegion: "GB" })).body.error.details.phone, "string");
    assert.equal(await count("select count(*) from contacts where last_name = 'Okafor' and first_name is null and workspace_id = $1", [ws.id]), 3, "only the three valid ones");
    // Bounds: 200 code points pass (astral characters count once), 201 fail; control characters fail.
    assert.equal((await create(owner, { lastName: `${"é".repeat(199)}😀` })).status, 201, "200 code points");
    assert.equal((await create(owner, { firstName: `${"é".repeat(199)}😀` })).status, 201, "first name 200 code points");
    for (const body of [{ firstName: "x".repeat(201) }, { lastName: "x".repeat(201) }, { lastName: "bad\u0007" }, { firstName: "A", jobTitle: "x".repeat(201) }]) {
      assert.equal((await create(owner, body)).status, 400, JSON.stringify(body).slice(0, 40));
    }
    assert.equal((await create(owner, { firstName: "Extra", workspaceId: ws.id })).status, 400, "strict input");
    // The database backs the rule for anything that bypasses the API.
    await assert.rejects(
      admin.query("insert into contacts (workspace_id, first_name, last_name) values ($1, null, null)", [ws.id]),
      (error) => error.code === "23514",
    );
    // Edits: the last name can change but never be cleared; the last remaining email or phone cannot be cleared.
    const solo = (await createRaw(owner, { firstName: "Solo", lastName: "Contact", email: "solo@example.test" })).body.data;
    for (const body of [{ lastName: null }, { lastName: "" }, { lastName: "  " }]) {
      const res = await update(owner, solo.id, { expectedVersion: 1, ...body });
      assert.deepEqual([res.status, typeof res.body.error.details.lastName], [400, "string"], JSON.stringify(body));
    }
    const noMethod = await update(owner, solo.id, { expectedVersion: 1, email: null });
    assert.deepEqual([noMethod.status, typeof noMethod.body.error.details.emailOrPhone], [400, "string"]);
    assert.equal((await update(owner, solo.id, { expectedVersion: 1, email: null, phone: null })).status, 400);
    const swapped = await update(owner, solo.id, { expectedVersion: 1, email: null, phone: "+4930901824" });
    assert.deepEqual([swapped.status, swapped.body.data.email, swapped.body.data.phone], [200, null, "+4930901824"]);
    assert.equal((await update(owner, solo.id, { expectedVersion: 2, firstName: null, lastName: "Renamed" })).body.data.lastName, "Renamed");
    assert.equal((await get(owner, solo.id)).body.data.version, 3, "refused edits changed nothing");
    // A contact created before D62 (no last name, no email or phone) is completed on its next edit; archiving,
    // reassigning and restoring it still work.
    const { rows: [legacy] } = await admin.query("insert into contacts (workspace_id, first_name, owner_membership_id) values ($1, 'Legacy', $2) returning id", [ws.id, repId]);
    const incomplete = await update(owner, legacy.id, { expectedVersion: 1, jobTitle: "Buyer" });
    assert.deepEqual([incomplete.status, typeof incomplete.body.error.details.lastName], [400, "string"]);
    assert.equal((await update(owner, legacy.id, { expectedVersion: 1, lastName: "Contact" })).body.error.details.emailOrPhone.length > 0, true);
    assert.equal((await update(owner, legacy.id, { expectedVersion: 1, ownerMembershipId: otherRepId })).status, 200, "reassign needs no fields");
    assert.equal((await archive(owner, legacy.id, 2)).status, 204);
    assert.equal((await restore(owner, legacy.id, 3)).status, 200);
    const completed = await update(owner, legacy.id, { expectedVersion: 4, lastName: "Contact", phone: "+4930901825" });
    assert.deepEqual([completed.status, completed.body.data.lastName], [200, "Contact"]);
  });

  await t.test("AC-CUS-005 phone: national input with region GB stored as E.164; no region and invalid input fail", async () => {
    const gb = await create(owner, { firstName: "Phone", phone: "020 7946 0018", phoneRegion: "GB" });
    assert.equal(gb.body.data.phone, "+442079460018");
    assert.equal((await create(owner, { firstName: "Default", phone: "020 7946 0018" })).body.data.phone, "+442079460018", "workspace default");
    assert.equal((await create(owner, { firstName: "Intl", phone: "+49 30 901820" })).body.data.phone, "+4930901820");
    await admin.query("update workspaces set default_phone_region = null where id = $1", [ws.id]);
    const noRegion = await create(owner, { firstName: "No Region", phone: "12345" });
    assert.deepEqual([noRegion.status, typeof noRegion.body.error.details.phone], [400, "string"]);
    await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);
    assert.equal((await create(owner, { firstName: "Bad", phone: "12345", phoneRegion: "GB" })).status, 400);
    for (const email of ["not-an-email", "a@", "@b.test", "a b@c.test", `${"a".repeat(250)}@b.test`]) {
      const res = await create(owner, { firstName: "Mail", email });
      assert.deepEqual([res.status, typeof res.body.error.details?.email], [400, "string"], email);
    }
  });

  await t.test("AC-CUS-008 and AC-CUS-009 email uniqueness: hidden conflicts say nothing; concurrent creates keep one", async () => {
    const hidden = (await create(otherRep, { firstName: "Hidden", lastName: "Person", email: "sam.hidden@example.test" })).body.data;
    const res = await create(rep, { firstName: "Copy", email: "SAM.HIDDEN@example.test" });
    assert.deepEqual([res.status, res.body.error.code], [409, "EMAIL_IN_USE"]);
    const body = JSON.stringify(res.body);
    for (const leak of [hidden.id, "Hidden", "Person", "Otto", otherRepId, "/contacts/"]) {
      assert.ok(!body.includes(leak), `the conflict reveals nothing: ${leak}`);
    }
    assert.deepEqual(Object.keys(res.body.error.details), ["email"]);
    const [first, second] = await Promise.all([
      create(owner, { firstName: "Race A", email: "race@example.test" }),
      create(adminUser, { firstName: "Race B", email: "RACE@example.test" }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [201, 409]);
    assert.equal(await count("select count(*) from contacts where normalized_email = 'race@example.test'"), 1);
    // Editing into a used address is refused the same way; contacts without email never conflict.
    const other = (await create(owner, { firstName: "Other" })).body.data;
    assert.equal((await update(owner, other.id, { expectedVersion: 1, email: "Race@Example.test" })).body.error.code, "EMAIL_IN_USE");
    assert.equal((await create(owner, { firstName: "No Mail" })).status, 201);
    assert.equal((await create(owner, { firstName: "No Mail Two" })).status, 201);
  });

  await t.test("AC-CUS-021 archive frees the email; restoring into a used email fails and the contact stays archived", async () => {
    const original = (await create(owner, { firstName: "First", email: "shared@example.test" })).body.data;
    assert.equal((await archive(owner, original.id, 1)).status, 204);
    const replacement = await create(owner, { firstName: "Second", email: "Shared@Example.test" });
    assert.equal(replacement.status, 201, "archiving frees the address (BR-CUS-017)");
    const res = await restore(owner, original.id, 2);
    assert.deepEqual([res.status, res.body.error.code], [409, "EMAIL_IN_USE"]);
    assert.ok(!JSON.stringify(res.body).includes(replacement.body.data.id));
    const stored = (await get(owner, original.id)).body.data;
    assert.deepEqual([typeof stored.archivedAt, stored.version], ["string", 2], "still archived, unchanged");
    assert.equal((await audit(original.id)).at(-1).action, "contact.archived", "no restore was audited");
  });

  await t.test("AC-CUS-010 a Rep never sees another Rep's contact: by ID, in lists or by owner filter", async () => {
    const otto = (await create(otherRep, { firstName: "Otto's", lastName: "Customer" })).body.data;
    const rae = (await create(rep, { firstName: "Rae's", lastName: "Customer" })).body.data;
    assert.equal((await get(rep, otto.id)).status, 404);
    assert.ok(!ids(await list(rep, "?limit=100&status=all")).includes(otto.id));
    assert.equal((await list(rep, `?owner=${otherRepId}`)).body.data.length, 0);
    assert.equal((await update(rep, otto.id, { expectedVersion: 1, jobTitle: "Taken" })).status, 404);
    assert.equal((await get(manager, rae.id)).status, 200, "a Manager sees their team member's contact");
    assert.equal((await get(manager, otto.id)).status, 404, "but not other members'");
    assert.equal((await get(owner, otto.id)).status, 200);
    // Unassigned contacts: Owner and Admin only.
    const orphan = (await create(owner, { firstName: "Orphan", ownerMembershipId: null })).body.data;
    for (const as of [manager, rep]) {
      assert.equal((await get(as, orphan.id)).status, 404);
      assert.equal((await list(as, "?owner=unassigned")).body.data.length, 0);
    }
    assert.ok(ids(await list(adminUser, "?owner=unassigned&limit=100")).includes(orphan.id));
  });

  await t.test("AC-CUS-011 to AC-CUS-013 and AC-CUS-020 company links: visible and active only; hidden shows as restricted", async () => {
    const raeCo = await createCompany(rep, { name: "Rae Holdings" });
    const ottoCo = await createCompany(otherRep, { name: "Otto Secret Ltd" });
    const linked = await create(rep, { firstName: "Linked", companyId: raeCo.id });
    assert.deepEqual(
      [linked.status, linked.body.data.companyId, linked.body.data.companyName, linked.body.data.companyRestricted],
      [201, raeCo.id, "Rae Holdings", false],
    );
    // A company the member cannot see (AC-CUS-012), another workspace's (AC-CUS-011) and a random ID all look missing.
    const stranger = await user("Sid Stranger");
    const other = await workspace("Elsewhere", [{ user: stranger, role: "OWNER" }]);
    const { rows: [foreign] } = await admin.query("insert into companies (workspace_id, name) values ($1, 'Foreign Ltd') returning id", [other.id]);
    for (const companyId of [ottoCo.id, foreign.id, randomUUID()]) {
      const res = await create(rep, { firstName: "Nope", companyId });
      assert.deepEqual([res.status, typeof res.body.error.details.companyId], [404, "string"], companyId);
      assert.equal((await update(rep, linked.body.data.id, { expectedVersion: 1, companyId })).status, 404);
    }
    assert.equal(await count("select count(*) from contacts where first_name = 'Nope'"), 0);
    assert.equal((await get(rep, linked.body.data.id)).body.data.version, 1, "nothing changed");
    // AC-CUS-013: a visible contact linked to a company the viewer cannot see names nothing about it.
    const ottoContactAtSecret = (await create(owner, { firstName: "Mixed", companyId: ottoCo.id, ownerMembershipId: repId })).body.data;
    const seen = await get(rep, ottoContactAtSecret.id);
    assert.deepEqual(
      [seen.body.data.companyId, seen.body.data.companyName, seen.body.data.companyArchived, seen.body.data.companyRestricted],
      [null, null, false, true],
    );
    assert.ok(!JSON.stringify(seen.body).includes(ottoCo.id) && !JSON.stringify(seen.body).includes("Otto Secret"));
    const inList = (await list(rep, "?limit=100")).body.data.find((contact) => contact.id === ottoContactAtSecret.id);
    assert.equal(inList.companyRestricted, true);
    assert.equal((await get(owner, ottoContactAtSecret.id)).body.data.companyName, "Otto Secret Ltd", "the Owner sees it");
    // Filtering by a hidden company shows nothing, even though a visible contact is linked to it.
    assert.equal((await list(rep, `?companyId=${ottoCo.id}`)).body.data.length, 0);
    // AC-CUS-020 and BR-CUS-016: an archived company keeps its links and shows as archived; new links are refused.
    const archivedCo = await createCompany(owner, { name: "Gone Ltd" });
    const kept = (await create(owner, { firstName: "Kept", companyId: archivedCo.id })).body.data;
    assert.equal((await archiveCompany(owner, archivedCo)).status, 204);
    const keptNow = (await get(owner, kept.id)).body.data;
    assert.deepEqual([keptNow.companyId, keptNow.companyName, keptNow.companyArchived], [archivedCo.id, "Gone Ltd", true]);
    const refused = await create(owner, { firstName: "Late", companyId: archivedCo.id });
    assert.deepEqual([refused.status, refused.body.error.code], [409, "COMPANY_ARCHIVED"]);
    const relink = await update(owner, linked.body.data.id, { expectedVersion: 1, companyId: archivedCo.id });
    assert.equal(relink.body.error.code, "COMPANY_ARCHIVED");
    // Editing other fields keeps an archived link; unlinking is allowed.
    assert.equal((await update(owner, kept.id, { expectedVersion: 1, jobTitle: "Still here" })).body.data.companyArchived, true);
    const unlinked = await update(owner, kept.id, { expectedVersion: 2, companyId: null });
    assert.deepEqual([unlinked.body.data.companyId, unlinked.body.data.companyArchived], [null, false]);
    assert.deepEqual((await audit(kept.id)).at(-1).changes, { companyId: { old: archivedCo.id, new: null } });
  });

  await t.test("AC-CUS-014 a company with five contacts of which the viewer sees two lists exactly two", async () => {
    const shared = await createCompany(owner, { name: "Five People Ltd", ownerMembershipId: repId });
    for (const [firstName, ownerMembershipId] of [["Vis1", repId], ["Vis2", repId], ["Hid1", otherRepId], ["Hid2", otherRepId], ["Hid3", null]]) {
      await create(owner, { firstName, companyId: shared.id, ownerMembershipId });
    }
    const res = await list(rep, `?companyId=${shared.id}&limit=100`);
    assert.deepEqual(res.body.data.map((contact) => contact.firstName).sort(), ["Vis1", "Vis2"]);
    assert.equal(res.body.total, 2, "the total counts only visible contacts, never five");
    assert.equal((await list(owner, `?companyId=${shared.id}`)).body.total, 5);
  });

  await t.test("AC-CUS-016 and AC-CUS-018 reassignment: Manager in scope only, never deactivated; Reps cannot", async () => {
    const contact = (await create(rep, { firstName: "Move", lastName: "Me" })).body.data;
    assert.equal((await update(rep, contact.id, { expectedVersion: 1, ownerMembershipId: managerId })).status, 403, "AC-CUS-018");
    assert.equal((await archive(rep, contact.id, 1)).status, 403, "AC-CUS-018");
    assert.equal((await update(manager, contact.id, { expectedVersion: 1, ownerMembershipId: otherRepId })).status, 403, "out of scope");
    assert.equal((await update(manager, contact.id, { expectedVersion: 1, ownerMembershipId: formerId })).status, 400, "deactivated");
    assert.equal((await update(manager, contact.id, { expectedVersion: 1, ownerMembershipId: null })).status, 403, "only Owner and Admin unassign");
    const moved = await update(manager, contact.id, { expectedVersion: 1, ownerMembershipId: managerId });
    assert.deepEqual([moved.status, moved.body.data.ownerMembershipId, moved.body.data.version], [200, managerId, 2]);
    const entry = (await audit(contact.id)).at(-1);
    assert.deepEqual([entry.action, entry.changes], ["contact.reassigned", { ownerMembershipId: { old: repId, new: managerId } }]);
    // Owner rules on create, as for companies (BR-CUS-015).
    assert.equal((await create(rep, { firstName: "Not Mine", ownerMembershipId: otherRepId })).status, 403);
    assert.equal((await create(manager, { firstName: "For Otto", ownerMembershipId: otherRepId })).status, 403);
    assert.equal((await create(adminUser, { firstName: "For Otto", ownerMembershipId: otherRepId })).status, 201);
    const orphan = (await create(adminUser, { firstName: "Self Claim", ownerMembershipId: null })).body.data;
    assert.equal((await update(adminUser, orphan.id, { expectedVersion: 1, ownerMembershipId: adminId })).status, 403);
    assert.equal((await update(adminUser, orphan.id, { expectedVersion: 1, ownerMembershipId: repId })).status, 200);
  });

  await t.test("AC-CUS-007 two edits from the same version: one wins, the other gets 409 and overwrites nothing", async () => {
    const contact = (await create(owner, { firstName: "Race" })).body.data;
    const [first, second] = await Promise.all([
      update(owner, contact.id, { expectedVersion: 1, lastName: "One" }),
      update(adminUser, contact.id, { expectedVersion: 1, lastName: "Two" }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    assert.equal((first.status === 409 ? first : second).body.error.code, "VERSION_CONFLICT");
    const winner = first.status === 200 ? first : second;
    const stored = (await get(owner, contact.id)).body.data;
    assert.deepEqual([stored.lastName, stored.version], [winner.body.data.lastName, 2]);
    const before = (await audit(contact.id)).length;
    const same = await update(owner, contact.id, { expectedVersion: 2, lastName: stored.lastName });
    assert.deepEqual([same.status, same.body.data.version, (await audit(contact.id)).length], [200, 2, before]);
    assert.equal((await update(owner, contact.id, { expectedVersion: 2 })).status, 400, "at least one change");
    const changed = await update(owner, contact.id, { expectedVersion: 2, email: "Race.Person@Example.test", phone: "+442079460018" });
    assert.deepEqual((await audit(contact.id)).at(-1).changes, {
      email: { old: null, new: "Race.Person@Example.test" },
      phone: { old: "+4930901820", new: "+442079460018" },
    });
    assert.equal(changed.body.data.version, 3);
  });

  await t.test("REQ-CUS-005 archive and restore: rights, version, default lists, direct links and edits", async () => {
    const contact = (await create(rep, { firstName: "Archive", lastName: "Me" })).body.data;
    assert.equal((await archive(manager, contact.id, 9)).body.error.code, "VERSION_CONFLICT");
    assert.equal((await archive(manager, contact.id, 1)).status, 204);
    assert.deepEqual((await audit(contact.id)).at(-1).changes, { archived: { old: false, new: true } });
    assert.ok(!ids(await list(owner, "?limit=100")).includes(contact.id), "hidden from default lists (BR-CUS-019)");
    assert.ok(ids(await list(owner, "?status=archived&limit=100")).includes(contact.id));
    const direct = await get(rep, contact.id);
    assert.deepEqual([direct.status, typeof direct.body.data.archivedAt], [200, "string"]);
    assert.equal((await archive(owner, contact.id, 2)).body.error.code, "ALREADY_ARCHIVED");
    assert.equal((await update(rep, contact.id, { expectedVersion: 2, jobTitle: "Archived but edited" })).status, 200, "BR-CUS-021");
    assert.equal((await restore(rep, contact.id, 3)).status, 403);
    const restored = await restore(manager, contact.id, 3);
    assert.deepEqual([restored.status, restored.body.data.archivedAt, restored.body.data.version], [200, null, 4]);
    assert.equal((await restore(manager, contact.id, 4)).body.error.code, "NOT_ARCHIVED");
    assert.equal((await audit(contact.id)).at(-1).action, "contact.restored");
    const extra = await call("DELETE", T.contact, {
      path: `${path(T.contact, { workspaceId: ws.id, contactId: contact.id })}?expectedVersion=4&force=1`,
      as: manager,
    });
    assert.equal(extra.status, 400, "archive accepts expectedVersion only (D54)");
  });

  await t.test("AC-CUS-024 and AC-CUS-025 lists: literal q, cursor pages over 260 contacts with ties, totals and errors", async () => {
    const paging = await workspace("Paging Co", [{ user: owner, role: "OWNER" }]);
    const ownerMembership = paging.memberships[0];
    // 260 contacts; 40 share one name, so the ID breaks ties across page boundaries.
    await admin.query(
      `insert into contacts (workspace_id, first_name, last_name, email, owner_membership_id)
       select $1, case when n <= 40 then 'Same' else 'Person' end, lpad(case when n <= 40 then '0' else n::text end, 3, '0'),
              'p' || n || '@paging.test', $2
       from generate_series(1, 260) as n`,
      [paging.id, ownerMembership],
    );
    await admin.query(
      "insert into contacts (workspace_id, first_name, email, owner_membership_id) values ($1, '100% Real', 'pct@x.test', $2), ($1, 'Under_score', 'under@x.test', $2), ($1, 'Back\\slash', null, $2)",
      [paging.id, ownerMembership],
    );
    const seen = [];
    let cursor = null;
    let pages = 0;
    const names = [];
    do {
      const res = await list(owner, `?limit=100&sort=name&q=paging.test${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, paging.id);
      assert.equal(res.status, 200);
      assert.equal(res.body.total, 260);
      seen.push(...ids(res));
      names.push(...res.body.data.map((contact) => `${contact.firstName} ${contact.lastName}`.toLowerCase()));
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor);
    assert.equal(pages, 3);
    assert.equal(new Set(seen).size, 260, "every contact exactly once");
    assert.deepEqual(names, [...names].sort(), "in name order");
    const literal = async (q) => (await list(owner, `?q=${encodeURIComponent(q)}`, paging.id)).body.data.map((c) => c.firstName);
    assert.deepEqual(await literal("%"), ["100% Real"], "% matches literally");
    assert.deepEqual(await literal("_"), ["Under_score"], "_ matches literally");
    assert.deepEqual(await literal("_a\\"), [], "the AC-CUS-024 pattern returns no rows");
    assert.deepEqual(await literal("k\\s"), ["Back\\slash"], "\\ matches literally");
    assert.equal((await list(owner, "?q=SAME%20000", paging.id)).body.total, 40, "full name, case-insensitive");
    // p10@ and p100@ to p109@: the email matches case-insensitively; no name contains "p10".
    assert.equal((await list(owner, "?q=P10", paging.id)).body.total, 11, "email");
    const numbered = await list(owner, "?page=2&limit=100&q=paging.test", paging.id);
    assert.deepEqual(ids(numbered), seen.slice(100, 200), "numbered pages match the cursor pages");
    const first = await list(owner, "?limit=2", paging.id);
    assert.equal((await list(owner, `?limit=2&sort=createdAt&cursor=${encodeURIComponent(first.body.nextCursor)}`, paging.id)).status, 400);
    assert.equal((await list(owner, `?limit=2&companyId=${randomUUID()}&cursor=${encodeURIComponent(first.body.nextCursor)}`, paging.id)).status, 400, "cursor bound to the company filter");
    for (const query of ["?limit=0", "?limit=101", "?sort=email", "?status=deleted", "?owner=me", "?q=", "?companyId=x", "?extra=1", `?page=2&cursor=${encodeURIComponent(first.body.nextCursor)}`]) {
      assert.equal((await list(owner, query, paging.id)).status, 400, query);
    }
  });

  await t.test("AC-CUS-030 a failure after the insert and before audit leaves no contact and no audit entry", async () => {
    await admin.query(`create function fail_contact_audit() returns trigger language plpgsql as $$
      begin raise exception 'injected failure'; end $$`);
    try {
      await admin.query(`create trigger fail_contact_audit before insert on audit_logs for each row
        when (new.action = 'contact.created') execute function fail_contact_audit()`);
      const before = await count("select count(*) from audit_logs where workspace_id = $1", [ws.id]);
      const res = await create(owner, { firstName: "Doomed", email: "doomed@example.test" });
      assert.equal(res.status, 503);
      assert.equal(await count("select count(*) from contacts where first_name = 'Doomed'"), 0);
      assert.equal(await count("select count(*) from audit_logs where workspace_id = $1", [ws.id]), before);
    } finally {
      await admin.query("drop trigger if exists fail_contact_audit on audit_logs; drop function fail_contact_audit()");
    }
    assert.equal((await create(owner, { firstName: "Doomed", email: "doomed@example.test" })).status, 201, "the email was never taken");
  });

  await t.test("AC-CUS-031 unsafe contact operations need CSRF proof and the configured Origin", async () => {
    const contact = (await create(owner, { firstName: "Csrf" })).body.data;
    const refusals = [{ headers: { "X-CSRF-Token": "" } }, { headers: { "X-CSRF-Token": "forged" } }, { headers: { Origin: "https://evil.example" } }];
    for (const options of refusals) {
      assert.equal((await create(owner, { firstName: "Should Not Exist" }, options)).status, 403);
      assert.equal((await update(owner, contact.id, { expectedVersion: 1, firstName: "Changed" }, options)).status, 403);
      assert.equal((await archive(owner, contact.id, 1, options)).status, 403);
      assert.equal((await restore(owner, contact.id, 1, options)).status, 403);
    }
    assert.equal(await count("select count(*) from contacts where first_name = 'Should Not Exist'"), 0);
    const stored = (await get(owner, contact.id)).body.data;
    assert.deepEqual([stored.firstName, stored.version, stored.archivedAt], ["Csrf", 1, null]);
  });

  await t.test("TC-CUS-004 cross-tenant IDs and RLS: the app role sees no contact without tenant context and cannot delete", async () => {
    const stranger = await user("Tia Tenant");
    const other = await workspace("Other Tenant", [{ user: stranger, role: "OWNER" }]);
    const { rows: [foreign] } = await admin.query("insert into contacts (workspace_id, first_name) values ($1, 'Foreign') returning id", [other.id]);
    assert.equal((await get(owner, foreign.id)).status, 404);
    assert.equal((await update(owner, foreign.id, { expectedVersion: 1, firstName: "Taken" })).status, 404);
    assert.equal((await archive(owner, foreign.id, 1)).status, 404);
    assert.equal((await get(owner, foreign.id, other.id)).status, 404, "a workspace the caller is not in looks missing");
    // The composite key refuses a cross-workspace company link even without the API (AC-CUS-011).
    const { rows: [ours] } = await admin.query("insert into companies (workspace_id, name) values ($1, 'Ours') returning id", [ws.id]);
    await assert.rejects(
      admin.query("insert into contacts (workspace_id, first_name, company_id) values ($1, 'Cross', $2)", [other.id, ours.id]),
      (error) => error.code === "23503",
    );
    assert.equal(Number((await appRole.query("select count(*) from contacts")).rows[0].count), 0);
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
    assert.ok(Number((await appRole.query("select count(*) from contacts")).rows[0].count) > 0);
    assert.equal(Number((await appRole.query("select count(*) from contacts where id = $1", [foreign.id])).rows[0].count), 0);
    await assert.rejects(appRole.query("delete from contacts"), (error) => error.code === "42501");
    await appRole.query("rollback");
  });
});
