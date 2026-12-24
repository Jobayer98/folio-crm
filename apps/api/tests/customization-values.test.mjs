import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  fields: `${W}/custom-fields`,
  field: `${W}/custom-fields/{fieldId}`,
  archive: `${W}/custom-fields/{fieldId}/archive`,
  restore: `${W}/custom-fields/{fieldId}/restore`,
  option: `${W}/option-sets/{setId}/options/{key}/archive`,
  companies: `${W}/companies`,
  company: `${W}/companies/{companyId}`,
  contacts: `${W}/contacts`,
  contact: `${W}/contacts/{contactId}`,
  leads: `${W}/leads`,
  lead: `${W}/leads/{leadId}`,
  convert: `${W}/leads/{leadId}/convert`,
  pipelines: `${W}/pipelines`,
  deals: `${W}/deals`,
  deal: `${W}/deals/{dealId}`,
};
const template = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// TC-CFG-004 owners store custom values through their commands. Covers AC-CFG-006, AC-CFG-007 and AC-CFG-008.
test("TC-CFG-004 custom values on leads, contacts, companies and deals", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_customization_values_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent(values[key]));

  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const ws = await workspace("Values Co", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);
  const at = (template, ids = {}) => path(template, { workspaceId: ws.id, ...ids });
  const field = async (body) => {
    const res = await call("POST", T.fields, { path: at(T.fields), as: owner, body: { required: false, ...body }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const audits = async (entityId, action) =>
    (await admin.query("select changes from audit_logs where entity_id = $1 and action = $2 order by occurred_at, id", [entityId, action])).rows.map((r) => r.changes);
  const count = async (table) => Number((await admin.query(`select count(*) from ${table} where workspace_id = $1`, [ws.id])).rows[0].count);
  const stored = async (table, id) => (await admin.query(`select custom_values from ${table} where id = $1`, [id])).rows[0].custom_values;

  const volume = await field({ entity: "COMPANY", key: "volume", label: "Monthly volume", type: "NUMBER", numberScale: 2 });
  const packaging = await field({ entity: "COMPANY", key: "packaging", label: "Packaging", type: "SELECT", options: [{ key: "BOX", label: "Box" }, { key: "BAG", label: "Bag" }] });
  const regions = await field({ entity: "COMPANY", key: "regions", label: "Regions", type: "MULTI_SELECT", options: [{ key: "NORTH", label: "North" }, { key: "SOUTH", label: "South" }] });
  await field({ entity: "COMPANY", key: "since", label: "Customer since", type: "DATE" });
  await field({ entity: "COMPANY", key: "notes", label: "Notes", type: "LONG_TEXT" });
  await field({ entity: "COMPANY", key: "vip", label: "VIP", type: "BOOLEAN" });
  await field({ entity: "COMPANY", key: "line", label: "Warehouse line", type: "PHONE" });
  const createCompany = (body, as = owner) => call("POST", T.companies, { path: at(T.companies), as, body });
  const updateCompany = (company, body, as = owner) =>
    call("PATCH", T.company, { path: at(T.company, { companyId: company.id }), as, body: { expectedVersion: company.version, ...body } });

  let acme;
  await t.test("values of several types are stored by field ID and shown by key; the audit lists keys only", async () => {
    const res = await createCompany({
      name: "Acme",
      customFields: { volume: "1250.50", packaging: "BOX", regions: ["NORTH", "SOUTH"], since: "2024-05-01", notes: "Line one\r\nline two", vip: true, line: "020 7946 0018" },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    acme = res.body.data;
    assert.deepEqual(acme.customFields, {
      volume: "1250.50",
      packaging: "BOX",
      regions: ["NORTH", "SOUTH"],
      since: "2024-05-01",
      notes: "Line one\nline two",
      vip: true,
      line: "+442079460018",
    });
    const raw = await stored("companies", acme.id);
    assert.equal(raw[volume.id], "1250.50", "stored under the field ID");
    assert.equal(raw.volume, undefined);
    const [created] = await audits(acme.id, "company.created");
    assert.deepEqual(created.customFields, ["line", "notes", "packaging", "regions", "since", "vip", "volume"]);
    assert.ok(!JSON.stringify(created).includes("1250.50"), "no value in the audit row");
    // Every read returns them: the record, the list and the filter query.
    const got = await call("GET", T.company, { path: at(T.company, { companyId: acme.id }), as: owner });
    assert.deepEqual(got.body.data.customFields, acme.customFields);
    const listed = await call("GET", T.companies, { path: at(T.companies), as: owner });
    assert.deepEqual(listed.body.data.find((c) => c.id === acme.id).customFields, acme.customFields);
    const plain = await createCompany({ name: "Plain Ltd" });
    assert.deepEqual(plain.body.data.customFields, {});
  });

  await t.test("AC-CFG-006 wrong types, bounds, unknown keys and 64 KiB are refused and nothing is stored", async () => {
    const before = await count("companies");
    const cases = [
      [{ volume: "1.234" }, "INVALID_INPUT", "customFields.volume"],
      [{ volume: 12, vip: "yes" }, "INVALID_INPUT", "customFields.vip"],
      [{ packaging: "CRATE" }, "INVALID_INPUT", "customFields.packaging"],
      [{ regions: ["NORTH", "NORTH"] }, "INVALID_INPUT", "customFields.regions"],
      [{ since: "1999-12-31" }, "INVALID_INPUT", "customFields.since"],
      [{ line: "12" }, "INVALID_INPUT", "customFields.line"],
      [{ notes: "x".repeat(10001) }, "INVALID_INPUT", "customFields.notes"],
      [{ nope: "x" }, "CUSTOM_FIELD_UNKNOWN", "customFields.nope"],
    ];
    for (const [customFields, code, key] of cases) {
      const res = await createCompany({ name: "Bad", customFields });
      assert.equal(res.status, 400, JSON.stringify(customFields));
      assert.equal(res.body.error.code, code);
      assert.ok(res.body.error.details[key], `${key} in ${JSON.stringify(res.body.error.details)}`);
    }
    assert.equal((await createCompany({ name: "Bad", customFields: ["volume"] })).status, 400);
    assert.equal((await createCompany({ name: "Bad", customFields: "x" })).status, 400);
    // 64 KiB together, over several long fields.
    const longs = [];
    for (let i = 0; i < 8; i += 1) longs.push(await field({ entity: "COMPANY", key: `long_${i}`, label: `Long ${i}`, type: "LONG_TEXT" }));
    const big = await createCompany({ name: "Big", customFields: Object.fromEntries(longs.map((f) => [f.key, "x".repeat(9000)])) });
    assert.equal(big.status, 400);
    assert.ok(big.body.error.details.customFields);
    assert.equal(await count("companies"), before, "nothing stored");
    // An update with a bad value changes nothing either.
    const bad = await updateCompany(acme, { name: "Acme Renamed", customFields: { volume: "x" } });
    assert.equal(bad.status, 400);
    const unchanged = await call("GET", T.company, { path: at(T.company, { companyId: acme.id }), as: owner });
    assert.equal(unchanged.body.data.name, "Acme");
    assert.equal(unchanged.body.data.version, acme.version);
  });

  await t.test("updates merge, null clears, unchanged values write nothing", async () => {
    const res = await updateCompany(acme, { customFields: { volume: "99", vip: null } });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.customFields.volume, "99");
    assert.equal(res.body.data.customFields.vip, undefined);
    assert.equal(res.body.data.customFields.packaging, "BOX", "untouched values stay");
    assert.deepEqual((await audits(acme.id, "company.updated")).at(-1), { customFields: ["vip", "volume"] });
    const same = await updateCompany(res.body.data, { customFields: { volume: "99" } });
    assert.equal(same.body.data.version, res.body.data.version);
    acme = res.body.data;
  });

  await t.test("AC-CFG-007 required on create and on clear; older records stay editable", async () => {
    // Plain Ltd was stored before the field became required.
    const plain = (await call("GET", T.companies, { path: `${at(T.companies)}?q=Plain`, as: owner })).body.data[0];
    const tier = await field({ entity: "COMPANY", key: "tier", label: "Tier", type: "TEXT", required: true });
    const missing = await createCompany({ name: "No tier" });
    assert.equal(missing.status, 400);
    assert.deepEqual(missing.body.error.details, { "customFields.tier": "Enter Tier." });
    const withTier = await createCompany({ name: "Tiered", customFields: { tier: "Gold" } });
    assert.equal(withTier.status, 201);
    const cleared = await updateCompany(withTier.body.data, { customFields: { tier: null } });
    assert.equal(cleared.status, 400);
    assert.ok(cleared.body.error.details["customFields.tier"]);
    const older = await updateCompany(plain, { industry: "Paper" });
    assert.equal(older.status, 200, "a record stored before the field became required is editable");
    const olderCustom = await updateCompany(older.body.data, { customFields: { volume: "5" } });
    assert.equal(olderCustom.status, 200);
    assert.equal((await call("PATCH", T.field, { path: at(T.field, { fieldId: tier.id }), as: owner, body: { expectedVersion: tier.version, required: false } })).status, 200);
  });

  await t.test("AC-CFG-008 archived fields keep their values read-only; restoring makes them editable", async () => {
    const archived = await call("POST", T.archive, { path: at(T.archive, { fieldId: packaging.id }), as: owner, body: { expectedVersion: packaging.version } });
    assert.equal(archived.status, 200);
    const shown = await call("GET", T.company, { path: at(T.company, { companyId: acme.id }), as: owner });
    assert.equal(shown.body.data.customFields.packaging, "BOX", "the value stays on the record");
    const write = await updateCompany(acme, { customFields: { packaging: "BAG" } });
    assert.equal(write.status, 400);
    assert.equal(write.body.error.code, "CUSTOM_FIELD_ARCHIVED");
    assert.ok(write.body.error.details["customFields.packaging"]);
    const other = await updateCompany(acme, { customFields: { volume: "100" } });
    assert.equal(other.status, 200, "other fields stay editable");
    assert.equal(other.body.data.customFields.packaging, "BOX");
    acme = other.body.data;
    const restored = await call("POST", T.restore, { path: at(T.restore, { fieldId: packaging.id }), as: owner, body: { expectedVersion: archived.body.data.version } });
    assert.equal(restored.status, 200);
    const again = await updateCompany(acme, { customFields: { packaging: "BAG" } });
    assert.equal(again.status, 200);
    acme = again.body.data;
  });

  await t.test("an option archived after it was chosen stays on the record but cannot be chosen anew", async () => {
    const archive = await call("POST", T.option, { path: at(T.option, { setId: regions.optionSetId, key: "SOUTH" }), as: owner, body: { expectedVersion: 1 } });
    assert.equal(archive.status, 200);
    const keep = await updateCompany(acme, { customFields: { regions: ["SOUTH", "NORTH"] } });
    assert.equal(keep.status, 200, "the record already holds SOUTH");
    acme = keep.body.data;
    const fresh = await createCompany({ name: "South Co", customFields: { regions: ["SOUTH"] } });
    assert.equal(fresh.status, 400);
    assert.ok(fresh.body.error.details["customFields.regions"]);
  });

  await t.test("contacts, leads and deals store values the same way, each with its own fields", async () => {
    await field({ entity: "CONTACT", key: "birthday", label: "Birthday", type: "DATE" });
    await field({ entity: "LEAD", key: "budget", label: "Budget", type: "MONEY" });
    await field({ entity: "LEAD", key: "site", label: "Site", type: "URL" });
    await field({ entity: "DEAL", key: "po_number", label: "PO number", type: "TEXT" });
    await field({ entity: "DEAL", key: "billing", label: "Billing email", type: "EMAIL" });

    const contact = await call("POST", T.contacts, { path: at(T.contacts), as: rep, body: { lastName: "Ng", email: "ng@example.com", customFields: { birthday: "2001-02-03" } } });
    assert.equal(contact.status, 201, JSON.stringify(contact.body));
    assert.deepEqual(contact.body.data.customFields, { birthday: "2001-02-03" });
    assert.equal((await call("POST", T.contacts, { path: at(T.contacts), as: rep, body: { lastName: "Ng", email: "ng2@example.com", customFields: { volume: "1" } } })).body.error.code, "CUSTOM_FIELD_UNKNOWN", "company fields are not contact fields");
    const contactUpdate = await call("PATCH", T.contact, { path: at(T.contact, { contactId: contact.body.data.id }), as: rep, body: { expectedVersion: 1, customFields: { birthday: null } } });
    assert.deepEqual(contactUpdate.body.data.customFields, {});
    assert.deepEqual((await audits(contact.body.data.id, "contact.updated"))[0], { customFields: ["birthday"] });

    const lead = await call("POST", T.leads, { path: at(T.leads), as: rep, body: { lastName: "Price", email: "price@example.com", companyName: "Price Co", customFields: { budget: "5000", site: "https://price.example" } } });
    assert.equal(lead.status, 201, JSON.stringify(lead.body));
    assert.deepEqual(lead.body.data.customFields, { budget: "5000", site: "https://price.example" });
    const leadBad = await call("PATCH", T.lead, { path: at(T.lead, { leadId: lead.body.data.id }), as: rep, body: { expectedVersion: 1, customFields: { site: "javascript:alert(1)" } } });
    assert.equal(leadBad.status, 400);
    assert.ok(leadBad.body.error.details["customFields.site"]);
    assert.deepEqual((await audits(lead.body.data.id, "lead.created"))[0].customFields, ["budget", "site"]);

    const pipeline = await call("POST", T.pipelines, { path: at(T.pipelines), as: owner, body: { name: "Sales", stages: template } });
    const stage = pipeline.body.data.stages.find((s) => s.name === "New");
    const deal = await call("POST", T.deals, {
      path: at(T.deals),
      as: owner,
      body: { title: "Fit-out", amount: "100", pipelineId: pipeline.body.data.id, stageId: stage.id, customFields: { po_number: " PO-7 ", billing: "ap@example.com" } },
    });
    assert.equal(deal.status, 201, JSON.stringify(deal.body));
    assert.deepEqual(deal.body.data.customFields, { po_number: "PO-7", billing: "ap@example.com" });
    const dealUpdate = await call("PATCH", T.deal, { path: at(T.deal, { dealId: deal.body.data.id }), as: owner, body: { expectedVersion: deal.body.data.version, customFields: { po_number: "PO-8" } } });
    assert.equal(dealUpdate.status, 200);
    assert.equal(dealUpdate.body.data.customFields.po_number, "PO-8");
    assert.deepEqual((await audits(deal.body.data.id, "deal.updated")).at(-1), { customFields: ["po_number"] });

    // Converting a lead creates a contact, company and deal without custom values, even when they have required fields.
    await field({ entity: "CONTACT", key: "consent", label: "Consent", type: "BOOLEAN", required: true });
    await field({ entity: "DEAL", key: "contract", label: "Contract", type: "TEXT", required: true });
    await admin.query("update leads set status = 'QUALIFIED' where id = $1", [lead.body.data.id]);
    const converted = await call("POST", T.convert, {
      path: at(T.convert, { leadId: lead.body.data.id }),
      as: rep,
      body: {
        contact: { mode: "create", fields: { lastName: "Price", email: "price@example.com" } },
        company: { mode: "create", fields: { name: "Price Co" } },
        deal: { title: "Price deal", amount: "10", pipelineId: pipeline.body.data.id, stageId: stage.id },
      },
      headers: { "Idempotency-Key": randomUUID() },
    });
    assert.equal(converted.status, 200, JSON.stringify(converted.body));
    const newContact = await call("GET", T.contact, { path: at(T.contact, { contactId: converted.body.data.contactId }), as: rep });
    assert.deepEqual(newContact.body.data.customFields, {});
  });
});
