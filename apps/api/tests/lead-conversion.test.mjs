import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  leads: `${W}/leads`,
  lead: `${W}/leads/{leadId}`,
  transition: `${W}/leads/{leadId}/transition`,
  assign: `${W}/leads/{leadId}/assign`,
  convert: `${W}/leads/{leadId}/convert`,
  restore: `${W}/leads/{leadId}/restore`,
  pipelines: `${W}/pipelines`,
  stage: `${W}/pipelines/{pipelineId}/stages/{stageId}`,
  contacts: `${W}/contacts`,
  contact: `${W}/contacts/{contactId}`,
  companies: `${W}/companies`,
  deal: `${W}/deals/{dealId}`,
};
const template = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Proposal", category: "OPEN", probability: 50 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// Integration against PostgreSQL and Redis; every response is validated against the bundled contract
// (TC-LEA-007). Covers TC-LEA-006 (conversion: atomicity with injected failures, concurrency on separate connections,
// idempotency, reuse rules, owner rules, currency lock: AC-LEA-019 to 030), the conversion parts of TC-LEA-004
// (AC-LEA-015) and TC-LEA-007 (AC-LEA-034), and Sales createDealForConversion (AC-SAL-032, 033 and the conversion part
// of 051).
test("Lead conversion against PostgreSQL and Redis", async (t) => {
  const { admin, user, workspace, count, cleanup } = await startStack(t, "folio_lead_conversion_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (tpl, values) => tpl.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const former = await user("Fern Former");
  const ws = await workspace("Convert Co", [
    { user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
    { user: otherRep, role: "REP" }, { user: former, role: "REP" },
  ]);
  const [, managerId, repId, otherRepId, formerId] = ws.memberships;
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
  /** A Qualified lead owned by `as`, made through the API: captured, then qualified. */
  const qualified = async (as = owner, fields = {}, workspaceId = ws.id) => {
    const created = await call("POST", T.leads, {
      path: at(T.leads, {}, workspaceId),
      as,
      body: { firstName: "Priya", lastName: unique("Shah"), companyName: "Shah Interiors", email: `${randomUUID()}@example.test`, ...fields },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const lead = created.body.data;
    const moved = await call("POST", T.transition, { path: at(T.transition, { leadId: lead.id }, workspaceId), as, body: { expectedVersion: 1, toStatus: "QUALIFIED" } });
    assert.equal(moved.status, 200);
    return moved.body.data;
  };
  const convert = (as, leadId, body, { key = randomUUID(), workspaceId = ws.id, headers = {} } = {}) =>
    call("POST", T.convert, { path: at(T.convert, { leadId }, workspaceId), as, body, headers: { "Idempotency-Key": key, ...headers } });
  /** "Create everything" from the lead's own values, as the dialog pre-fills it. */
  const everything = (lead, p = pipeline) => ({
    contact: { mode: "create", fields: { firstName: lead.firstName, lastName: lead.lastName, email: lead.email } },
    company: { mode: "create", fields: { name: lead.companyName } },
    deal: { title: `${lead.companyName} fit-out`, amount: "12500", pipelineId: p.id, stageId: p.stage("New").id },
  });
  const contactOnly = (lead) => ({ contact: { mode: "create", fields: { lastName: lead.lastName, email: lead.email } }, company: { mode: "none" } });
  const archive = (as, leadId, version) => call("DELETE", T.lead, { path: `${at(T.lead, { leadId })}?expectedVersion=${version}`, as });
  const restore = (as, leadId, expectedVersion) => call("POST", T.restore, { path: at(T.restore, { leadId }), as, body: { expectedVersion } });
  const leadRow = async (id) => (await admin.query("select * from leads where id = $1", [id])).rows[0];
  const audits = async (entityId) => (await admin.query("select action, changes from audit_logs where entity_id = $1 order by occurred_at, id", [entityId])).rows;
  const totals = async () => ({
    contacts: await count("select count(*) from contacts"),
    companies: await count("select count(*) from companies"),
    deals: await count("select count(*) from deals"),
    history: await count("select count(*) from deal_history"),
    audit: await count("select count(*) from audit_logs"),
    keys: await count("select count(*) from idempotency_keys"),
  });

  await t.test("AC-LEA-023 create contact, company and deal: owned by the lead's owner, linked, audited, lead Converted", async () => {
    // A Manager converts a lead owned by a Rep in their team: the records belong to the Rep (BR-LEA-017).
    const lead = await qualified(rep);
    const res = await convert(manager, lead.id, everything(lead));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { leadId, contactId, companyId, dealId } = res.body.data;
    assert.equal(leadId, lead.id);
    const contact = (await admin.query("select * from contacts where id = $1", [contactId])).rows[0];
    const company = (await admin.query("select * from companies where id = $1", [companyId])).rows[0];
    const deal = (await admin.query("select * from deals where id = $1", [dealId])).rows[0];
    assert.deepEqual([contact.owner_membership_id, company.owner_membership_id, deal.owner_membership_id], [repId, repId, repId]);
    assert.deepEqual([contact.first_name, contact.last_name, contact.email, contact.company_id], ["Priya", lead.lastName, lead.email, companyId], "WF-10 mapping; the new contact is linked to the company");
    assert.equal(company.name, "Shah Interiors");
    assert.deepEqual([deal.title, deal.amount, deal.stage_id, deal.company_id], ["Shah Interiors fit-out", "12500.00", pipeline.stage("New").id, companyId]);
    const links = (await admin.query("select contact_id, is_primary from deal_contacts where deal_id = $1", [dealId])).rows;
    assert.deepEqual(links, [{ contact_id: contactId, is_primary: true }], "the converted contact is the deal's primary contact");
    const history = (await admin.query("select sequence, kind, changed_by_membership_id from deal_history where deal_id = $1", [dealId])).rows;
    assert.deepEqual(history, [{ sequence: 1, kind: "CREATED", changed_by_membership_id: managerId }]);
    const stored = await leadRow(lead.id);
    assert.deepEqual(
      [stored.status, stored.converted_contact_id, stored.converted_company_id, stored.converted_deal_id, stored.version],
      ["CONVERTED", contactId, companyId, dealId, 3],
    );
    assert.ok(stored.converted_at);
    const converted = (await audits(lead.id)).at(-1);
    assert.equal(converted.action, "lead.converted");
    assert.deepEqual(converted.changes, { status: { old: "QUALIFIED", new: "CONVERTED" }, contactId, contactMode: "create", companyId, companyMode: "create", dealId });
    assert.deepEqual((await audits(contactId)).map((a) => a.action), ["contact.created"]);
    assert.deepEqual((await audits(companyId)).map((a) => a.action), ["company.created"]);
    assert.deepEqual((await audits(dealId)).map((a) => a.action), ["deal.created"]);
    // getLead returns the converted IDs; the deal is readable by the Rep who now owns it.
    const read = await call("GET", T.lead, { path: at(T.lead, { leadId: lead.id }), as: rep });
    assert.deepEqual([read.body.data.status, read.body.data.convertedDealId], ["CONVERTED", dealId]);
    assert.equal((await call("GET", T.deal, { path: at(T.deal, { dealId }), as: rep })).status, 200);
  });

  await t.test("AC-LEA-025 reuse contact and company: both unchanged; no company and no deal are optional", async () => {
    const existing = (await call("POST", T.contacts, { path: at(T.contacts), as: owner, body: { firstName: "Kept", lastName: "As Is", email: `${randomUUID()}@example.test`, jobTitle: "Buyer" } })).body.data;
    const firm = (await call("POST", T.companies, { path: at(T.companies), as: owner, body: { name: unique("Firm") } })).body.data;
    const before = (await admin.query("select * from contacts where id = $1", [existing.id])).rows[0];
    const companyBefore = (await admin.query("select * from companies where id = $1", [firm.id])).rows[0];
    const lead = await qualified(owner, { firstName: "Different", email: `${randomUUID()}@example.test` });
    const totalsBefore = await totals();
    const res = await convert(owner, lead.id, { contact: { mode: "reuse", id: existing.id }, company: { mode: "reuse", id: firm.id } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data, { leadId: lead.id, contactId: existing.id, companyId: firm.id, dealId: null });
    assert.deepEqual((await admin.query("select * from contacts where id = $1", [existing.id])).rows[0], before, "the reused contact is unchanged");
    assert.deepEqual((await admin.query("select * from companies where id = $1", [firm.id])).rows[0], companyBefore, "the reused company is unchanged");
    const after = await totals();
    assert.deepEqual([after.contacts, after.companies, after.deals], [totalsBefore.contacts, totalsBefore.companies, totalsBefore.deals], "nothing new is created");
    // Contact only: no company, no deal.
    const plain = await qualified();
    const only = await convert(owner, plain.id, contactOnly(plain));
    assert.equal(only.status, 200);
    assert.deepEqual([only.body.data.companyId, only.body.data.dealId], [null, null]);
  });

  await t.test("AC-LEA-020 the same key and body return the same IDs; another body with the key is 409", async () => {
    const lead = await qualified();
    const key = randomUUID();
    const first = await convert(owner, lead.id, everything(lead), { key });
    assert.equal(first.status, 200);
    const before = await totals();
    const again = await convert(owner, lead.id, everything(lead), { key });
    assert.equal(again.status, 200);
    assert.deepEqual(again.body.data, first.body.data);
    assert.deepEqual(await totals(), before, "nothing new exists, not even an audit entry");
    const other = await convert(owner, lead.id, { ...everything(lead), deal: undefined }, { key });
    assert.equal(other.status, 409);
    assert.equal(other.body.error.code, "IDEMPOTENCY_CONFLICT");
    // Another key on the converted lead: the lead is final.
    const fresh = await convert(owner, lead.id, everything(lead));
    assert.equal(fresh.body.error.code, "LEAD_FINAL");
    // Keys belong to the member: another member's same key is a new request (and finds the lead converted).
    assert.equal((await convert(manager, lead.id, everything(lead), { key })).status, 404, "the lead is outside the Manager's scope");
  });

  await t.test("AC-LEA-019 two conversions with different keys at once: exactly one succeeds, the other gets 409", async () => {
    for (let round = 0; round < 3; round++) {
      const lead = await qualified();
      const before = await totals();
      const results = await Promise.all([convert(owner, lead.id, everything(lead)), convert(owner, lead.id, contactOnly(lead))]);
      const statuses = results.map((r) => r.status).sort();
      assert.deepEqual(statuses, [200, 409], JSON.stringify(results.map((r) => r.body)));
      assert.equal(results.find((r) => r.status === 409).body.error.code, "LEAD_FINAL");
      const winner = results.find((r) => r.status === 200).body.data;
      assert.equal(await count("select count(*) from contacts") - before.contacts, 1, "one set of records");
      assert.equal((await leadRow(lead.id)).converted_contact_id, winner.contactId);
    }
  });

  await t.test("AC-LEA-021 AC-LEA-022 AC-LEA-015 hidden leads and records look missing and change nothing", async () => {
    const theirs = await qualified(otherRep);
    assert.equal((await convert(rep, theirs.id, everything(theirs))).status, 404, "a Rep cannot convert another Rep's lead");
    assert.equal((await convert(manager, theirs.id, everything(theirs))).status, 404, "outside the Manager's scope");
    const mine = await qualified(rep);
    const hiddenContact = (await call("POST", T.contacts, { path: at(T.contacts), as: otherRep, body: { lastName: "Hidden", email: `${randomUUID()}@example.test` } })).body.data;
    const hiddenCompany = (await call("POST", T.companies, { path: at(T.companies), as: otherRep, body: { name: unique("Hidden Co") } })).body.data;
    const before = await totals();
    const reuseHidden = await convert(rep, mine.id, { contact: { mode: "reuse", id: hiddenContact.id }, company: { mode: "none" } });
    assert.equal(reuseHidden.status, 404);
    assert.equal((await convert(rep, mine.id, { contact: { mode: "reuse", id: randomUUID() }, company: { mode: "none" } })).status, 404, "a missing contact looks the same");
    assert.equal((await convert(rep, mine.id, { ...contactOnly(mine), company: { mode: "reuse", id: hiddenCompany.id } })).status, 404);
    assert.deepEqual(await totals(), before, "nothing changes");
    assert.equal((await leadRow(mine.id)).status, "QUALIFIED");
    // Another workspace's lead.
    const boss = await user("Bea Boss");
    const other = await workspace("Other Co", [{ user: boss, role: "OWNER" }]);
    const foreign = await qualified(boss, {}, other.id);
    assert.equal((await convert(owner, foreign.id, contactOnly(foreign))).status, 404);
    assert.equal((await convert(boss, mine.id, contactOnly(mine), { workspaceId: other.id })).status, 404);
    assert.equal((await leadRow(foreign.id)).status, "QUALIFIED");
  });

  await t.test("Reuse needs an active record: archived contact or company is 409; a replay re-checks access", async () => {
    const gone = (await call("POST", T.contacts, { path: at(T.contacts), as: owner, body: { lastName: "Gone", email: `${randomUUID()}@example.test` } })).body.data;
    await admin.query("update contacts set archived_at = now() where id = $1", [gone.id]);
    const lead = await qualified();
    const res = await convert(owner, lead.id, { contact: { mode: "reuse", id: gone.id }, company: { mode: "none" } });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "CONTACT_ARCHIVED");
    const firm = (await call("POST", T.companies, { path: at(T.companies), as: owner, body: { name: unique("Closed Co") } })).body.data;
    await admin.query("update companies set archived_at = now() where id = $1", [firm.id]);
    assert.equal((await convert(owner, lead.id, { ...contactOnly(lead), company: { mode: "reuse", id: firm.id } })).body.error.code, "COMPANY_ARCHIVED");
    assert.equal((await leadRow(lead.id)).status, "QUALIFIED");
    // Platform §4: a stored result is returned only after the access re-check. The Rep converts, then loses the lead.
    const repLead = await qualified(rep);
    const key = randomUUID();
    assert.equal((await convert(rep, repLead.id, contactOnly(repLead), { key })).status, 200);
    await admin.query("update leads set owner_membership_id = $2 where id = $1", [repLead.id, otherRepId]);
    assert.equal((await convert(rep, repLead.id, contactOnly(repLead), { key })).status, 404);
  });

  await t.test("AC-LEA-026 a new contact with an email in use: 409 EMAIL_IN_USE without details; nothing is kept", async () => {
    const email = `${randomUUID()}@example.test`;
    await call("POST", T.contacts, { path: at(T.contacts), as: otherRep, body: { lastName: "Taken", email } });
    const lead = await qualified(rep, { email: email.toUpperCase() });
    const before = await totals();
    const res = await convert(rep, lead.id, everything(lead));
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "EMAIL_IN_USE");
    assert.equal(res.body.error.details, undefined, "nothing about the other contact");
    assert.doesNotMatch(JSON.stringify(res.body), /Taken/);
    assert.deepEqual(await totals(), before, "the company created first is rolled back too");
    assert.equal((await leadRow(lead.id)).status, "QUALIFIED");
  });

  await t.test("AC-LEA-027 an unassigned lead or an inactive owner: 400 OWNER_INACTIVE", async () => {
    const unassigned = await qualified(owner, { ownerMembershipId: null });
    const res = await convert(owner, unassigned.id, contactOnly(unassigned));
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, "OWNER_INACTIVE");
    const formerLead = await qualified(owner, { ownerMembershipId: formerId });
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [formerId]);
    const inactive = await convert(owner, formerLead.id, contactOnly(formerLead));
    assert.equal(inactive.status, 400);
    assert.equal(inactive.body.error.code, "OWNER_INACTIVE");
    assert.equal((await leadRow(formerLead.id)).status, "QUALIFIED");
  });

  await t.test("AC-LEA-028 only a Qualified lead converts: New and Contacted 409 LEAD_NOT_QUALIFIED; final leads LEAD_FINAL", async () => {
    const fresh = (await call("POST", T.leads, { path: at(T.leads), as: owner, body: { lastName: unique("New"), email: `${randomUUID()}@example.test` } })).body.data;
    assert.equal((await convert(owner, fresh.id, contactOnly(fresh))).body.error.code, "LEAD_NOT_QUALIFIED");
    const contacted = (await call("POST", T.transition, { path: at(T.transition, { leadId: fresh.id }), as: owner, body: { expectedVersion: 1, toStatus: "CONTACTED" } })).body.data;
    const res = await convert(owner, contacted.id, contactOnly(contacted));
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "LEAD_NOT_QUALIFIED");
    const dropped = await qualified();
    await call("POST", T.transition, { path: at(T.transition, { leadId: dropped.id }), as: owner, body: { expectedVersion: 2, toStatus: "DISQUALIFIED", reason: "No budget" } });
    assert.equal((await convert(owner, dropped.id, contactOnly(dropped))).body.error.code, "LEAD_FINAL");
  });

  await t.test("AC-LEA-035 an archived lead is 409 LEAD_ARCHIVED and nothing changes; after restore it converts", async () => {
    // Reps hold no leads.archive (Leads §I): the Rep's Manager archives and restores.
    const lead = await qualified(rep);
    assert.equal((await archive(rep, lead.id, 2)).status, 403);
    assert.equal((await archive(manager, lead.id, 2)).status, 204);
    const stored = await leadRow(lead.id);
    const before = await totals();
    for (const as of [rep, manager, owner]) {
      const res = await convert(as, lead.id, everything(lead));
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.error.code, "LEAD_ARCHIVED");
    }
    assert.deepEqual(await totals(), before, "no contact, company, deal, history, audit entry or idempotency key");
    assert.deepEqual(await leadRow(lead.id), stored, "the lead is unchanged: still Qualified, archived, same version");
    // Restoring keeps the status (archival is independent of it); conversion then succeeds.
    const restored = await restore(manager, lead.id, 3);
    assert.deepEqual([restored.status, restored.body.data.status, restored.body.data.archivedAt], [200, "QUALIFIED", null]);
    const res = await convert(rep, lead.id, everything(lead));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual((await audits(lead.id)).map((a) => a.action).slice(-3), ["lead.archived", "lead.restored", "lead.converted"]);
  });

  await t.test("AC-LEA-035 a converted lead archived and restored stays final; its produced IDs never change", async () => {
    const lead = await qualified();
    const key = randomUUID();
    const first = await convert(owner, lead.id, everything(lead), { key });
    assert.equal(first.status, 200);
    assert.equal((await archive(owner, lead.id, 3)).status, 204);
    const before = await totals();
    // While archived, a new key is refused with LEAD_ARCHIVED (checked first)...
    assert.equal((await convert(owner, lead.id, everything(lead))).body.error.code, "LEAD_ARCHIVED");
    // ...and a replay of the completed conversion returns the stored result and creates nothing (D65 point 7).
    const replay = await convert(owner, lead.id, everything(lead), { key });
    assert.deepEqual([replay.status, replay.body.data], [200, first.body.data]);
    assert.equal((await restore(owner, lead.id, 4)).body.data.status, "CONVERTED");
    const again = await convert(owner, lead.id, everything(lead));
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "LEAD_FINAL", "restoring never reopens a converted lead");
    const stored = await leadRow(lead.id);
    assert.deepEqual(
      [stored.status, stored.converted_contact_id, stored.converted_company_id, stored.converted_deal_id],
      ["CONVERTED", first.body.data.contactId, first.body.data.companyId, first.body.data.dealId],
    );
    const after = await totals();
    assert.deepEqual([after.contacts, after.companies, after.deals], [before.contacts, before.companies, before.deals], "no duplicate records");
    assert.equal(after.audit, before.audit + 1, "only lead.restored was audited");
  });

  await t.test("AC-LEA-035 archive and conversion at once: exactly one outcome is committed and audited", async () => {
    const seen = new Set();
    for (let round = 0; round < 6; round++) {
      const lead = await qualified();
      const before = await totals();
      // Alternate which request is sent first; the row lock decides, whichever order they arrive in.
      const sends = [() => archive(owner, lead.id, 2), () => convert(owner, lead.id, everything(lead))];
      const [archived, converted] = round % 2
        ? (await Promise.all([sends[1](), sends[0]()])).reverse()
        : await Promise.all(sends.map((send) => send()));
      const stored = await leadRow(lead.id);
      const actions = (await audits(lead.id)).map((a) => a.action);
      if (converted.status === 200) {
        // The conversion took the row lock first; the archive found a newer version.
        assert.deepEqual([archived.status, archived.body.error.code], [409, "VERSION_CONFLICT"]);
        assert.deepEqual([stored.status, stored.archived_at], ["CONVERTED", null]);
        assert.ok(actions.includes("lead.converted") && !actions.includes("lead.archived"));
        seen.add("converted");
      } else {
        assert.equal(archived.status, 204, JSON.stringify(archived.body));
        assert.deepEqual([converted.status, converted.body.error.code], [409, "LEAD_ARCHIVED"]);
        assert.equal(stored.status, "QUALIFIED");
        assert.ok(stored.archived_at);
        assert.equal(stored.converted_contact_id, null);
        assert.ok(actions.includes("lead.archived") && !actions.includes("lead.converted"));
        assert.equal(await count("select count(*) from contacts"), before.contacts, "no records were created");
        seen.add("archived");
      }
    }
    t.diagnostic(`outcomes seen: ${[...seen].join(", ")}`);
  });

  await t.test("AC-LEA-035 with the conversion queued first on the row lock, it wins and the archive gets VERSION_CONFLICT", async () => {
    // A separate connection holds the lead's row lock, so both requests queue behind it in a known order.
    const holder = new pg.Client({
      host: process.env.PGHOST, port: Number(process.env.PGPORT), database: "folio_lead_conversion_test",
      user: "folio_migrator", password: process.env.MIGRATION_PASSWORD,
    });
    await holder.connect();
    try {
      const lead = await qualified();
      // Requests blocked on a lock: pg_stat_activity hides other roles' sessions from this role, pg_locks does not. A row
      // lock waiter waits on the holder's transaction ID, a lock with no database, so the container's sessions count.
      const waiting = () => count("select count(distinct pid) from pg_locks where not granted");
      const until = async (n) => {
        for (let i = 0; i < 200 && (await waiting()) < n; i++) await new Promise((done) => setTimeout(done, 25));
        assert.equal(await waiting(), n, "the requests are queued on the lead row");
      };
      await holder.query("begin");
      await holder.query("select id from leads where id = $1 for update", [lead.id]);
      const converting = convert(owner, lead.id, everything(lead));
      await until(1);
      const archiving = archive(owner, lead.id, 2);
      await until(2);
      await holder.query("commit");
      const [converted, archived] = await Promise.all([converting, archiving]);
      assert.equal(converted.status, 200, JSON.stringify(converted.body));
      assert.deepEqual([archived.status, archived.body.error.code], [409, "VERSION_CONFLICT"]);
      const stored = await leadRow(lead.id);
      assert.deepEqual([stored.status, stored.archived_at], ["CONVERTED", null]);
      const actions = (await audits(lead.id)).map((a) => a.action);
      assert.ok(actions.includes("lead.converted") && !actions.includes("lead.archived"));
    } finally {
      await holder.query("rollback").catch(() => {});
      await holder.end();
    }
  });

  await t.test("AC-LEA-030 the Idempotency-Key header is required and checked; bodies are validated", async () => {
    const lead = await qualified();
    const missing = await call("POST", T.convert, { path: at(T.convert, { leadId: lead.id }), as: owner, body: contactOnly(lead) });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, "IDEMPOTENCY_KEY_REQUIRED");
    for (const key of ["", "x".repeat(65), "has space", "ünïcode"]) {
      const res = await call("POST", T.convert, { path: at(T.convert, { leadId: lead.id }), as: owner, body: contactOnly(lead), headers: { "Idempotency-Key": encodeURIComponent(key) === key ? key : "bad key" } });
      assert.equal(res.status, 400, JSON.stringify(key));
    }
    const bad = [
      [{ contact: { mode: "create" }, company: { mode: "none" } }, "contact.fields"],
      [{ contact: { mode: "reuse" }, company: { mode: "none" } }, "contact.id"],
      [{ contact: { mode: "reuse", id: randomUUID(), fields: { lastName: "X", email: "x@example.test" } }, company: { mode: "none" } }, "contact.fields"],
      [{ contact: { mode: "create", fields: { lastName: "No Method" } }, company: { mode: "none" } }, "contact.fields.emailOrPhone"],
      [{ contact: { mode: "create", fields: { email: "a@example.test" } }, company: { mode: "none" } }, "contact.fields.lastName"],
      [{ ...contactOnly(lead), company: { mode: "none", id: randomUUID() } }, "company.id"],
      [{ ...contactOnly(lead), company: { mode: "create" } }, "company.fields"],
      [{ ...contactOnly(lead), company: { mode: "create", fields: { name: "" } } }, "company.fields.name"],
      [{ ...contactOnly(lead), deal: { title: "T", amount: "1.234", pipelineId: pipeline.id, stageId: pipeline.stage("New").id } }, "deal.amount"],
      [{ ...contactOnly(lead), deal: { title: "", amount: "1", pipelineId: pipeline.id, stageId: pipeline.stage("New").id } }, "deal.title"],
      [{ ...contactOnly(lead), extra: true }, "body"],
      [{ contact: { mode: "merge" }, company: { mode: "none" } }, "contact.mode"],
      [{ company: { mode: "none" } }, "contact"],
    ];
    const before = await totals();
    for (const [body, field] of bad) {
      const res = await convert(owner, lead.id, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.ok(field in (res.body.error.details ?? {}), `${field} in ${JSON.stringify(res.body.error.details)}`);
    }
    assert.deepEqual(await totals(), before);
    assert.equal((await leadRow(lead.id)).status, "QUALIFIED");
  });

  await t.test("AC-SAL-033 AC-SAL-051 the deal stage follows createDeal: Lost, archived and foreign stages fail; nothing is kept", async () => {
    const lead = await qualified();
    // Setup first (it is audited): a second pipeline with an archived Open stage.
    const other = await newPipeline();
    const version = (await admin.query("select version from pipelines where id = $1", [other.id])).rows[0].version;
    assert.equal((await call("DELETE", T.stage, { path: `${at(T.stage, { pipelineId: other.id, stageId: other.stage("Proposal").id })}?expectedVersion=${version}`, as: owner })).status, 204);
    const before = await totals();
    const lost = await convert(owner, lead.id, { ...everything(lead), deal: { ...everything(lead).deal, stageId: pipeline.stage("Lost").id } });
    assert.equal(lost.status, 400);
    assert.equal(lost.body.error.code, "STAGE_NOT_OPEN");
    const foreign = await convert(owner, lead.id, { ...everything(lead), deal: { ...everything(lead).deal, stageId: other.stage("New").id } });
    assert.equal(foreign.body.error.code, "STAGE_NOT_IN_PIPELINE");
    const archived = await convert(owner, lead.id, everything(lead, { ...other, stage: () => other.stage("Proposal") }));
    assert.equal(archived.status, 400);
    assert.equal(archived.body.error.code, "STAGE_ARCHIVED");
    assert.deepEqual(await totals(), before, "no contact, company, deal, history, audit or key");
    assert.equal((await leadRow(lead.id)).status, "QUALIFIED");
  });

  await t.test("AC-LEA-024 a failure after the contact insert leaves no record, audit or key; the lead stays Qualified", async () => {
    await admin.query(`create function fail_contact() returns trigger language plpgsql as $$
      begin if new.last_name = 'Explodes' then raise exception 'injected failure'; end if; return new; end $$`);
    await admin.query("create trigger fail_contact after insert on contacts for each row execute function fail_contact()");
    try {
      const lead = await qualified(owner, { lastName: "Explodes" });
      const before = await totals();
      const res = await convert(owner, lead.id, everything(lead));
      assert.ok(res.status >= 500, `got ${res.status}`);
      assert.deepEqual(await totals(), before);
      const stored = await leadRow(lead.id);
      assert.deepEqual([stored.status, stored.converted_contact_id, stored.version], ["QUALIFIED", null, 2]);
    } finally {
      await admin.query("drop trigger fail_contact on contacts");
      await admin.query("drop function fail_contact()");
    }
  });

  await t.test("AC-LEA-029 AC-SAL-032 the first deal by conversion locks the currency; a later failure undoes the lock too", async () => {
    const boss = await user("Cal Chief");
    const fresh = await workspace("Fresh Co", [{ user: boss, role: "OWNER" }]);
    const p = await newPipeline(fresh.id, boss);
    const locked = async () => (await admin.query("select currency_locked_at from workspaces where id = $1", [fresh.id])).rows[0].currency_locked_at;
    // A failure after the deal and its history are written: the lead update is refused.
    await admin.query(`create function fail_convert() returns trigger language plpgsql as $$
      begin if new.status = 'CONVERTED' and new.last_name = 'Rollback' then raise exception 'injected failure'; end if; return new; end $$`);
    await admin.query("create trigger fail_convert before update on leads for each row execute function fail_convert()");
    try {
      const doomed = await qualified(boss, { lastName: "Rollback" }, fresh.id);
      const before = await totals();
      const res = await convert(boss, doomed.id, everything(doomed, p), { workspaceId: fresh.id });
      assert.ok(res.status >= 500, `got ${res.status}`);
      assert.deepEqual(await totals(), before, "no deal, history, contact, company, audit or key");
      assert.equal(await locked(), null, "no currency lock remains");
    } finally {
      await admin.query("drop trigger fail_convert on leads");
      await admin.query("drop function fail_convert()");
    }
    const lead = await qualified(boss, {}, fresh.id);
    const res = await convert(boss, lead.id, everything(lead, p), { workspaceId: fresh.id });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(await locked(), "the first deal locked the currency");
  });

  await t.test("AC-LEA-034 conversion needs CSRF proof and the configured Origin", async () => {
    const lead = await qualified();
    const before = await totals();
    for (const headers of [{ "X-CSRF-Token": "" }, { "X-CSRF-Token": "forged" }, { Origin: "https://evil.example" }]) {
      assert.equal((await convert(owner, lead.id, everything(lead), { headers })).status, 403);
    }
    assert.deepEqual(await totals(), before);
    assert.equal((await leadRow(lead.id)).status, "QUALIFIED");
  });
});
