import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { contactIdsForCompany } from "../dist/customers/public.js";
import { convertedLeadsFor } from "../dist/leads/public.js";
import { Database } from "../dist/platform/database.js";
import { dealIdsFor } from "../dist/sales/public.js";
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
  transition: `${W}/leads/{leadId}/transition`,
  convert: `${W}/leads/{leadId}/convert`,
};
const template = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString();

// TC-ENG-002 Integration: timeline composition per W11 (REQ-ENG-003, REQ-LEA-010), visibility of every item,
// deduplication and the 500-record bound (BR-ENG-022), against PostgreSQL and Redis. Every response is validated
// against the bundled contract (TC-ENG-007 for getTimeline). Also the TA-2 owner-side reads: Customers
// contactIdsForCompany, Sales dealIdsFor and Leads convertedLeadsFor.
test("TC-ENG-002 timelines composed per W11 against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_timeline_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const database = app.get(Database);
  const path = (tpl, values) => tpl.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const ws = await workspace("Timeline Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" }, { user: otherRep, role: "REP" },
  ]);
  const [ownerId, adminId, managerId, repId, otherRepId] = ws.memberships;
  // The Manager's team holds the Manager and Rae; Otto is outside it.
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }
  const stranger = await user("Sid Stranger");
  const elsewhere = await workspace("Elsewhere Ltd", [{ user: stranger, role: "OWNER" }]);
  const actors = {
    owner: { workspaceId: ws.id, membershipId: ownerId, userId: owner.id, role: "OWNER" },
    admin: { workspaceId: ws.id, membershipId: adminId, userId: adminUser.id, role: "ADMIN" },
    manager: { workspaceId: ws.id, membershipId: managerId, userId: manager.id, role: "MANAGER" },
    rep: { workspaceId: ws.id, membershipId: repId, userId: rep.id, role: "REP" },
    otherRep: { workspaceId: ws.id, membershipId: otherRepId, userId: otherRep.id, role: "REP" },
  };
  const read = (actor, fn) => database.run({ workspaceId: actor.workspaceId }, (tx) => fn(tx, actor));

  const at = (tpl, ids = {}, workspaceId = ws.id) => path(tpl, { workspaceId, ...ids });
  let serial = 0;
  const unique = (prefix) => `${prefix} ${++serial}`;
  const made = async (pending, status = 201) => {
    const res = await pending;
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const company = (ownerMembershipId, workspaceId = ws.id, as = owner) =>
    made(call("POST", T.companies, { path: at(T.companies, {}, workspaceId), as, body: { name: unique("Company"), ownerMembershipId } }));
  const contact = (ownerMembershipId, fields = {}) =>
    made(call("POST", T.contacts, { path: at(T.contacts), as: owner, body: { lastName: unique("Person"), email: `${randomUUID()}@example.test`, ownerMembershipId, ...fields } }));
  const pipeline = await made(call("POST", T.pipelines, { path: at(T.pipelines), as: owner, body: { name: "Sales", stages: template } }));
  const deal = (ownerMembershipId, fields = {}) =>
    made(call("POST", T.deals, {
      path: at(T.deals),
      as: owner,
      body: { title: unique("Deal"), amount: "100", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ownerMembershipId, ...fields },
    }));
  /** A Qualified lead owned by `ownerMembershipId`. */
  const qualifiedLead = async (ownerMembershipId) => {
    const created = await made(call("POST", T.leads, {
      path: at(T.leads),
      as: owner,
      body: { lastName: unique("Lead"), companyName: unique("Firm"), email: `${randomUUID()}@example.test`, ownerMembershipId },
    }));
    return made(call("POST", T.transition, { path: at(T.transition, { leadId: created.id }), as: owner, body: { expectedVersion: 1, toStatus: "QUALIFIED" } }), 200);
  };
  const convert = async (leadId, body) => {
    const res = await call("POST", T.convert, { path: at(T.convert, { leadId }), as: owner, body, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return (await admin.query("select converted_contact_id, converted_company_id, converted_deal_id from leads where id = $1", [leadId])).rows[0];
  };
  const everything = (lead) => ({
    contact: { mode: "create", fields: { lastName: lead.lastName, email: lead.email } },
    company: { mode: "create", fields: { name: lead.companyName } },
    deal: { title: unique("Converted deal"), amount: "500", pipelineId: pipeline.id, stageId: pipeline.stages[0].id },
  });

  const log = (as, target, overrides = {}) =>
    made(call("POST", T.activities, { path: at(T.activities), as, body: { type: "CALL", subject: unique("Call"), target, ...overrides } }));
  const timeline = (as, type, id, query = "", workspaceId = ws.id) =>
    call("GET", T.timeline, { path: `${at(T.timeline, {}, workspaceId)}?targetType=${type}&targetId=${id}${query}`, as });
  /** Every page of a timeline, `limit` at a time, with the flag of each page. */
  const allPages = async (as, type, id, limit = 100) => {
    const items = [];
    const flags = [];
    let cursor = null;
    let pages = 0;
    do {
      const res = await timeline(as, type, id, `&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.ok(res.body.data.length <= limit);
      items.push(...res.body.data);
      flags.push(res.body.relatedHistoryTruncated);
      cursor = res.body.nextCursor;
      pages += 1;
      assert.ok(pages < 100, "paging terminates");
    } while (cursor);
    return { items, flags, pages };
  };
  const ids = (items) => items.map((a) => a.id);
  const expectOrdered = (items) => {
    for (let i = 1; i < items.length; i += 1) {
      const [a, b] = [items[i - 1], items[i]];
      assert.ok(a.occurredAt > b.occurredAt || (a.occurredAt === b.occurredAt && a.id < b.id), `newest first, then by ID at ${i}`);
    }
  };
  const expectOnce = (items) => assert.equal(new Set(ids(items)).size, items.length, "each activity once");
  const expectInvalid = (res, field) => {
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error.code, "INVALID_INPUT");
    if (field) assert.ok(res.body.error.details?.[field], `${field}: ${JSON.stringify(res.body.error.details)}`);
  };
  /** Contacts of a company inserted directly (fixture volume), created one second apart from `start`. */
  const bulkContacts = async (companyId, ownerMembershipId, n, start) =>
    (
      await admin.query(
        `insert into contacts (workspace_id, last_name, email, company_id, owner_membership_id, created_at, updated_at)
         select $1::uuid, 'Bulk ' || g, $5::text || '-' || g || '@example.test', $2::uuid, $3::uuid, $4::timestamptz + g * interval '1 second', now()
         from generate_series(1, $6::int) g returning id`,
        [ws.id, companyId, ownerMembershipId, start, randomUUID(), n],
      )
    ).rows.map((r) => r.id);
  /** One note per contact, inserted directly, an hour ago. */
  const bulkNotes = async (contactIds, authorId = ownerId) =>
    (
      await admin.query(
        `insert into activities (workspace_id, type, subject, occurred_at, contact_id, author_membership_id)
         select $1::uuid, 'NOTE', 'Bulk note', now() - interval '1 hour', c, $3::uuid from unnest($2::uuid[]) c returning id`,
        [ws.id, contactIds, authorId],
      )
    ).rows.map((r) => r.id);

  await t.test("AC-ENG-008 a contact converted from a lead shows the lead's two activities once, marked as lead history", async () => {
    const lead = await qualifiedLead(repId);
    const leadCalls = [
      await log(rep, { type: "lead", id: lead.id }, { occurredAt: minutes(-120) }),
      await log(rep, { type: "lead", id: lead.id }, { occurredAt: minutes(-90) }),
    ];
    const produced = await convert(lead.id, everything(lead));
    const own = await log(rep, { type: "contact", id: produced.converted_contact_id }, { occurredAt: minutes(-10) });
    for (const viewer of [rep, manager, owner, adminUser]) {
      const res = await timeline(viewer, "contact", produced.converted_contact_id);
      assert.equal(res.status, 200);
      assert.deepEqual(ids(res.body.data), [own.id, leadCalls[1].id, leadCalls[0].id], "own and lead history, newest first");
      assert.deepEqual(res.body.data.map((a) => a.fromLead), [false, true, true], "lead history is marked");
      assert.deepEqual(res.body.data[1].target, { type: "lead", id: lead.id });
      assert.equal(res.body.relatedHistoryTruncated, false);
    }
    // On the lead's own timeline the same activities are its own, not lead history; the contact's are not there.
    const onLead = await timeline(rep, "lead", lead.id);
    assert.deepEqual(ids(onLead.body.data), [leadCalls[1].id, leadCalls[0].id]);
    assert.deepEqual(onLead.body.data.map((a) => a.fromLead), [false, false]);
    // Otto cannot see the contact at all.
    assert.equal((await timeline(otherRep, "contact", produced.converted_contact_id)).status, 404);
  });

  await t.test("REQ-LEA-010 a deal shows the lead it was converted from; a company does not (W11)", async () => {
    const lead = await qualifiedLead(repId);
    const leadNote = await log(rep, { type: "lead", id: lead.id }, { type: "NOTE", occurredAt: minutes(-60) });
    const produced = await convert(lead.id, everything(lead));
    const dealCall = await log(rep, { type: "deal", id: produced.converted_deal_id }, { occurredAt: minutes(-5) });
    const onDeal = await timeline(rep, "deal", produced.converted_deal_id);
    assert.deepEqual(ids(onDeal.body.data), [dealCall.id, leadNote.id]);
    assert.deepEqual(onDeal.body.data.map((a) => a.fromLead), [false, true]);
    // The company composes from its contacts and deals only, so it shows the deal's call but not the lead's note.
    const onCompany = await timeline(rep, "company", produced.converted_company_id);
    assert.deepEqual(ids(onCompany.body.data), [dealCall.id]);
    assert.deepEqual(onCompany.body.data.map((a) => a.fromLead), [false]);
  });

  await t.test("AC-ENG-008 converted lead history follows the lead's own visibility; leads converted into one contact all count", async () => {
    const shared = await contact(repId);
    // Owner converts Otto's lead into Rae's existing contact: Rae sees the contact but not Otto's lead.
    const ottoLead = await qualifiedLead(otherRepId);
    const ottoCall = await log(otherRep, { type: "lead", id: ottoLead.id }, { occurredAt: minutes(-50) });
    await convert(ottoLead.id, { contact: { mode: "reuse", id: shared.id }, company: { mode: "none" } });
    const raeLead = await qualifiedLead(repId);
    const raeCall = await log(rep, { type: "lead", id: raeLead.id }, { occurredAt: minutes(-40) });
    await convert(raeLead.id, { contact: { mode: "reuse", id: shared.id }, company: { mode: "none" } });
    const forRep = await timeline(rep, "contact", shared.id);
    assert.deepEqual(ids(forRep.body.data), [raeCall.id], "the hidden lead's history is absent");
    assert.ok(!JSON.stringify(forRep.body).includes(ottoLead.id), "nothing names the hidden lead");
    const forOwner = await timeline(owner, "contact", shared.id);
    assert.deepEqual(ids(forOwner.body.data), [raeCall.id, ottoCall.id]);
    assert.ok(forOwner.body.data.every((a) => a.fromLead));
    // A lead that was not converted adds nothing, even with the same email or name.
    await log(rep, { type: "lead", id: (await qualifiedLead(repId)).id });
    assert.deepEqual(ids((await timeline(owner, "contact", shared.id)).body.data), [raeCall.id, ottoCall.id]);
  });

  await t.test("AC-ENG-009 a company shows its own, its contacts' and its deals' visible activities, each once, newest first", async () => {
    const firm = await company(repId);
    const person = await contact(repId, { companyId: firm.id });
    const other = await contact(repId);
    // The contact is also on the company's deal: an activity on it is reachable by two paths and still shows once.
    const firmDeal = await deal(repId, { companyId: firm.id, contacts: [{ contactId: person.id, isPrimary: true }] });
    const dealOfContactOnly = await deal(repId, { contacts: [{ contactId: person.id, isPrimary: true }] });
    const expected = [
      await log(rep, { type: "company", id: firm.id }, { occurredAt: minutes(-30) }),
      await log(rep, { type: "contact", id: person.id }, { occurredAt: minutes(-10), type: "MEETING" }),
      await log(rep, { type: "deal", id: firmDeal.id }, { occurredAt: minutes(-20), type: "EMAIL" }),
    ];
    // Not related to the company: another contact, and a deal of its contact but not of the company.
    await log(rep, { type: "contact", id: other.id });
    await log(rep, { type: "deal", id: dealOfContactOnly.id });
    const res = await timeline(rep, "company", firm.id);
    assert.equal(res.status, 200);
    assert.deepEqual(ids(res.body.data), [expected[1].id, expected[2].id, expected[0].id]);
    assert.deepEqual(res.body.data.map((a) => a.target.type), ["contact", "deal", "company"]);
    assert.ok(res.body.data.every((a) => a.fromLead === false));
    expectOnce(res.body.data);
    // The contact's timeline is its own (it has no converted lead); W11 adds no deals to a contact.
    assert.deepEqual(ids((await timeline(rep, "contact", person.id)).body.data), [expected[1].id]);
  });

  await t.test("AC-ENG-010 a hidden, missing or other workspace's record's timeline is 404", async () => {
    const hidden = {
      company: (await company(otherRepId)).id,
      contact: (await contact(otherRepId)).id,
      deal: (await deal(otherRepId)).id,
      lead: (await qualifiedLead(otherRepId)).id,
    };
    for (const [type, id] of Object.entries(hidden)) {
      for (const viewer of [rep, manager]) {
        const res = await timeline(viewer, type, id);
        assert.equal(res.status, 404, `${type} for ${viewer === rep ? "Rep" : "Manager"}`);
        assert.equal(res.body.error.code, "NOT_FOUND");
      }
      assert.equal((await timeline(owner, type, id)).status, 200);
      assert.equal((await timeline(owner, type, randomUUID())).status, 404, `missing ${type}`);
    }
    const foreign = await company(elsewhere.memberships[0], elsewhere.id, stranger);
    assert.equal((await timeline(owner, "company", foreign.id)).status, 404, "another workspace's company");
    // The ID of one kind of record does not open another kind's timeline.
    assert.equal((await timeline(owner, "deal", hidden.company)).status, 404);
  });

  await t.test("AC-ENG-011 Rep, Manager and Owner each see only the related activities of records they can see", async () => {
    const firm = await company(repId);
    const raeContact = await contact(repId, { companyId: firm.id });
    const ottoContact = await contact(otherRepId, { companyId: firm.id });
    const maxDeal = await deal(managerId, { companyId: firm.id });
    const ottoDeal = await deal(otherRepId, { companyId: firm.id });
    const own = await log(rep, { type: "company", id: firm.id }, { occurredAt: minutes(-50) });
    const onRae = await log(rep, { type: "contact", id: raeContact.id }, { occurredAt: minutes(-40) });
    const onOttoContact = await log(otherRep, { type: "contact", id: ottoContact.id }, { occurredAt: minutes(-30) });
    const onMaxDeal = await log(manager, { type: "deal", id: maxDeal.id }, { occurredAt: minutes(-20) });
    const onOttoDeal = await log(otherRep, { type: "deal", id: ottoDeal.id }, { occurredAt: minutes(-10) });
    const forRep = await timeline(rep, "company", firm.id);
    assert.deepEqual(ids(forRep.body.data), [onRae.id, own.id], "a Rep: own records only");
    const forManager = await timeline(manager, "company", firm.id);
    assert.deepEqual(ids(forManager.body.data), [onMaxDeal.id, onRae.id, own.id], "a Manager: the team's records");
    for (const viewer of [owner, adminUser]) {
      const all = await timeline(viewer, "company", firm.id);
      assert.deepEqual(ids(all.body.data), [onOttoDeal.id, onMaxDeal.id, onOttoContact.id, onRae.id, own.id], "Owner and Admin: every record");
    }
    // Nothing in the Rep's answer reveals the hidden records or how many there are.
    const text = JSON.stringify(forRep.body);
    for (const hidden of [ottoContact.id, ottoDeal.id, maxDeal.id, onOttoContact.id, onOttoDeal.id, onMaxDeal.id]) {
      assert.ok(!text.includes(hidden), `the Rep's answer does not name ${hidden}`);
    }
    assert.deepEqual(Object.keys(forRep.body).sort(), ["data", "emails", "nextCursor", "relatedHistoryTruncated"]);
    assert.equal(forRep.body.relatedHistoryTruncated, false);
    assert.equal(forRep.body.nextCursor, null);
    // Losing sight of a related record removes its activities at once.
    await admin.query("update contacts set owner_membership_id = $2 where id = $1", [raeContact.id, otherRepId]);
    assert.deepEqual(ids((await timeline(rep, "company", firm.id)).body.data), [own.id]);
  });

  await t.test("BR-ENG-012 archived activities stay off composed timelines; archived related records still count", async () => {
    const firm = await company(repId);
    const person = await contact(repId, { companyId: firm.id });
    const kept = await log(rep, { type: "contact", id: person.id }, { occurredAt: minutes(-20) });
    const archived = await log(rep, { type: "contact", id: person.id }, { occurredAt: minutes(-10) });
    const lead = await qualifiedLead(repId);
    const archivedLeadCall = await log(rep, { type: "lead", id: lead.id });
    const produced = await convert(lead.id, everything(lead));
    for (const activity of [archived, archivedLeadCall]) {
      assert.equal((await call("DELETE", T.activity, { path: `${at(T.activity, { activityId: activity.id })}?expectedVersion=1`, as: owner })).status, 204);
    }
    assert.deepEqual(ids((await timeline(rep, "company", firm.id)).body.data), [kept.id]);
    assert.deepEqual(ids((await timeline(rep, "contact", produced.converted_contact_id)).body.data), []);
    // An archived contact is still the company's, and its history still shows.
    await admin.query("update contacts set archived_at = now() where id = $1", [person.id]);
    assert.deepEqual(ids((await timeline(rep, "company", firm.id)).body.data), [kept.id]);
  });

  await t.test("BR-ENG-023 a timeline contains activities and emails only", async () => {
    const firm = await company(repId);
    const res = await timeline(rep, "company", firm.id);
    assert.deepEqual(res.body, { data: [], emails: [], nextCursor: null, relatedHistoryTruncated: false });
  });

  await t.test("AC-ENG-012 at most 500 related records: 500 shows all with no notice, 501 and 600 set the notice", async () => {
    const firm = await company(ownerId);
    const own = await log(owner, { type: "company", id: firm.id });
    // 500 related records: one deal and 499 contacts, each with one activity.
    const firmDeal = await deal(ownerId, { companyId: firm.id });
    const dealNote = await log(owner, { type: "deal", id: firmDeal.id }, { occurredAt: minutes(-120) });
    const contacts = await bulkContacts(firm.id, ownerId, 499, "2026-01-01T00:00:00Z");
    const notes = await bulkNotes(contacts);
    const exactly = await allPages(owner, "company", firm.id);
    assert.equal(exactly.items.length, 501, "own + 500 related");
    expectOnce(exactly.items);
    expectOrdered(exactly.items);
    assert.ok(exactly.flags.every((flag) => flag === false), "exactly 500: no notice");
    // 501: one older contact more. Deals come first, then contacts newest first, so the oldest contact drops out.
    const [oldest] = await bulkContacts(firm.id, ownerId, 1, "2025-01-01T00:00:00Z");
    const [oldestNote] = await bulkNotes([oldest]);
    const over = await allPages(owner, "company", firm.id);
    assert.equal(over.items.length, 501, "still composed from 500");
    assert.ok(over.flags.every((flag) => flag === true), "501: the notice on every page");
    const shown = new Set(ids(over.items));
    assert.ok(!shown.has(oldestNote), "the record beyond the bound is not shown");
    for (const id of [own.id, dealNote.id, ...notes]) assert.ok(shown.has(id));
    // 600 related records.
    const more = await bulkContacts(firm.id, ownerId, 99, "2024-01-01T00:00:00Z");
    await bulkNotes(more);
    const many = await allPages(owner, "company", firm.id);
    assert.equal(many.items.length, 501, "600 related records compose from 500");
    expectOnce(many.items);
    assert.ok(many.items.some((a) => a.id === dealNote.id), "the deal comes before the contacts");
    assert.ok(many.flags.every((flag) => flag === true));
    // A Rep who sees the company but none of the 600 related records: no notice, nothing about them.
    await admin.query("update companies set owner_membership_id = $2 where id = $1", [firm.id, repId]);
    const forRep = await timeline(rep, "company", firm.id);
    assert.deepEqual(ids(forRep.body.data), [own.id]);
    assert.equal(forRep.body.relatedHistoryTruncated, false, "hidden records never count");
  });

  await t.test("AC-ENG-013 260 activities on a deal, paged 100 at a time, each once and in order, with ties", async () => {
    const target = await deal(repId);
    // Ties on occurred_at: groups of 10 share one instant, so the ID decides inside each group.
    const { rows } = await admin.query(
      `insert into activities (workspace_id, type, subject, occurred_at, deal_id, author_membership_id)
       select $1::uuid, 'NOTE', 'Note ' || g, timestamptz '2026-06-01T00:00:00Z' - (g / 10) * interval '1 minute', $2::uuid, $3::uuid
       from generate_series(1, 260) g returning id`,
      [ws.id, target.id, repId],
    );
    const paged = await allPages(rep, "deal", target.id, 100);
    assert.equal(paged.pages, 3);
    assert.equal(paged.items.length, 260);
    expectOnce(paged.items);
    expectOrdered(paged.items);
    assert.deepEqual(new Set(ids(paged.items)), new Set(rows.map((r) => r.id)));
  });

  await t.test("cursor pages across sources with ties: no gaps, no repeats, the same order as one page", async () => {
    const firm = await company(repId);
    const person = await contact(repId, { companyId: firm.id });
    const firmDeal = await deal(repId, { companyId: firm.id });
    const tie = minutes(-15);
    for (const target of [{ type: "company", id: firm.id }, { type: "contact", id: person.id }, { type: "deal", id: firmDeal.id }]) {
      for (let i = 0; i < 3; i += 1) await log(rep, target, { occurredAt: tie });
      await log(rep, target, { occurredAt: minutes(-60 - serial) });
    }
    const whole = await timeline(rep, "company", firm.id, "&limit=100");
    assert.equal(whole.body.data.length, 12);
    expectOrdered(whole.body.data);
    for (const limit of [1, 2, 5]) {
      const paged = await allPages(rep, "company", firm.id, limit);
      assert.deepEqual(ids(paged.items), ids(whole.body.data), `limit ${limit}`);
    }
    // A newer activity logged between pages does not shift the next page.
    const first = await timeline(rep, "company", firm.id, "&limit=4");
    await log(rep, { type: "contact", id: person.id });
    const second = await timeline(rep, "company", firm.id, `&limit=4&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    assert.deepEqual(ids([...first.body.data, ...second.body.data]), ids(whole.body.data).slice(0, 8));
  });

  await t.test("getTimeline: a cursor is bound to its workspace and record; bad queries are 400", async () => {
    const firm = await company(repId);
    const other = await company(repId);
    for (let i = 0; i < 3; i += 1) await log(rep, { type: "company", id: firm.id });
    const first = await timeline(rep, "company", firm.id, "&limit=1");
    const cursor = first.body.nextCursor;
    assert.ok(cursor);
    expectInvalid(await timeline(rep, "company", other.id, `&cursor=${encodeURIComponent(cursor)}`), "cursor");
    expectInvalid(await timeline(rep, "contact", firm.id, `&cursor=${encodeURIComponent(cursor)}`), "cursor");
    // The same cursor re-signed for another workspace, and a tampered sort value.
    const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    const forge = (changes) => Buffer.from(JSON.stringify({ ...decoded, ...changes })).toString("base64url");
    expectInvalid(await timeline(rep, "company", firm.id, `&cursor=${forge({ w: elsewhere.id })}`), "cursor");
    expectInvalid(await timeline(rep, "company", firm.id, `&cursor=${forge({ v: "2026-01-01'; drop table activities; --" })}`), "cursor");
    expectInvalid(await timeline(rep, "company", firm.id, `&cursor=${forge({ i: "not-a-uuid" })}`), "cursor");
    expectInvalid(await timeline(rep, "company", firm.id, "&cursor=tampered"), "cursor");
    expectInvalid(await timeline(rep, "company", firm.id, "&limit=0"), "limit");
    expectInvalid(await timeline(rep, "company", firm.id, "&limit=101"), "limit");
    expectInvalid(await timeline(rep, "task", firm.id), "targetType");
    expectInvalid(await timeline(rep, "company", "nope"), "targetId");
    // 100 is the largest page.
    assert.equal((await timeline(rep, "company", firm.id, "&limit=100")).status, 200);
  });

  await t.test("TA-2 contactIdsForCompany: visible contacts of the company only, newest first, at most limit", async () => {
    const firm = await company(ownerId);
    const raes = await bulkContacts(firm.id, repId, 3, "2026-02-01T00:00:00Z");
    const ottos = await bulkContacts(firm.id, otherRepId, 2, "2026-03-01T00:00:00Z");
    const unowned = await bulkContacts(firm.id, null, 1, "2026-04-01T00:00:00Z");
    await bulkContacts((await company(ownerId)).id, repId, 2, "2026-05-01T00:00:00Z");
    const newestFirst = (list) => [...list].reverse();
    assert.deepEqual(await read(actors.rep, (tx, a) => contactIdsForCompany(tx, a, firm.id, 10)), newestFirst(raes));
    assert.deepEqual(await read(actors.manager, (tx, a) => contactIdsForCompany(tx, a, firm.id, 10)), newestFirst(raes), "the team's, not Otto's");
    assert.deepEqual(await read(actors.otherRep, (tx, a) => contactIdsForCompany(tx, a, firm.id, 10)), newestFirst(ottos));
    assert.deepEqual(
      await read(actors.owner, (tx, a) => contactIdsForCompany(tx, a, firm.id, 10)),
      [...newestFirst(unowned), ...newestFirst(ottos), ...newestFirst(raes)],
    );
    assert.deepEqual(await read(actors.owner, (tx, a) => contactIdsForCompany(tx, a, firm.id, 2)), [unowned[0], ottos[1]], "at most limit");
    assert.deepEqual(await read(actors.owner, (tx, a) => contactIdsForCompany(tx, a, firm.id, 0)), []);
    assert.deepEqual(await read(actors.owner, (tx, a) => contactIdsForCompany(tx, a, randomUUID(), 10)), []);
    // Another workspace's company yields nothing, even for its Owner's IDs used here.
    const foreign = await company(elsewhere.memberships[0], elsewhere.id, stranger);
    assert.deepEqual(await read(actors.owner, (tx, a) => contactIdsForCompany(tx, a, foreign.id, 10)), []);
  });

  await t.test("TA-2 dealIdsFor: visible deals of the company or with the contact, each once, at most limit", async () => {
    const firm = await company(ownerId);
    const person = await contact(ownerId);
    const a = await deal(repId, { companyId: firm.id });
    const b = await deal(otherRepId, { companyId: firm.id, contacts: [{ contactId: person.id, isPrimary: true }] });
    const c = await deal(repId, { contacts: [{ contactId: person.id, isPrimary: true }] });
    await deal(repId);
    const of = (actor, relation, limit = 10) => read(actor, (tx, x) => dealIdsFor(tx, x, relation, limit));
    assert.deepEqual(await of(actors.owner, { companyId: firm.id }), [b.id, a.id]);
    assert.deepEqual(await of(actors.owner, { contactId: person.id }), [c.id, b.id]);
    assert.deepEqual(await of(actors.owner, { companyId: firm.id, contactId: person.id }), [c.id, b.id, a.id], "either, once each");
    assert.deepEqual(await of(actors.rep, { companyId: firm.id, contactId: person.id }), [c.id, a.id]);
    assert.deepEqual(await of(actors.manager, { companyId: firm.id }), [a.id]);
    assert.deepEqual(await of(actors.otherRep, { contactId: person.id }), [b.id]);
    assert.deepEqual(await of(actors.owner, { companyId: firm.id, contactId: person.id }, 1), [c.id], "at most limit");
    assert.deepEqual(await of(actors.owner, {}), [], "no relation, no deals");
    assert.deepEqual(await of(actors.owner, { companyId: randomUUID() }), []);
  });

  await t.test("TA-2 convertedLeadsFor: visible converted leads that produced the contact, company or deal", async () => {
    const raeLead = await qualifiedLead(repId);
    const produced = await convert(raeLead.id, everything(raeLead));
    const ottoLead = await qualifiedLead(otherRepId);
    await convert(ottoLead.id, { contact: { mode: "reuse", id: produced.converted_contact_id }, company: { mode: "reuse", id: produced.converted_company_id } });
    const leadsFor = (actor, into, limit = 10) => read(actor, (tx, x) => convertedLeadsFor(tx, x, into, limit));
    assert.deepEqual(await leadsFor(actors.owner, { contactId: produced.converted_contact_id }), [ottoLead.id, raeLead.id], "newest conversion first");
    assert.deepEqual(await leadsFor(actors.owner, { companyId: produced.converted_company_id }), [ottoLead.id, raeLead.id]);
    assert.deepEqual(await leadsFor(actors.owner, { dealId: produced.converted_deal_id }), [raeLead.id]);
    assert.deepEqual(await leadsFor(actors.rep, { contactId: produced.converted_contact_id }), [raeLead.id]);
    assert.deepEqual(await leadsFor(actors.manager, { contactId: produced.converted_contact_id }), [raeLead.id]);
    assert.deepEqual(await leadsFor(actors.otherRep, { contactId: produced.converted_contact_id }), [ottoLead.id]);
    assert.deepEqual(await leadsFor(actors.owner, { contactId: produced.converted_contact_id }, 1), [ottoLead.id], "at most limit");
    assert.deepEqual(await leadsFor(actors.owner, { contactId: (await contact(ownerId)).id }), [], "no converted lead");
  });

  await t.test("RLS: the owner-side reads see nothing without the workspace's tenant context", async () => {
    assert.equal(Number((await appRole.query("select count(*) from contacts")).rows[0].count), 0);
    assert.equal(Number((await appRole.query("select count(*) from leads")).rows[0].count), 0);
    assert.equal(Number((await appRole.query("select count(*) from deals")).rows[0].count), 0);
  });
});
