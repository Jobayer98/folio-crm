import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { ErasurePurgers, EventConsumer, Participants } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  hook: "/api/v1/workspaces/{workspaceId}/integrations/connections/webhook",
  sources: "/api/v1/workspaces/{workspaceId}/capture-sources",
  mappings: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/mappings",
  activate: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/activate",
  pause: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/pause",
  submissions: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/submissions",
  history: "/api/v1/workspaces/{workspaceId}/leads/{leadId}/submissions",
  leads: "/api/v1/workspaces/{workspaceId}/leads",
};
const rules = [
  { from: "name", to: "fullName", transforms: [{ op: "trim" }, { op: "collapseSpaces" }] },
  { from: "contact.email", to: "email", transforms: [{ op: "trim" }, { op: "lowercase" }] },
  { from: "phone", to: "phone", transforms: [{ op: "phone" }] },
  { from: "utm.campaign", to: "attribution.utmCampaign" },
  { from: "sent", to: "submittedAt" },
];
const sign = (secret, timestamp, body) => `v1=${createHmac("sha256", Buffer.from(secret, "utf8")).update(`${timestamp}.${body}`).digest("hex")}`;

// TC-ACQ-004 (processing), TC-ACQ-005 (duplicates, capture history), TC-ACQ-007 (custom webhook end to end).
// Covers AC-ACQ-006 to AC-ACQ-012 and AC-ACQ-014.
test("TC-ACQ-004 deliveries become leads, once, with their submission", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_acquisition_processing_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const consumer = app.get(EventConsumer);
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const other = await user("Oscar Other");
  const leaving = await user("Lee Leaving");
  const ws = await workspace("Capture Co", [
    { user: owner, role: "OWNER" },
    { user: rep, role: "REP" },
    { user: other, role: "REP" },
    { user: leaving, role: "REP" },
  ]);
  const [ownerId, repId, , leavingId] = ws.memberships;
  await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);
  const at = (template, values = {}) => path(template, { workspaceId: ws.id, ...values });

  /** A custom webhook with an active source and the mapping above. */
  const setUp = async ({ defaultOwner = repId, ruleSet = rules } = {}) => {
    const hook = await call("POST", T.hook, { path: at(T.hook), as: owner, body: { displayName: `Form ${randomUUID().slice(0, 6)}` }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(hook.status, 201);
    const created = await call("POST", T.sources, {
      path: at(T.sources),
      as: owner,
      body: { connectionId: hook.body.data.connection.id, displayName: "Website form", leadSource: "WEBSITE", defaultOwnerMembershipId: defaultOwner },
      headers: { "Idempotency-Key": randomUUID() },
    });
    assert.equal(created.status, 201);
    const sourceId = created.body.data.id;
    assert.equal((await call("POST", T.mappings, { path: at(T.mappings, { sourceId }), as: owner, body: { expectedVersion: 1, rules: ruleSet } })).status, 201);
    const active = await call("POST", T.activate, { path: at(T.activate, { sourceId }), as: owner, body: { expectedVersion: 2 } });
    assert.equal(active.status, 200);
    return { connectionId: hook.body.data.connection.id, intakePath: hook.body.data.connection.intakePath, secret: hook.body.data.signingSecret, sourceId, version: active.body.data.version };
  };
  /** Sends a signed request, as the customer's system would. */
  const deliver = async (hook, payload, id = randomUUID()) => {
    const body = typeof payload === "string" ? payload : JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const res = await fetch(`${base}${hook.intakePath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Folio-Timestamp": timestamp, "Folio-Signature": sign(hook.secret, timestamp, body), "Folio-Delivery-Id": id },
      body,
    });
    assert.equal(res.status, 200);
    return id;
  };
  /** Runs what the worker runs: the ledger's processor, then Acquisition's handler. */
  const drain = async () => {
    for (const [type, handler] of [["platform.inbound-received", "platform.inbound-process"], ["integrations.delivery-received", "acquisition.lead-capture"]]) {
      const { rows } = await admin.query(
        `select o.id, o.workspace_id from outbox_events o where o.type = $1
           and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2)`,
        [type, handler],
      );
      for (const row of rows) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
    }
  };
  const ledger = async (externalId) =>
    (await admin.query("select status, error_code from inbound_deliveries where external_id = $1", [externalId])).rows[0];
  const submission = async (externalId) => (await admin.query("select * from lead_submissions where external_submission_id = $1", [externalId])).rows;
  const leadCount = async () => Number((await admin.query("select count(*) from leads where workspace_id = $1", [ws.id])).rows[0].count);
  const person = (overrides = {}) => ({ name: " Jo   Price ", contact: { email: " Jo.Price@Example.com " }, phone: "07911 123456", utm: { campaign: "spring" }, sent: "2026-12-20T10:00:00Z", ...overrides });

  const hook = await setUp();

  await t.test("AC-ACQ-006 TC-ACQ-007 a signed delivery creates one NEW lead with owner, source and attribution", async () => {
    const id = await deliver(hook, person());
    await drain();
    assert.deepEqual(await ledger(id), { status: "PROCESSED", error_code: null });
    const [row] = await submission(id);
    assert.equal(row.outcome, "CREATED");
    assert.equal(row.owner_applied, "DEFAULT_OWNER");
    assert.equal(row.mapping_version, 1);
    assert.deepEqual(row.attribution, { utmCampaign: "spring" });
    assert.equal(row.submitted_at.toISOString(), "2026-12-20T10:00:00.000Z");
    assert.deepEqual(row.duplicate_lead_ids, []);
    const { rows: [lead] } = await admin.query("select * from leads where id = $1", [row.lead_id]);
    assert.equal(lead.status, "NEW");
    assert.equal(lead.source, "WEBSITE");
    assert.equal(lead.owner_membership_id, repId);
    assert.equal(lead.first_name, "Jo");
    assert.equal(lead.last_name, "Price");
    assert.equal(lead.email, "jo.price@example.com");
    assert.equal(lead.phone, "+447911123456", "a local number read with the workspace's region");
    const { rows: [audit] } = await admin.query("select action, actor_type, actor_label from audit_logs where entity_id = $1", [lead.id]);
    assert.deepEqual([audit.action, audit.actor_type], ["lead.created", "INTEGRATION"]);
  });

  await t.test("AC-ACQ-008 the same submission again, repeated or concurrent, creates nothing more", async () => {
    const before = await leadCount();
    const id = randomUUID();
    await deliver(hook, person({ contact: { email: "once@example.com" } }), id);
    await deliver(hook, person({ contact: { email: "once@example.com" } }), id);
    assert.equal(Number((await admin.query("select count(*) from inbound_deliveries where external_id = $1", [id])).rows[0].count), 1, "stored once");
    // Two workers on the same event at once: one commits, the other finds the submission.
    await drain();
    const { rows: [event] } = await admin.query(
      "select o.id from outbox_events o where o.type = 'integrations.delivery-received' and o.payload->>'deliveryId' = (select id::text from inbound_deliveries where external_id = $1)",
      [id],
    );
    await admin.query("delete from processed_events where event_id = $1", [event.id]);
    await Promise.allSettled([
      consumer.consume({ eventId: event.id, handler: "acquisition.lead-capture", workspaceId: ws.id }),
      consumer.consume({ eventId: event.id, handler: "acquisition.lead-capture", workspaceId: ws.id }),
    ]);
    await drain();
    assert.equal(await leadCount(), before + 1);
    assert.equal((await submission(id)).length, 1);
  });

  await t.test("AC-ACQ-007 a delivery without a last name is rejected and keeps no submitted value", async () => {
    const before = await leadCount();
    const id = await deliver(hook, person({ name: "", contact: { email: "secret-person@example.com" } }));
    await drain();
    assert.deepEqual(await ledger(id), { status: "REJECTED", error_code: "LAST_NAME_MISSING" });
    const [row] = await submission(id);
    assert.equal(row.outcome, "REJECTED");
    assert.equal(row.rejection_code, "LAST_NAME_MISSING");
    assert.equal(row.rejection_field, "lastName");
    assert.equal(row.lead_id, null);
    assert.ok(!JSON.stringify(row).includes("secret-person"), "no submitted value is stored");
    assert.equal(await leadCount(), before);
  });

  // A body that is not a JSON object never reaches Acquisition: the intake answers it 404.
  await t.test("other rejections: bad email, bad phone, neither, a value that is not text", async () => {
    const cases = [
      [person({ contact: { email: "not-an-email" } }), "EMAIL_INVALID", "email"],
      [person({ contact: { email: "" }, phone: "12" }), "PHONE_INVALID", "phone"],
      [person({ contact: { email: "" }, phone: "" }), "EMAIL_OR_PHONE_MISSING", "emailOrPhone"],
      [person({ name: { first: "Jo" } }), "PATH_NOT_SCALAR", "fullName"],
    ];
    for (const [payload, code, field] of cases) {
      const id = await deliver(hook, payload);
      await drain();
      const [row] = await submission(id);
      assert.equal(row?.rejection_code, code, JSON.stringify(payload));
      assert.equal(row.rejection_field, field);
      assert.equal((await ledger(id)).error_code, code);
    }
  });

  await t.test("AC-ACQ-009 an inactive default owner leaves the lead unassigned and flags the source", async () => {
    const second = await setUp({ defaultOwner: leavingId });
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [leavingId]);
    const id = await deliver(second, person({ contact: { email: "orphan@example.com" } }));
    await drain();
    const [row] = await submission(id);
    assert.equal(row.outcome, "CREATED");
    assert.equal(row.owner_applied, "UNASSIGNED_INACTIVE_OWNER");
    assert.equal((await admin.query("select owner_membership_id from leads where id = $1", [row.lead_id])).rows[0].owner_membership_id, null);
    assert.equal((await admin.query("select attention_code from capture_sources where id = $1", [second.sourceId])).rows[0].attention_code, "ASSIGNEE_INACTIVE");
  });

  await t.test("AC-ACQ-012 a paused source, or none, creates nothing and says why on the ledger", async () => {
    const paused = await setUp();
    await call("POST", T.pause, { path: at(T.pause, { sourceId: paused.sourceId }), as: owner, body: { expectedVersion: paused.version } });
    const before = await leadCount();
    const id = await deliver(paused, person({ contact: { email: "paused@example.com" } }));
    await drain();
    assert.deepEqual(await ledger(id), { status: "REJECTED", error_code: "SOURCE_NOT_ACTIVE" });
    assert.equal((await submission(id)).length, 0);

    const bare = await call("POST", T.hook, { path: at(T.hook), as: owner, body: { displayName: "No source" }, headers: { "Idempotency-Key": randomUUID() } });
    const lonely = { intakePath: bare.body.data.connection.intakePath, secret: bare.body.data.signingSecret };
    const id2 = await deliver(lonely, person());
    await drain();
    assert.deepEqual(await ledger(id2), { status: "REJECTED", error_code: "SOURCE_NOT_CONFIGURED" });
    assert.equal(await leadCount(), before);
  });

  await t.test("a connection that may not create leads records nothing on the source, so a replay can still succeed", async () => {
    const limited = await setUp();
    await admin.query("update integration_connections set ceiling = '{}' where id = $1", [limited.connectionId]);
    const id = await deliver(limited, person({ contact: { email: "limited@example.com" } }));
    await drain();
    assert.deepEqual(await ledger(id), { status: "REJECTED", error_code: "PERMISSION_MISSING" });
    assert.equal((await submission(id)).length, 0);
  });

  await t.test("AC-ACQ-010 AC-ACQ-011 duplicates are noted and shown only where visible; history needs the lead visible", async () => {
    const email = "known@example.com";
    const { rows: [known] } = await admin.query(
      "insert into leads (workspace_id, last_name, email, owner_membership_id) values ($1, 'Known', $2, $3) returning id",
      [ws.id, email, ownerId],
    );
    const { rows: [contact] } = await admin.query(
      "insert into contacts (workspace_id, last_name, email, owner_membership_id) values ($1, 'Contact', $2, $3) returning id",
      [ws.id, email, repId],
    );
    const id = await deliver(hook, person({ contact: { email }, phone: "" }));
    await drain();
    const [row] = await submission(id);
    assert.equal(row.outcome, "CREATED", "a match still creates a lead");
    assert.deepEqual(row.duplicate_lead_ids, [known.id]);
    assert.deepEqual(row.duplicate_contact_ids, [contact.id]);

    const history = (as) => call("GET", T.history, { path: at(T.history, { leadId: row.lead_id }), as });
    const forOwner = await history(owner);
    assert.equal(forOwner.status, 200);
    const [entry] = forOwner.body.data;
    assert.equal(entry.sourceName, "Website form");
    assert.equal(entry.providerName, "Custom webhook");
    assert.deepEqual(entry.attribution, { utmCampaign: "spring" });
    assert.deepEqual(entry.duplicateLeads.map((r) => r.id), [known.id]);
    assert.deepEqual(entry.duplicateContacts.map((r) => r.id), [contact.id]);
    const forRep = await history(rep);
    assert.equal(forRep.status, 200, "the rep owns the new lead");
    assert.deepEqual(forRep.body.data[0].duplicateLeads, [], "the Owner's lead is hidden from the rep");
    assert.deepEqual(forRep.body.data[0].duplicateContacts.map((r) => r.id), [contact.id]);
    assert.equal((await history(other)).status, 404, "a rep who cannot see the lead");
    assert.equal((await call("GET", T.history, { path: at(T.history, { leadId: randomUUID() }), as: owner })).status, 404);
    assert.deepEqual((await call("GET", T.history, { path: at(T.history, { leadId: known.id }), as: owner })).body.data, [], "a lead typed by hand");
    assert.equal((await call("GET", T.history, { path: `${at(T.history, { leadId: row.lead_id })}?x=1`, as: owner })).status, 400);
  });

  await t.test("listSourceSubmissions: newest first, by outcome, paged, names leads, Owners and Admins only", async () => {
    const list = (query = "", as = owner) => call("GET", T.submissions, { path: `${at(T.submissions, { sourceId: hook.sourceId })}${query}`, as });
    const all = await list();
    assert.equal(all.status, 200);
    assert.ok(all.body.data.length >= 8);
    const times = all.body.data.map((row) => row.receivedAt);
    assert.deepEqual([...times].sort().reverse(), times);
    const created = all.body.data.find((row) => row.outcome === "CREATED");
    assert.equal(created.leadName, "Jo Price");
    assert.ok(!JSON.stringify(all.body).includes("not-an-email"), "values never returned");
    const known = all.body.data.find((row) => row.duplicateCount > 0);
    assert.equal(known.duplicateCount, 2);
    const rejected = await list("?outcome=REJECTED");
    assert.ok(rejected.body.data.length >= 5 && rejected.body.data.every((row) => row.outcome === "REJECTED" && row.leadId === null));
    const first = await list("?limit=2");
    const second = await list(`?limit=2&cursor=${first.body.nextCursor}`);
    assert.notEqual(second.body.data[0].id, first.body.data[0].id);
    assert.equal((await list(`?outcome=CREATED&cursor=${first.body.nextCursor}`)).status, 400);
    for (const query of ["?outcome=MAYBE", "?limit=0", "?extra=1"]) assert.equal((await list(query)).status, 400, query);
    assert.equal((await list("", rep)).status, 403);
    assert.equal((await call("GET", T.submissions, { path: at(T.submissions, { sourceId: randomUUID() }), as: owner })).status, 404);
  });

  await t.test("MAPPING_REJECTS when more than half of the last 20 submissions were rejected", async () => {
    const noisy = await setUp({ defaultOwner: null });
    const attention = async () => (await admin.query("select attention_code from capture_sources where id = $1", [noisy.sourceId])).rows[0].attention_code;
    for (let i = 0; i < 10; i += 1) await deliver(noisy, person({ name: "" }));
    await drain();
    assert.equal(await attention(), null, "half is not more than half");
    await deliver(noisy, person({ name: "" }));
    await drain();
    assert.equal(await attention(), "MAPPING_REJECTS");
    for (let i = 0; i < 9; i += 1) await deliver(noisy, person({ contact: { email: `fine${i}@example.com` }, phone: "" }));
    await drain();
    assert.equal(await attention(), "MAPPING_REJECTS", "11 of the last 20 still rejected");
    await deliver(noisy, person({ contact: { email: "fine9@example.com" }, phone: "" }));
    await drain();
    assert.equal(await attention(), null, "cleared once 10 of the last 20 are rejected");
  });

  await t.test("submissions are written once: the app role cannot change or delete them", async () => {
    for (const statement of ["update lead_submissions set is_test = true", "delete from lead_submissions"]) {
      await appRole.query("begin");
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      await assert.rejects(appRole.query(statement), /permission denied/, statement);
      await appRole.query("rollback");
    }
  });

  await t.test("AC-ACQ-014 erasure removes the workspace's sources, mappings and submissions, before Integrations", async () => {
    const doomed = await workspace("Doomed Ltd", [{ user: owner, role: "OWNER" }]);
    const hookRes = await call("POST", T.hook, { path: path(T.hook, { workspaceId: doomed.id }), as: owner, body: { displayName: "Doomed form" }, headers: { "Idempotency-Key": randomUUID() } });
    const created = await call("POST", T.sources, {
      path: path(T.sources, { workspaceId: doomed.id }),
      as: owner,
      body: { connectionId: hookRes.body.data.connection.id, displayName: "Doomed", leadSource: "WEBSITE" },
      headers: { "Idempotency-Key": randomUUID() },
    });
    const sourceId = created.body.data.id;
    await call("POST", T.mappings, { path: path(T.mappings, { workspaceId: doomed.id, sourceId }), as: owner, body: { expectedVersion: 1, rules } });
    await call("POST", T.activate, { path: path(T.activate, { workspaceId: doomed.id, sourceId }), as: owner, body: { expectedVersion: 2 } });
    const doomedHook = { intakePath: hookRes.body.data.connection.intakePath, secret: hookRes.body.data.signingSecret };
    await deliver(doomedHook, person({ contact: { email: "doomed@example.com" } }));
    await deliver(doomedHook, person({ name: "" }));
    await drain();
    const participants = app.get(Participants);
    const purger = participants.find(ErasurePurgers, "acquisition.workspace");
    assert.ok(purger);
    assert.deepEqual(participants.find(ErasurePurgers, "integrations.workspace").after, ["acquisition.workspace", "communication.workspace", "calendar.workspace"]);
    const db = drizzle(admin);
    let removed = 0;
    for (let round = 0; round < 20; round += 1) {
      const batch = await db.transaction((tx) => purger.purge(tx, doomed.id, 2));
      assert.ok(batch <= 2);
      removed += batch;
      if (batch === 0) break;
    }
    assert.equal(removed, 2 + 1 + 1, "two submissions, one mapping, one source");
    for (const table of ["lead_submissions", "capture_field_mappings", "capture_sources"]) {
      assert.equal((await admin.query(`select count(*)::int as n from ${table} where workspace_id = $1`, [doomed.id])).rows[0].n, 0, table);
      assert.ok((await admin.query(`select count(*)::int as n from ${table} where workspace_id = $1`, [ws.id])).rows[0].n > 0, `${table} elsewhere kept`);
    }
  });
});
