import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  companies: "/api/v1/workspaces/{workspaceId}/companies",
  company: "/api/v1/workspaces/{workspaceId}/companies/{companyId}",
  restore: "/api/v1/workspaces/{workspaceId}/companies/{companyId}/restore",
};

// Integration against PostgreSQL and Redis. Every response is validated against the bundled contract by the
// client (TC-CUS-006). Covers TC-CUS-001 (create, edit, boundaries, normalization), TC-CUS-003 (visibility, unassigned,
// reassignment), TC-CUS-004 (cross-tenant IDs, RLS with the app role), TC-CUS-008 (audit) for companies.
test("Companies against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_companies_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  const audit = async (companyId) =>
    (await admin.query("select action, changes, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at", [companyId])).rows;

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const formerRep = await user("Fern Former");
  const ws = await workspace("Customers Co", [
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

  const list = (as, query = "") => call("GET", T.companies, { path: `${path(T.companies, { workspaceId: ws.id })}${query}`, as });
  const create = (as, body, options = {}) => call("POST", T.companies, { path: path(T.companies, { workspaceId: ws.id }), as, body, ...options });
  const get = (as, companyId, workspaceId = ws.id) => call("GET", T.company, { path: path(T.company, { workspaceId, companyId }), as });
  const update = (as, companyId, body, options = {}) =>
    call("PATCH", T.company, { path: path(T.company, { workspaceId: ws.id, companyId }), as, body, ...options });
  const archive = (as, companyId, version, options = {}) =>
    call("DELETE", T.company, { path: `${path(T.company, { workspaceId: ws.id, companyId })}?expectedVersion=${version}`, as, ...options });
  const restore = (as, companyId, expectedVersion, options = {}) =>
    call("POST", T.restore, { path: path(T.restore, { workspaceId: ws.id, companyId }), as, body: { expectedVersion }, ...options });
  const names = (res) => res.body.data.map((company) => company.name);

  await t.test("AC-CUS-001 a Rep creates a company with a name only; it is theirs, version 1, audited", async () => {
    const res = await create(rep, { name: "  Acme Fabrication  " });
    assert.equal(res.status, 201);
    const company = res.body.data;
    assert.deepEqual(
      [company.name, company.ownerMembershipId, company.ownerName, company.version, company.archivedAt, company.domain, company.phone],
      ["Acme Fabrication", repId, "Rae Rep", 1, null, null, null],
    );
    const [entry] = await audit(company.id);
    assert.deepEqual([entry.action, entry.actor_membership_id], ["company.created", repId]);
    assert.deepEqual(entry.changes, { name: "Acme Fabrication", ownerMembershipId: repId });
  });

  await t.test("AC-CUS-002 name bounds: 200 code points pass; 201, empty and whitespace-only fail", async () => {
    const at200 = `${"é".repeat(199)}😀`;
    assert.equal((await create(owner, { name: at200 })).status, 201, "200 code points, some outside the BMP");
    for (const name of ["x".repeat(201), "", "   ", "bad\u0007name"]) {
      const res = await create(owner, { name });
      assert.deepEqual([res.status, res.body.error.code], [400, "INVALID_INPUT"], JSON.stringify(name));
      assert.ok(res.body.error.details.name);
    }
    // The database backs the rule for anything that bypasses the API.
    await assert.rejects(
      admin.query("insert into companies (workspace_id, name) values ($1, $2)", [ws.id, "x".repeat(201)]),
      (error) => error.code === "23514",
    );
  });

  await t.test("AC-CUS-006 website must be http or https; domain is a hostname; phone uses the region rule", async () => {
    for (const website of ["javascript:alert(1)", "ftp://x.test", "example.test", "https://", "https://exa mple.test"]) {
      const res = await create(owner, { name: "Web Co", website });
      assert.equal(res.status, 400, website);
      assert.ok(res.body.error.details.website, website);
    }
    for (const domain of ["https://example.test", "example.test/path", "localhost", "exa_mple.test"]) {
      assert.equal((await create(owner, { name: "Domain Co", domain })).status, 400, domain);
    }
    const ok = await create(owner, {
      name: "Web Co",
      website: "https://example.test/a",
      domain: " Example.TEST ",
      phone: "020 7946 0018",
      phoneRegion: "GB",
      industry: "  ",
    });
    assert.equal(ok.status, 201);
    assert.deepEqual(
      [ok.body.data.website, ok.body.data.domain, ok.body.data.phone, ok.body.data.industry],
      ["https://example.test/a", "example.test", "+442079460018", null],
    );
    // Without phoneRegion the workspace's default phone region (GB) applies; + numbers need no region.
    assert.equal((await create(owner, { name: "Default Region", phone: "020 7946 0018" })).body.data.phone, "+442079460018");
    assert.equal((await create(owner, { name: "Intl", phone: "+49 30 901820" })).body.data.phone, "+4930901820");
    const bad = await create(owner, { name: "Bad Phone", phone: "12345", phoneRegion: "GB" });
    assert.deepEqual([bad.status, typeof bad.body.error.details.phone], [400, "string"]);
    // A workspace without a default region rejects local input without a region (BR-CUS-013).
    await admin.query("update workspaces set default_phone_region = null where id = $1", [ws.id]);
    assert.equal((await create(owner, { name: "No Region", phone: "020 7946 0018" })).status, 400);
    await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);
    // Strict inputs: unknown fields are rejected.
    assert.equal((await create(owner, { name: "Extra", workspaceId: ws.id })).status, 400);
  });

  await t.test("BR-CUS-015 owner on create: Rep self only, Manager in scope, Owner and Admin anyone active or none", async () => {
    const repOther = await create(rep, { name: "Not Mine", ownerMembershipId: otherRepId });
    assert.equal(repOther.status, 403);
    assert.equal(await count("select count(*) from companies where name = 'Not Mine'"), 0);
    assert.equal((await create(rep, { name: "Unowned", ownerMembershipId: null })).status, 403);
    assert.equal((await create(manager, { name: "For Rae", ownerMembershipId: repId })).body.data.ownerMembershipId, repId);
    assert.equal((await create(manager, { name: "For Otto", ownerMembershipId: otherRepId })).status, 403, "out of scope");
    assert.equal((await create(manager, { name: "For Fern", ownerMembershipId: formerId })).status, 400, "deactivated");
    assert.equal((await create(adminUser, { name: "For Otto", ownerMembershipId: otherRepId })).status, 201);
    assert.equal((await create(adminUser, { name: "Nobody's", ownerMembershipId: null })).body.data.ownerMembershipId, null);
    assert.equal((await create(adminUser, { name: "Ghost", ownerMembershipId: randomUUID() })).status, 400);
  });

  await t.test("TC-CUS-003 visibility: scope decides; hidden and foreign companies look missing", async () => {
    const otto = (await create(otherRep, { name: "Otto's Bakery" })).body.data;
    const rae = (await create(rep, { name: "Rae's Garage" })).body.data;
    assert.equal((await get(rep, otto.id)).status, 404, "a Rep never sees another Rep's company");
    assert.ok(!names(await list(rep, "?limit=100")).includes("Otto's Bakery"));
    assert.equal((await list(rep, `?owner=${otherRepId}`)).body.data.length, 0, "filtering by another Rep shows nothing");
    assert.equal((await get(manager, rae.id)).status, 200, "a Manager sees their team member's company");
    assert.equal((await get(manager, otto.id)).status, 404, "but not other members'");
    assert.equal((await get(owner, otto.id)).status, 200);
    // Another workspace's company ID behaves as missing (TC-CUS-004).
    const stranger = await user("Sid Stranger");
    const other = await workspace("Other Co", [{ user: stranger, role: "OWNER" }]);
    const { rows: [foreign] } = await admin.query("insert into companies (workspace_id, name) values ($1, 'Foreign Ltd') returning id", [other.id]);
    assert.equal((await get(owner, foreign.id)).status, 404);
    assert.equal((await update(owner, foreign.id, { expectedVersion: 1, name: "Taken" })).status, 404);
    assert.equal((await get(owner, otto.id, other.id)).status, 404, "a workspace the caller is not in looks missing");
    assert.equal((await count("select count(*) from companies where id = $1 and name = 'Foreign Ltd'", [foreign.id])), 1);
  });

  await t.test("AC-CUS-015 unassigned companies: hidden from Manager and Rep; Admin finds them with owner=unassigned", async () => {
    const orphan = (await create(owner, { name: "Orphan Industries", ownerMembershipId: null })).body.data;
    for (const as of [manager, rep]) {
      assert.ok(!names(await list(as, "?limit=100")).includes("Orphan Industries"));
      assert.equal((await list(as, "?owner=unassigned")).body.data.length, 0);
      assert.equal((await get(as, orphan.id)).status, 404);
    }
    const found = await list(adminUser, "?owner=unassigned&limit=100");
    assert.ok(names(found).includes("Orphan Industries"));
    assert.ok(found.body.data.every((company) => company.ownerMembershipId === null && company.ownerName === null));
  });

  await t.test("AC-CUS-017 and REQ-CUS-004 reassignment rules", async () => {
    const orphan = (await create(owner, { name: "Self Claim Ltd", ownerMembershipId: null })).body.data;
    const self = await update(adminUser, orphan.id, { expectedVersion: 1, ownerMembershipId: adminId });
    assert.deepEqual([self.status, self.body.error.code], [403, "FORBIDDEN"]);
    const toRep = await update(adminUser, orphan.id, { expectedVersion: 1, ownerMembershipId: repId });
    assert.deepEqual([toRep.status, toRep.body.data.ownerMembershipId, toRep.body.data.version], [200, repId, 2]);
    const entries = await audit(orphan.id);
    assert.deepEqual(entries.at(-1).changes, { ownerMembershipId: { old: null, new: repId } });
    assert.equal(entries.at(-1).action, "company.reassigned");
    // A Rep cannot reassign, even their own company (AC-CUS-018 pattern for companies).
    assert.equal((await update(rep, orphan.id, { expectedVersion: 2, ownerMembershipId: otherRepId })).status, 403);
    // A Manager moves within scope only; never to a deactivated member; cannot unassign.
    assert.equal((await update(manager, orphan.id, { expectedVersion: 2, ownerMembershipId: otherRepId })).status, 403);
    assert.equal((await update(manager, orphan.id, { expectedVersion: 2, ownerMembershipId: formerId })).status, 400);
    assert.equal((await update(manager, orphan.id, { expectedVersion: 2, ownerMembershipId: null })).status, 403);
    assert.equal((await update(manager, orphan.id, { expectedVersion: 2, ownerMembershipId: managerId })).status, 200);
    // Owner and Admin may unassign.
    assert.equal((await update(owner, orphan.id, { expectedVersion: 3, ownerMembershipId: null })).body.data.ownerMembershipId, null);
  });

  await t.test("AC-CUS-007 two edits from the same version: one wins, the other gets 409 and overwrites nothing", async () => {
    const company = (await create(owner, { name: "Race Ltd" })).body.data;
    await update(owner, company.id, { expectedVersion: 1, industry: "Retail" });
    await update(owner, company.id, { expectedVersion: 2, industry: "Wholesale" });
    const [first, second] = await Promise.all([
      update(owner, company.id, { expectedVersion: 3, name: "Race One" }),
      update(adminUser, company.id, { expectedVersion: 3, name: "Race Two" }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    const loser = first.status === 409 ? first : second;
    assert.equal(loser.body.error.code, "VERSION_CONFLICT");
    const winner = first.status === 200 ? first : second;
    const stored = (await get(owner, company.id)).body.data;
    assert.deepEqual([stored.name, stored.version], [winner.body.data.name, 4]);
    // Unchanged values return the company without a new version or audit entry.
    const before = (await audit(company.id)).length;
    const same = await update(owner, company.id, { expectedVersion: 4, name: stored.name });
    assert.deepEqual([same.status, same.body.data.version, (await audit(company.id)).length], [200, 4, before]);
    assert.equal((await update(owner, company.id, { expectedVersion: 4 })).status, 400, "at least one change");
  });

  await t.test("AC-CUS-029 an address change is audited without values; a name change with old and new", async () => {
    const company = (await create(owner, { name: "Audit Ltd", address: "1 Old Street\nLeeds" })).body.data;
    assert.equal(company.address, "1 Old Street\nLeeds", "line breaks are kept");
    assert.deepEqual((await audit(company.id))[0].changes.address, { changed: true });
    const res = await update(owner, company.id, { expectedVersion: 1, name: "Audit Two", address: "2 New Road\r\nLeeds" });
    assert.equal(res.body.data.address, "2 New Road\nLeeds");
    const entry = (await audit(company.id)).at(-1);
    assert.equal(entry.action, "company.updated");
    assert.deepEqual(entry.changes, { name: { old: "Audit Ltd", new: "Audit Two" }, address: { changed: true } });
    assert.ok(!JSON.stringify(entry.changes).includes("Old Street") && !JSON.stringify(entry.changes).includes("New Road"));
  });

  await t.test("REQ-CUS-005 archive and restore: rights, version, default lists and direct links", async () => {
    const company = (await create(rep, { name: "Archive Me Ltd" })).body.data;
    assert.equal((await archive(rep, company.id, 1)).status, 403, "Reps cannot archive (AC-CUS-018 pattern)");
    assert.equal((await archive(manager, company.id, 9)).body.error.code, "VERSION_CONFLICT");
    assert.equal((await archive(manager, company.id, 1)).status, 204);
    assert.deepEqual((await audit(company.id)).at(-1).changes, { archived: { old: false, new: true } });
    assert.ok(!names(await list(owner, "?limit=100")).includes("Archive Me Ltd"), "hidden from default lists (BR-CUS-019)");
    assert.ok(names(await list(owner, "?status=archived&limit=100")).includes("Archive Me Ltd"));
    assert.ok(names(await list(owner, "?status=all&limit=100")).includes("Archive Me Ltd"));
    const direct = await get(rep, company.id);
    assert.deepEqual([direct.status, typeof direct.body.data.archivedAt, direct.body.data.version], [200, "string", 2]);
    assert.equal((await archive(owner, company.id, 2)).body.error.code, "ALREADY_ARCHIVED");
    // Archived companies stay editable (BR-CUS-021, D53).
    assert.equal((await update(rep, company.id, { expectedVersion: 2, industry: "Archived but edited" })).status, 200);
    assert.equal((await restore(rep, company.id, 3)).status, 403);
    assert.equal((await restore(manager, company.id, 2)).body.error.code, "VERSION_CONFLICT");
    const restored = await restore(manager, company.id, 3);
    assert.deepEqual([restored.status, restored.body.data.archivedAt, restored.body.data.version], [200, null, 4]);
    assert.equal((await restore(manager, company.id, 4)).body.error.code, "NOT_ARCHIVED");
    assert.equal((await count("select count(*) from companies where id = $1", [company.id])), 1, "never deleted");
    assert.equal((await archive(manager, company.id, "abc")).status, 400);
    // Only archive opts in to a command query, and only expectedVersion (D54); every other command refuses any query.
    const extra = await call("DELETE", T.company, {
      path: `${path(T.company, { workspaceId: ws.id, companyId: company.id })}?expectedVersion=4&force=1`,
      as: manager,
    });
    assert.equal(extra.status, 400);
    const patchWithQuery = await call("PATCH", T.company, {
      path: `${path(T.company, { workspaceId: ws.id, companyId: company.id })}?expectedVersion=4`,
      as: manager,
      body: { expectedVersion: 4, industry: "Query" },
    });
    assert.equal(patchWithQuery.status, 400);
    assert.equal((await get(owner, company.id)).body.data.archivedAt, null, "nothing changed");
  });

  await t.test("REQ-CUS-007 lists: sort, direction, cursor pages with ties, literal q and the visible total", async () => {
    const tie = (await workspace("Paging Co", [{ user: owner, role: "OWNER" }])).id;
    const pageList = (query) => call("GET", T.companies, { path: `${path(T.companies, { workspaceId: tie })}${query}`, as: owner });
    for (let index = 0; index < 7; index += 1) {
      await admin.query("insert into companies (workspace_id, name, owner_membership_id) select $1, $2, id from workspace_memberships where workspace_id = $1", [tie, index < 4 ? "Same Name" : `Name ${index}`]);
    }
    await admin.query("insert into companies (workspace_id, name, domain) values ($1, '100% Organic', null), ($1, 'Under_score Ltd', 'under-score.test')", [tie]);
    const seen = [];
    let cursor = null;
    do {
      const res = await pageList(`?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.total, 9, "total counts the visible matches (D57)");
      seen.push(...res.body.data.map((company) => company.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    assert.equal(seen.length, 9);
    assert.equal(new Set(seen).size, 9, "every company once, ties broken by ID");
    const desc = await pageList("?sort=name&direction=desc&limit=100");
    assert.equal(desc.body.data[0].name, "Under_score Ltd");
    assert.deepEqual(names(await pageList("?q=%25")), ["100% Organic"], "% matches literally");
    assert.deepEqual(names(await pageList("?q=_")), ["Under_score Ltd"], "_ matches literally");
    assert.deepEqual(names(await pageList("?q=UNDER-SCORE.TEST")), ["Under_score Ltd"], "domain, case-insensitive");
    const first = await pageList("?limit=2");
    assert.equal((await pageList(`?limit=2&sort=createdAt&cursor=${encodeURIComponent(first.body.nextCursor)}`)).status, 400, "cursor bound to sort");
    for (const query of ["?limit=0", "?limit=101", "?sort=domain", "?status=deleted", "?owner=me", "?q=", `?q=${"x".repeat(101)}`, "?cursor=abc", "?extra=1"]) {
      assert.equal((await pageList(query)).status, 400, query);
    }
  });

  await t.test("AC-CUS-032 numbered pages and a total that counts only the viewer's companies (D57)", async () => {
    const boss = await user("Bea Boss");
    const lead = await user("Leo Lead");
    const inTeam = await user("Ina Team");
    const outside = await user("Oli Outside");
    const totals = await workspace("Totals Co", [
      { user: boss, role: "OWNER" }, { user: lead, role: "MANAGER" }, { user: inTeam, role: "REP" }, { user: outside, role: "REP" },
    ]);
    const [, leadId, inTeamId, outsideId] = totals.memberships;
    const { rows: [crew] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'Crew') returning id", [totals.id]);
    await admin.query(
      "insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, true), ($1, $2, $4, false)",
      [totals.id, crew.id, leadId, inTeamId],
    );
    for (let index = 0; index < 60; index += 1) {
      await admin.query("insert into companies (workspace_id, name, owner_membership_id) values ($1, $2, $3)", [
        totals.id, `Company ${String(index).padStart(2, "0")}`, index < 45 ? inTeamId : outsideId,
      ]);
    }
    const listAs = (as, query) => call("GET", T.companies, { path: `${path(T.companies, { workspaceId: totals.id })}${query}`, as });
    const second = await listAs(lead, "?page=2&limit=20");
    assert.equal(second.status, 200);
    assert.equal(second.body.total, 45, "the 15 companies outside the Manager's scope never count");
    assert.deepEqual(names(second), Array.from({ length: 20 }, (_, index) => `Company ${String(index + 20).padStart(2, "0")}`));
    assert.equal((await listAs(lead, "?page=3&limit=20")).body.data.length, 5);
    assert.equal((await listAs(lead, "?page=4&limit=20")).body.data.length, 0, "past the end is an empty page");
    assert.equal((await listAs(boss, "?limit=20")).body.total, 60, "the Owner sees all");
    assert.equal((await listAs(lead, "?q=Company%2001")).body.total, 1, "the total follows the filters");
    const first = await listAs(lead, "?limit=20");
    const both = await listAs(lead, `?page=2&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    assert.equal(both.status, 400, "page and cursor together");
    for (const query of ["?page=0", "?page=10001", "?page=x"]) assert.equal((await listAs(lead, query)).status, 400, query);
  });

  await t.test("AC-CUS-031 unsafe company operations need CSRF proof and the configured Origin", async () => {
    const company = (await create(owner, { name: "Csrf Ltd" })).body.data;
    const refusals = [{ headers: { "X-CSRF-Token": "" } }, { headers: { "X-CSRF-Token": "forged" } }, { headers: { Origin: "https://evil.example" } }];
    for (const options of refusals) {
      assert.equal((await create(owner, { name: "Should Not Exist" }, options)).status, 403);
      assert.equal((await update(owner, company.id, { expectedVersion: 1, name: "Changed" }, options)).status, 403);
      assert.equal((await archive(owner, company.id, 1, options)).status, 403);
      assert.equal((await restore(owner, company.id, 1, options)).status, 403);
    }
    assert.equal(await count("select count(*) from companies where name = 'Should Not Exist'"), 0);
    const stored = (await get(owner, company.id)).body.data;
    assert.deepEqual([stored.name, stored.version, stored.archivedAt], ["Csrf Ltd", 1, null]);
  });

  await t.test("TC-CUS-004 RLS: the app role sees no company without tenant context and cannot delete", async () => {
    assert.equal(Number((await appRole.query("select count(*) from companies")).rows[0].count), 0);
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
    assert.ok(Number((await appRole.query("select count(*) from companies")).rows[0].count) > 0);
    await assert.rejects(appRole.query("delete from companies"), (error) => error.code === "42501");
    await appRole.query("rollback");
  });
});
