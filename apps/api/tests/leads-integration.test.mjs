import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { duplicateContactIds } from "../dist/customers/public.js";
import { LeadInputInvalid, LeadPermissionMissing, createFromIntegration, duplicateLeadIds } from "../dist/leads/public.js";
import { Database, WorkRefused } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

// Leads §H and Customers §H additions for lead capture (D121): BR-LEA-016 for integrations, and the system duplicate
// lookups. Covered with AC-ACQ-006 and AC-ACQ-010, which Acquisition's own tests complete.
test("Leads createFromIntegration and the duplicate lookups", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_leads_integration_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const database = app.get(Database);

  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const gone = await user("Gil Gone");
  const ws = await workspace("Capture Co", [
    { user: owner, role: "OWNER" },
    { user: rep, role: "REP" },
    { user: gone, role: "REP", status: "DEACTIVATED" },
  ]);
  const [ownerId, repId, goneId] = ws.memberships;
  const other = await workspace("Other Ltd", [{ user: owner, role: "OWNER" }]);
  await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);

  const principal = (ceiling = ["leads.create", "leads.assign"], workspaceId = ws.id) => ({
    kind: "INTEGRATION",
    workspaceId,
    id: "8a1f5a8e-2f4b-4a52-9d1e-0c7f5b8d9e01",
    source: "CONNECTION",
    ceiling: new Set(ceiling),
    visibility: "NONE",
    label: "Website enquiry form",
  });
  const create = (input, ownerMembershipId = null, who = principal()) =>
    database.run({ workspaceId: who.workspaceId }, (tx) => createFromIntegration(tx, who, input, ownerMembershipId).then(({ leadId }) => leadId));
  const refused = (kind, field) => (error) => {
    assert.ok(error instanceof WorkRefused, "refusals leave the unit of work to the caller");
    assert.ok(error instanceof kind);
    if (field) assert.equal(error.field ?? error.permission, field);
    return true;
  };

  await t.test("creates a NEW lead with the source's owner, audited as the integration", async () => {
    const id = await create({ firstName: "Jo", lastName: "Price", email: "Jo.Price@Example.com", phone: "07911 123456", source: "ADVERTISING" }, repId);
    const [lead] = (await admin.query("select * from leads where id = $1", [id])).rows;
    assert.equal(lead.status, "NEW");
    assert.equal(lead.owner_membership_id, repId);
    assert.equal(lead.phone, "+447911123456", "a local number uses the workspace's default region");
    assert.equal(lead.source, "ADVERTISING");
    const [entry] = (await admin.query("select action, actor_type, actor_label, changes from audit_logs where entity_id = $1", [id])).rows;
    assert.equal(entry.action, "lead.created");
    assert.equal(entry.actor_type, "INTEGRATION");
    assert.equal(entry.actor_label, "Website enquiry form");
    assert.equal(entry.changes.ownerMembershipId, repId);
    // The owner sees it like any lead they own.
    const listed = await call("GET", "/api/v1/workspaces/{workspaceId}/leads", { path: `/api/v1/workspaces/${ws.id}/leads`, as: rep });
    assert.ok(listed.body.data.some((row) => row.id === id));
  });

  await t.test("without an owner it needs only leads.create; the integration never owns the lead", async () => {
    const id = await create({ lastName: "Unowned", email: "u@example.com" }, null, principal(["leads.create"]));
    assert.equal((await admin.query("select owner_membership_id from leads where id = $1", [id])).rows[0].owner_membership_id, null);
  });

  await t.test("refuses without leads.create, or an owner without leads.assign", async () => {
    await assert.rejects(create({ lastName: "X", email: "x@example.com" }, null, principal([])), refused(LeadPermissionMissing, "leads.create"));
    await assert.rejects(create({ lastName: "X", email: "x@example.com" }, repId, principal(["leads.create"])), refused(LeadPermissionMissing, "leads.assign"));
    // A ceiling holding a permission that is never delegable still cannot use it.
    await assert.rejects(create({ lastName: "X", email: "x@example.com" }, null, principal(["integrations.manage"])), refused(LeadPermissionMissing, "leads.create"));
  });

  await t.test("the createLead rules apply, each naming its field", async () => {
    const cases = [
      [{ email: "a@example.com" }, "lastName"],
      [{ lastName: "NoContact" }, "emailOrPhone"],
      [{ lastName: "Bad", email: "not-an-email" }, "email"],
      [{ lastName: "Bad", phone: "12" }, "phone"],
      [{ lastName: "x".repeat(201), email: "a@example.com" }, "lastName"],
      [{ lastName: "Bad", email: "a@example.com", source: "BILLBOARD" }, "source"],
      [{ lastName: "   ", email: "a@example.com" }, "lastName"],
      [{ lastName: "Blank", email: "  ", phone: "" }, "emailOrPhone"],
    ];
    for (const [input, field] of cases) {
      await assert.rejects(create(input), refused(LeadInputInvalid, field), JSON.stringify(input));
    }
    const before = Number((await admin.query("select count(*) from leads where workspace_id = $1", [ws.id])).rows[0].count);
    assert.equal(before, 2, "nothing was created by the refused cases");
  });

  await t.test("the owner must be an active member of this workspace", async () => {
    await assert.rejects(create({ lastName: "Gone", email: "g@example.com" }, goneId), refused(LeadInputInvalid, "ownerMembershipId"));
    await assert.rejects(create({ lastName: "Elsewhere", email: "e@example.com" }, other.memberships[0]), refused(LeadInputInvalid, "ownerMembershipId"));
  });

  const seedLead = async (workspaceId, fields) => {
    const { rows: [row] } = await admin.query(
      "insert into leads (workspace_id, last_name, email, phone, owner_membership_id, archived_at) values ($1, $2, $3, $4, $5, $6) returning id",
      [workspaceId, fields.lastName ?? "Seed", fields.email ?? null, fields.phone ?? null, fields.owner ?? null, fields.archived ? new Date() : null],
    );
    return row.id;
  };
  const seedContact = async (workspaceId, fields) => {
    const { rows: [row] } = await admin.query(
      "insert into contacts (workspace_id, last_name, email, phone, owner_membership_id, archived_at) values ($1, $2, $3, $4, $5, $6) returning id",
      [workspaceId, "Seed", fields.email ?? null, fields.phone ?? null, fields.owner ?? null, fields.archived ? new Date() : null],
    );
    return row.id;
  };
  const leadIds = (match, workspaceId = ws.id, limit) => database.run({ workspaceId }, (tx) => duplicateLeadIds(tx, workspaceId, match, limit));
  const contactIds = (match, workspaceId = ws.id, limit) => database.run({ workspaceId }, (tx) => duplicateContactIds(tx, workspaceId, match, limit));

  await t.test("duplicateLeadIds: email in any case or phone, active only, this workspace, regardless of visibility", async () => {
    const byEmail = await seedLead(ws.id, { email: "Dup@Example.com", owner: ownerId });
    const byPhone = await seedLead(ws.id, { phone: "+447700900999", owner: repId });
    await seedLead(ws.id, { email: "dup@example.com", archived: true });
    await seedLead(other.id, { email: "dup@example.com" });
    assert.deepEqual(await leadIds({ normalizedEmail: "dup@example.com" }), [byEmail]);
    assert.deepEqual(await leadIds({ normalizedEmail: "DUP@example.COM" }), [byEmail]);
    assert.deepEqual(await leadIds({ e164Phone: "+447700900999" }), [byPhone]);
    assert.deepEqual((await leadIds({ normalizedEmail: "dup@example.com", e164Phone: "+447700900999" })).sort(), [byEmail, byPhone].sort());
    assert.deepEqual(await leadIds({}), []);
    assert.deepEqual(await leadIds({ normalizedEmail: "nobody@example.com" }), []);
    for (let i = 0; i < 6; i += 1) await seedLead(ws.id, { email: "many@example.com" });
    assert.equal((await leadIds({ normalizedEmail: "many@example.com" })).length, 5, "at most 5");
    assert.equal((await leadIds({ normalizedEmail: "many@example.com" }, ws.id, 50)).length, 5, "a larger limit is capped");
    assert.equal((await leadIds({ normalizedEmail: "many@example.com" }, ws.id, 2)).length, 2);
  });

  await t.test("duplicateContactIds: the same rules for contacts", async () => {
    const byEmail = await seedContact(ws.id, { email: "Client@Example.com" });
    const byPhone = await seedContact(ws.id, { phone: "+447700900888" });
    await seedContact(ws.id, { email: "client@example.com", archived: true });
    await seedContact(other.id, { email: "client@example.com" });
    assert.deepEqual(await contactIds({ normalizedEmail: "client@example.com" }), [byEmail]);
    assert.deepEqual(await contactIds({ e164Phone: "+447700900888" }), [byPhone]);
    assert.deepEqual(await contactIds({}), []);
    // Active contacts' emails are unique, so a crowd shares a phone.
    for (let i = 0; i < 6; i += 1) await seedContact(ws.id, { phone: "+447911000111" });
    assert.equal((await contactIds({ e164Phone: "+447911000111" })).length, 5, "at most 5");
  });
});
