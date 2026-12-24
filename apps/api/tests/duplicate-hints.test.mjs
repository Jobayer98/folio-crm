import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  companies: "/api/v1/workspaces/{workspaceId}/companies",
  company: "/api/v1/workspaces/{workspaceId}/companies/{companyId}",
  companyRestore: "/api/v1/workspaces/{workspaceId}/companies/{companyId}/restore",
  companyHints: "/api/v1/workspaces/{workspaceId}/companies/duplicates",
  contacts: "/api/v1/workspaces/{workspaceId}/contacts",
  contact: "/api/v1/workspaces/{workspaceId}/contacts/{contactId}",
  contactRestore: "/api/v1/workspaces/{workspaceId}/contacts/{contactId}/restore",
  contactHints: "/api/v1/workspaces/{workspaceId}/contacts/duplicates",
  leads: "/api/v1/workspaces/{workspaceId}/leads",
  lead: "/api/v1/workspaces/{workspaceId}/leads/{leadId}",
  leadHints: "/api/v1/workspaces/{workspaceId}/leads/duplicates",
};

// Duplicate hints against PostgreSQL and Redis. Every response is validated against the bundled contract by
// the client (TC-CUS-006, TC-LEA-007). Covers TC-CUS-005 and TC-LEA-005 (hints filtered by scope, archived records
// excluded), AC-CUS-019, AC-CUS-022, AC-CUS-023, AC-LEA-004 and AC-LEA-016, the D63 company-name rule, the shared
// limit of 60 hint calls per minute per member (Customers §G, Leads §G), and the boundary and refusal cases.
test("Duplicate hints against PostgreSQL and Redis", async (t) => {
  const stack = await startStack(t, "folio_duplicate_hints_test");
  const { admin, user, workspace, count, redisCommand, cleanup, exec } = stack;
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const formerRep = await user("Fern Former");
  const outsider = await user("Una Outsider");
  const ws = await workspace("Hints Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" }, { user: otherRep, role: "REP" }, { user: formerRep, role: "REP", status: "DEACTIVATED" },
  ]);
  const [, , managerId, repId, otherRepId] = ws.memberships;
  // Max manages a team holding Rae, not Otto.
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }
  await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);
  // Olga also owns workspace B, which holds look-alike records that must never cross over.
  const other = await workspace("Other Co", [{ user: owner, role: "OWNER" }]);

  const hint = (as, template, query, { workspaceId = ws.id, raw } = {}) => {
    const text = raw ?? new URLSearchParams(query).toString();
    return call("GET", template, { path: `${path(template, { workspaceId })}${text ? `?${text}` : ""}`, as });
  };
  const contactHints = (as, query, options) => hint(as, T.contactHints, query, options);
  const companyHints = (as, query, options) => hint(as, T.companyHints, query, options);
  const leadHints = (as, query, options) => hint(as, T.leadHints, query, options);
  const ids = (res) => res.body.data.map((match) => match.id);
  const post = async (as, template, body, workspaceId = ws.id) => {
    const res = await call("POST", template, { path: path(template, { workspaceId }), as, body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const contact = (as, body, workspaceId) => post(as, T.contacts, { lastName: "Person", ...body }, workspaceId);
  const company = (as, body, workspaceId) => post(as, T.companies, body, workspaceId);
  const lead = (as, body, workspaceId) => post(as, T.leads, { lastName: "Lead", ...body }, workspaceId);
  const clearLimits = async () => {
    const keys = (await redisCommand("--scan", "--pattern", "duplicate-hints:*")).stdout.split(/\s+/).filter(Boolean);
    if (keys.length) await redisCommand("DEL", ...keys);
  };
  // Each subtest starts with fresh hint windows; the limit itself is tested on its own below.
  t.beforeEach(clearLimits);

  await t.test("AC-CUS-022 a national-format phone with its region matches the stored E.164 contact", async () => {
    const sam = await contact(owner, { firstName: "Sam", lastName: "Okafor", email: "sam@example.test", phone: "+442079460018", ownerMembershipId: repId });
    const cases = [
      [{ phone: "020 7946 0018", phoneRegion: "GB" }, ["phone"]],
      [{ phone: "020 7946 0018" }, ["phone"]], // the workspace default region (GB) reads it
      [{ phone: "+44 20 7946 0018" }, ["phone"]],
      [{ email: " SAM@Example.TEST " }, ["email"]], // case-insensitive, trimmed (D03)
      [{ email: "sam@example.test", phone: "02079460018", phoneRegion: "GB" }, ["email", "phone"]],
    ];
    for (const [query, matchedOn] of cases) {
      const res = await contactHints(rep, query);
      assert.equal(res.status, 200, JSON.stringify(query));
      assert.deepEqual(res.body.data, [{ id: sam.id, name: "Sam Okafor", companyName: null, matchedOn }], JSON.stringify(query));
    }
    // Input that cannot be read yet matches nothing rather than failing: hints run while typing.
    for (const query of [{ phone: "020 7946" }, { phone: "020 7946 0018", phoneRegion: "US" }, { phone: "abc" }, { email: "sam@" }, { email: "sam@example.tes" }]) {
      const res = await contactHints(rep, query);
      assert.deepEqual([res.status, res.body], [200, { data: [] }], JSON.stringify(query));
    }
    // excludeId keeps the contact being edited from matching itself.
    assert.deepEqual((await contactHints(rep, { email: "sam@example.test", excludeId: sam.id.toUpperCase() })).body, { data: [] });
  });

  await t.test("AC-CUS-023 matches the member cannot see are left out, and the answer looks like no match", async () => {
    const hidden = await contact(owner, { firstName: "Hidden", email: "hidden@example.test", phone: "+442079460019", ownerMembershipId: otherRepId });
    const unassigned = await contact(owner, { firstName: "Nobody", email: "nobody@example.test", ownerMembershipId: null });
    const nothing = await contactHints(rep, { email: "no-such-person@example.test" });
    for (const query of [{ email: "hidden@example.test" }, { phone: "+442079460019" }, { email: "HIDDEN@example.test", phone: "02079460019" }]) {
      const res = await contactHints(rep, query);
      assert.deepEqual([res.status, res.body], [nothing.status, nothing.body], `rep: ${JSON.stringify(query)}`);
      assert.deepEqual(Object.keys(res.body), ["data"], "no count or flag of any kind");
    }
    // A Manager sees their team (Rae's contacts) but not Otto's, nor unassigned ones.
    assert.deepEqual((await contactHints(manager, { email: "hidden@example.test" })).body, { data: [] });
    assert.deepEqual((await contactHints(manager, { email: "nobody@example.test" })).body, { data: [] });
    assert.equal((await contactHints(manager, { email: "sam@example.test" })).body.data.length, 1, "team member's contact");
    // Owner and Admin see everything, unassigned included.
    for (const as of [owner, adminUser]) {
      assert.deepEqual(ids(await contactHints(as, { email: "hidden@example.test" })), [hidden.id]);
      assert.deepEqual(ids(await contactHints(as, { email: "nobody@example.test" })), [unassigned.id]);
    }
    // Otto sees his own.
    assert.deepEqual(ids(await contactHints(otherRep, { phone: "02079460019" })), [hidden.id]);
  });

  await t.test("BR-CUS-020 a matching contact names its company only when the viewer can see the company", async () => {
    const ottoCompany = await company(otherRep, { name: "Otto Holdings" });
    // Olga links Rae's contact to Otto's company: Rae sees the contact, not the company.
    const linked = await contact(owner, { firstName: "Link", email: "link@example.test", companyId: ottoCompany.id, ownerMembershipId: repId });
    assert.deepEqual((await contactHints(rep, { email: "link@example.test" })).body.data, [
      { id: linked.id, name: "Link Person", companyName: null, matchedOn: ["email"] },
    ]);
    assert.equal((await contactHints(owner, { email: "link@example.test" })).body.data[0].companyName, "Otto Holdings");
  });

  await t.test("AC-CUS-019 archived companies and contacts are absent; linked contacts still show the company as archived", async () => {
    const northwind = await company(owner, { name: "Northwind Traders", domain: "northwind.example" });
    const linked = await contact(owner, { firstName: "Nora", email: "nora@northwind.example", companyId: northwind.id });
    assert.deepEqual(ids(await companyHints(owner, { name: "Northwind" })), [northwind.id]);
    const archived = await call("DELETE", T.company, { path: `${path(T.company, { workspaceId: ws.id, companyId: northwind.id })}?expectedVersion=1`, as: owner });
    assert.equal(archived.status, 204);
    assert.deepEqual((await companyHints(owner, { name: "Northwind", domain: "northwind.example" })).body, { data: [] });
    const list = await call("GET", T.companies, { path: path(T.companies, { workspaceId: ws.id }), as: owner });
    assert.ok(!ids(list).includes(northwind.id), "absent from the default company list");
    const shown = await call("GET", T.contact, { path: path(T.contact, { workspaceId: ws.id, contactId: linked.id }), as: owner });
    assert.deepEqual([shown.body.data.companyName, shown.body.data.companyArchived], ["Northwind Traders", true]);
    // The contact is still active, so it is still hinted, with its archived company named.
    assert.deepEqual((await contactHints(owner, { email: "nora@northwind.example" })).body.data[0].companyName, "Northwind Traders");
    // Restoring brings the company back into hints.
    await call("POST", T.companyRestore, { path: path(T.companyRestore, { workspaceId: ws.id, companyId: northwind.id }), as: owner, body: { expectedVersion: 2 } });
    assert.deepEqual(ids(await companyHints(owner, { domain: "northwind.example" })), [northwind.id]);
    // An archived contact is absent too, and returns after restore.
    await call("DELETE", T.contact, { path: `${path(T.contact, { workspaceId: ws.id, contactId: linked.id })}?expectedVersion=1`, as: owner });
    assert.deepEqual((await contactHints(owner, { email: "nora@northwind.example" })).body, { data: [] });
    await call("POST", T.contactRestore, { path: path(T.contactRestore, { workspaceId: ws.id, contactId: linked.id }), as: owner, body: { expectedVersion: 2 } });
    assert.deepEqual(ids(await contactHints(owner, { email: "nora@northwind.example" })), [linked.id]);
  });

  await t.test("D63 company hints: domain equal, or name starting with the typed name; exact first; at most five", async () => {
    const acme = await company(owner, { name: "Acme", domain: "acme.example" });
    const others = [];
    for (const suffix of ["Labs", "Supplies", "Studio", "Logistics", "Foods", "Hardware"]) others.push(await company(owner, { name: `Acme ${suffix}` }));
    const res = await companyHints(owner, { name: "acme" });
    assert.equal(res.body.data.length, 5, "at most five");
    assert.equal(res.body.data[0].id, acme.id, "the exact name comes first");
    assert.deepEqual(res.body.data[0], { id: acme.id, name: "Acme", domain: "acme.example", matchedOn: ["name"] });
    // Domain: equal after the stored normalization (lowercase, trailing dot dropped); both matches reported.
    assert.deepEqual((await companyHints(owner, { name: "ACME", domain: "ACME.example." })).body.data[0].matchedOn, ["name", "domain"]);
    assert.deepEqual(ids(await companyHints(owner, { domain: "acme.example" })), [acme.id]);
    // A domain only matches whole: no prefix or partial host.
    for (const domain of ["acme", "acme.ex", "www.acme.example", "https://acme.example"]) {
      assert.deepEqual((await companyHints(owner, { domain })).body, { data: [] }, domain);
    }
    // A name only matches at the start: "Labs" does not suggest "Acme Labs".
    assert.deepEqual((await companyHints(owner, { name: "Labs" })).body, { data: [] });
    // %, _ and \ match literally.
    const organic = await company(owner, { name: "100% Organic_Co" });
    assert.deepEqual(ids(await companyHints(owner, { name: "100%" })), [organic.id]);
    assert.deepEqual(ids(await companyHints(owner, { name: "100% Organic_" })), [organic.id]);
    for (const name of ["%", "_", "1_0", "100%%", "\\"]) assert.deepEqual((await companyHints(owner, { name })).body, { data: [] }, name);
    // excludeId keeps the edited company out; Reps see only their own companies.
    assert.ok(!ids(await companyHints(owner, { name: "Acme", excludeId: acme.id })).includes(acme.id));
    assert.deepEqual((await companyHints(rep, { name: "Acme" })).body, { data: [] }, "Rae owns none of them");
    const own = await company(rep, { name: "Acme Rae" });
    assert.deepEqual(ids(await companyHints(rep, { name: "Acme" })), [own.id]);
    assert.equal(others.length, 6);
  });

  await t.test("AC-LEA-004 a lead with the same email as another visible lead is saved, and the hint shows the other", async () => {
    const first = await lead(rep, { firstName: "Jordan", lastName: "Price", email: "jordan@example.test", phone: "07400 123456", phoneRegion: "GB" });
    const second = await lead(rep, { lastName: "Price", email: "Jordan@Example.test" });
    assert.notEqual(first.id, second.id, "lead emails are not unique (BR-LEA-011)");
    const res = await leadHints(rep, { email: "jordan@example.test", excludeId: second.id });
    assert.deepEqual(res.body.data, [{ id: first.id, name: "Jordan Price", status: "NEW", matchedOn: ["email"] }]);
    // Phone in national form with the region, or the workspace default; both matches reported; newest first.
    assert.deepEqual(ids(await leadHints(rep, { phone: "07400 123456" })), [first.id]);
    assert.deepEqual((await leadHints(rep, { email: "jordan@example.test", phone: "+447400123456" })).body.data.map((m) => [m.id, m.matchedOn]), [
      [second.id, ["email"]],
      [first.id, ["email", "phone"]],
    ]);
    // BR-LEA-020: a lead with no names is shown by its company name, then email, then phone.
    const anonymous = await post(owner, T.leads, { lastName: "X", email: "x@example.test" });
    await admin.query("update leads set first_name = null, last_name = null, company_name = 'Price Ltd' where id = $1", [anonymous.id]);
    assert.equal((await leadHints(owner, { email: "x@example.test" })).body.data[0].name, "Price Ltd");
    // A final (disqualified) lead is still a possible duplicate; an archived one is not.
    const done = await call("POST", "/api/v1/workspaces/{workspaceId}/leads/{leadId}/transition", {
      path: `${path(T.lead, { workspaceId: ws.id, leadId: first.id })}/transition`, as: rep, body: { expectedVersion: 1, toStatus: "DISQUALIFIED", reason: "Duplicate" },
    });
    assert.equal(done.status, 200);
    assert.equal((await leadHints(rep, { phone: "+447400123456" })).body.data[0].status, "DISQUALIFIED");
    await call("DELETE", T.lead, { path: `${path(T.lead, { workspaceId: ws.id, leadId: first.id })}?expectedVersion=2`, as: owner });
    assert.deepEqual((await leadHints(rep, { phone: "+447400123456" })).body, { data: [] });
  });

  await t.test("AC-LEA-016 matching leads the member cannot see are not returned", async () => {
    const hidden = await lead(otherRep, { email: "secret@example.test", phone: "+442079460020" });
    const nothing = await leadHints(rep, { email: "never@example.test" });
    for (const query of [{ email: "secret@example.test" }, { phone: "020 7946 0020" }]) {
      assert.deepEqual((await leadHints(rep, query)).body, nothing.body, JSON.stringify(query));
      assert.deepEqual((await leadHints(manager, query)).body, nothing.body, `manager: ${JSON.stringify(query)}`);
      assert.deepEqual(ids(await leadHints(adminUser, query)), [hidden.id]);
    }
    const unassigned = await lead(owner, { email: "free@example.test", ownerMembershipId: null });
    assert.deepEqual((await leadHints(manager, { email: "free@example.test" })).body, { data: [] });
    assert.deepEqual(ids(await leadHints(owner, { email: "free@example.test" })), [unassigned.id]);
    const teamLead = await lead(rep, { email: "team@example.test" });
    assert.deepEqual(ids(await leadHints(manager, { email: "team@example.test" })), [teamLead.id], "the Manager sees the team's lead");
  });

  await t.test("TC-CUS-004, TC-LEA-004 another workspace's records never appear, from either side", async () => {
    await contact(owner, { email: "twin@example.test" }, other.id);
    await company(owner, { name: "Twin Industries", domain: "twin.example" }, other.id);
    await lead(owner, { email: "twin@example.test" }, other.id);
    assert.deepEqual((await contactHints(owner, { email: "twin@example.test" })).body, { data: [] });
    assert.deepEqual((await companyHints(owner, { name: "Twin", domain: "twin.example" })).body, { data: [] });
    assert.deepEqual((await leadHints(owner, { email: "twin@example.test" })).body, { data: [] });
    // And A's records are not visible from B, even to the same person.
    assert.deepEqual((await contactHints(owner, { email: "sam@example.test" }, { workspaceId: other.id })).body, { data: [] });
    assert.deepEqual((await companyHints(owner, { name: "Acme" }, { workspaceId: other.id })).body, { data: [] });
    // A member of B only cannot ask in A; nobody signed out can ask at all.
    for (const template of [T.contactHints, T.companyHints, T.leadHints]) {
      const query = template === T.companyHints ? { name: "Acme" } : { email: "sam@example.test" };
      assert.equal((await hint(outsider, template, query)).status, 404, `non-member ${template}`);
      assert.equal((await hint(formerRep, template, query)).status, 404, `deactivated ${template}`);
      assert.equal((await hint(undefined, template, query)).status, 401, `signed out ${template}`);
      assert.equal((await hint(owner, template, query, { workspaceId: randomUUID() })).status, 404, `unknown workspace ${template}`);
    }
  });

  await t.test("Refusals: malformed or missing parameters return 400 and nothing else", async () => {
    const bad = [
      [T.contactHints, ""],
      [T.contactHints, "excludeId=00000000-0000-4000-8000-000000000000"],
      [T.contactHints, "email="],
      [T.contactHints, "email=%20%20"],
      [T.contactHints, `email=${"a".repeat(255)}`],
      [T.contactHints, `phone=${"1".repeat(33)}`],
      [T.contactHints, "phone=020&phoneRegion=gb"],
      [T.contactHints, "phone=020&phoneRegion=XX"],
      [T.contactHints, "email=a@example.test&excludeId=not-a-uuid"],
      [T.contactHints, "email=a@example.test&email=b@example.test"],
      [T.contactHints, "email=a@example.test&q=a"],
      [T.contactHints, "name=Acme"],
      [T.companyHints, ""],
      [T.companyHints, "name="],
      [T.companyHints, `name=${"a".repeat(201)}`],
      [T.companyHints, `domain=${"a".repeat(254)}`],
      [T.companyHints, "email=a@example.test"],
      [T.companyHints, "name=Acme&excludeId=1"],
      [T.leadHints, ""],
      [T.leadHints, "domain=acme.example"],
      [T.leadHints, "phone=1&phoneRegion=G"],
    ];
    for (const [template, raw] of bad) {
      const res = await hint(owner, template, {}, { raw });
      assert.deepEqual([res.status, res.body.error.code], [400, "INVALID_INPUT"], `${template}?${raw}`);
    }
    // Boundaries that pass: 200 code-point name, 254-character email, 32-character phone, 253-character domain.
    assert.equal((await companyHints(owner, { name: "é".repeat(200) })).status, 200);
    assert.equal((await companyHints(owner, { name: "😀".repeat(200) })).status, 200, "200 astral code points");
    assert.equal((await companyHints(owner, { name: "😀".repeat(201) })).status, 400, "201 code points");
    assert.equal((await contactHints(owner, { email: `${"a".repeat(241)}@example.test` })).status, 200);
    assert.equal((await contactHints(owner, { phone: "1".repeat(32) })).status, 200);
    assert.equal((await companyHints(owner, { domain: `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.example` })).status, 200);
  });

  await t.test("Routes: 'duplicates' is never read as a record ID, and record routes still work", async () => {
    for (const [template, idName] of [[T.company, "companyId"], [T.contact, "contactId"], [T.lead, "leadId"]]) {
      const res = await call("PATCH", template, { path: path(template, { workspaceId: ws.id, [idName]: "duplicates" }), as: owner, body: { expectedVersion: 1, lastName: "X" } });
      assert.equal(res.status, 400, `PATCH ${template} with "duplicates" as the ID`);
    }
    const sam = (await contactHints(owner, { email: "sam@example.test" })).body.data[0];
    assert.equal((await call("GET", T.contact, { path: path(T.contact, { workspaceId: ws.id, contactId: sam.id }), as: owner })).status, 200);
  });

  await t.test("Hints are reads: they write no audit entries and change no records", async () => {
    const before = [await count("select count(*) from audit_logs"), await count("select count(*) from contacts"), await count("select count(*) from leads")];
    await contactHints(owner, { email: "sam@example.test" });
    await companyHints(owner, { name: "Acme" });
    await leadHints(owner, { email: "jordan@example.test" });
    const after = [await count("select count(*) from audit_logs"), await count("select count(*) from contacts"), await count("select count(*) from leads")];
    assert.deepEqual(after, before);
  });

  await t.test("Customers §G, Leads §G: 60 hint calls a minute per member, shared by all three operations", async () => {
    await clearLimits();
    const busy = await user("Bea Busy");
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role, status) values ($1, $2, 'REP', 'ACTIVE')", [ws.id, busy.id]);
    for (let i = 0; i < 60; i += 1) {
      const template = [T.contactHints, T.companyHints, T.leadHints][i % 3];
      const res = await hint(busy, template, template === T.companyHints ? { name: `n${i}` } : { email: `e${i}@example.test` });
      assert.equal(res.status, 200, `call ${i + 1}`);
    }
    for (const template of [T.contactHints, T.companyHints, T.leadHints]) {
      const res = await hint(busy, template, template === T.companyHints ? { name: "over" } : { email: "over@example.test" });
      assert.deepEqual([res.status, res.body.error.code], [429, "RATE_LIMITED"], template);
      const retry = Number(res.headers.get("retry-after"));
      assert.ok(retry >= 1 && retry <= 60, `Retry-After ${retry}`);
    }
    // The limit is per member: others are unaffected.
    assert.equal((await contactHints(rep, { email: "sam@example.test" })).status, 200);
    // A malformed request is refused before it counts or is limited.
    assert.equal((await hint(busy, T.contactHints, {}, { raw: "" })).status, 400);
    await clearLimits();
    assert.equal((await contactHints(busy, { email: "sam@example.test" })).status, 200, "a new window");
  });

  await t.test("TM-24 the hint limit fails closed: without Redis, hints answer 503", async () => {
    await exec("docker", ["pause", stack.redisContainer.getId()]);
    try {
      for (const template of [T.contactHints, T.companyHints, T.leadHints]) {
        const res = await hint(owner, template, template === T.companyHints ? { name: "Acme" } : { email: "sam@example.test" });
        assert.deepEqual([res.status, res.body.error.code], [503, "UNAVAILABLE"], template);
      }
    } finally {
      await exec("docker", ["unpause", stack.redisContainer.getId()]);
    }
    await clearLimits();
    assert.equal((await contactHints(owner, { email: "sam@example.test" })).status, 200, "recovers once Redis is back");
  });
});
