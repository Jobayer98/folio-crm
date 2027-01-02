import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { Merges } from "../dist/customers/merges.js";
import { Reassignments } from "../dist/tenancy/reassignments.js";
import { client, origin, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  shares: `${W}/shares/{entity}/{recordId}`,
  share: `${W}/shares/{entity}/{recordId}/{shareId}`,
  leads: `${W}/leads`,
  lead: `${W}/leads/{leadId}`,
  assign: `${W}/leads/{leadId}/assign`,
  convert: `${W}/leads/{leadId}/convert`,
  contacts: `${W}/contacts`,
  contact: `${W}/contacts/{contactId}`,
  contactMerge: `${W}/contacts/merge`,
  companies: `${W}/companies`,
  company: `${W}/companies/{companyId}`,
  deals: `${W}/deals`,
  deal: `${W}/deals/{dealId}`,
  search: `${W}/search`,
  timeline: `${W}/timeline`,
  dashboard: `${W}/reports/dashboard`,
  membership: `${W}/memberships/{membershipId}`,
  team: `${W}/teams/{teamId}`,
  reassignments: `${W}/reassignments`,
};
const kinds = { lead: "leads", contact: "contacts", company: "companies", deal: "deals" };
const tables = kinds;
/** The item template and its ID parameter per record kind. */
const items = { lead: [T.lead, "leadId"], contact: [T.contact, "contactId"], company: [T.company, "companyId"], deal: [T.deal, "dealId"] };

// TC-TEN-014 AC-TEN-066, AC-TEN-067, AC-TEN-068 (BR-TEN-037): who may share, what a READ and an EDIT share allow and
// refuse, every surface a share opens (get, list, search, timeline, export) and the ones it never does (reports), and
// every event that ends a share: revoke, archive, owner change, lead assignment, conversion, bulk reassignment, merge,
// team deletion and the grantee or sharer leaving.
test("TC-TEN-014 record shares", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_tenancy_shares_test");
  const blobDir = mkdtempSync(join(tmpdir(), "folio-shares-"));
  const saved = process.env.BLOB_DIR;
  process.env.BLOB_DIR = blobDir;
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  cleanup.push(() => {
    if (saved === undefined) delete process.env.BLOB_DIR;
    else process.env.BLOB_DIR = saved;
    rmSync(blobDir, { recursive: true, force: true });
  });
  const base = await app.getUrl();
  const call = await client(base);

  const owner = await user("Olga Owner");
  const manager = await user("Max Manager");
  const loneManager = await user("Lou Loner");
  const repA = await user("Ann Owner-Rep");
  const repB = await user("Bea Grantee");
  const repC = await user("Cal Teamed");
  const repD = await user("Dee Target");
  const gone = await user("Gus Gone");
  const outsider = await user("Otis Out");
  const ws = await workspace("Share Co", [
    { user: owner, role: "OWNER" },
    { user: manager, role: "MANAGER" },
    { user: loneManager, role: "MANAGER" },
    { user: repA, role: "REP" },
    { user: repB, role: "REP" },
    { user: repC, role: "REP" },
    { user: repD, role: "REP" },
    { user: gone, role: "REP", status: "DEACTIVATED" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [, managerId, loneId, repAId, repBId, repCId, repDId, goneId] = ws.memberships;
  const one = async (query, params) => (await admin.query(`${query} returning id`, params)).rows[0].id;
  const team = async (name, members, workspaceId = ws.id) => {
    const id = await one("insert into teams (workspace_id, name) values ($1, $2)", [workspaceId, name]);
    for (const [membershipId, isManager] of members) {
      await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [workspaceId, id, membershipId, isManager]);
    }
    return id;
  };
  await team("North", [[managerId, true], [repAId, false]]);
  const south = await team("South", [[repCId, false]]);
  const foreignTeam = await team("Theirs", [], elsewhere.id);

  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const lead = (name, ownerId = repAId, status = "NEW") =>
    one("insert into leads (workspace_id, last_name, email, owner_membership_id, status) values ($1, $2, $3, $4, $5)", [ws.id, name, `${randomUUID()}@example.test`, ownerId, status]);
  const contact = (name, ownerId = repAId) =>
    one("insert into contacts (workspace_id, last_name, email, owner_membership_id) values ($1, $2, $3, $4)", [ws.id, name, `${randomUUID()}@example.test`, ownerId]);
  const company = (name, ownerId = repAId) => one("insert into companies (workspace_id, name, owner_membership_id) values ($1, $2, $3)", [ws.id, name, ownerId]);
  const created = await call("POST", `${W}/pipelines`, {
    path: path(`${W}/pipelines`),
    as: owner,
    body: { name: "Main", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const pipelineId = created.body.data.id;
  const stageId = created.body.data.stages.find((s) => s.name === "New").id;
  const deal = (title, ownerId = repAId) =>
    one("insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order) values ($1, $2, $3, $4, 500, $5, 1024)", [ws.id, pipelineId, stageId, title, ownerId]);
  const version = async (entity, id) => (await admin.query(`select version from ${tables[entity]} where id = $1`, [id])).rows[0].version;

  const share = (as, entity, recordId, body, workspaceId = ws.id) =>
    call("POST", T.shares, { path: path(T.shares, { workspaceId, entity, recordId }), as, body });
  const shares = (as, entity, recordId) => call("GET", T.shares, { path: path(T.shares, { entity, recordId }), as });
  const revoke = (as, entity, recordId, shareId) => call("DELETE", T.share, { path: path(T.share, { entity, recordId, shareId }), as });
  const member = (granteeId, access = "READ") => ({ granteeType: "MEMBER", granteeId, access });
  const item = (entity, id) => [items[entity][0], path(items[entity][0], { [items[entity][1]]: id })];
  const read = (as, entity, id) => {
    const [template, at] = item(entity, id);
    return call("GET", template, { path: at, as });
  };
  const visible = async (as, entity) => {
    const res = await call("GET", `${W}/${kinds[entity]}`, { path: `${path(`${W}/${kinds[entity]}`)}?limit=100`, as });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data.map((row) => row.id);
  };
  const edit = async (as, entity, id, fields) => {
    const [template, at] = item(entity, id);
    return call("PATCH", template, { path: at, as, body: { expectedVersion: await version(entity, id), ...fields } });
  };
  const archive = async (as, entity, id) => {
    const [template, at] = item(entity, id);
    return call("DELETE", template, { path: `${at}?expectedVersion=${await version(entity, id)}`, as });
  };
  const shareRows = async (recordId) => (await admin.query("select * from record_shares where record_id = $1", [recordId])).rows;
  const audits = async (action) => (await admin.query("select * from audit_logs where workspace_id = $1 and action = $2 order by occurred_at, id", [ws.id, action])).rows;
  const ok = (res, status = 201) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };

  const sharedLead = await lead("Sharedlead");
  const sharedContact = await contact("Sharedcontact");
  const sharedCompany = await company("Sharedco");
  const sharedDeal = await deal("Shareddeal");

  await t.test("who may share, and what the request must name", async () => {
    assert.equal((await share(repA, "lead", sharedLead, member(repBId))).status, 403, "a Rep has no records.share, even on their own lead");
    assert.equal((await share(loneManager, "lead", sharedLead, member(repBId))).status, 404, "a record outside the role scope is hidden");
    assert.equal((await shares(repB, "lead", sharedLead)).status, 404);
    assert.equal((await shares(repA, "lead", sharedLead)).status, 200, "the owner reads the share list");
    for (const [body, status, field] of [
      [member(managerId), 400, "granteeId"],
      [member(goneId), 400, null],
      [{ granteeType: "TEAM", granteeId: foreignTeam, access: "READ" }, 404, null],
      [member(randomUUID()), 400, null],
      [{ ...member(repBId), access: "OWNER" }, 400, "access"],
      [{ ...member(repBId), extra: true }, 400, null],
    ]) {
      const res = await share(manager, "lead", sharedLead, body);
      assert.equal(res.status, status, JSON.stringify([body, res.body]));
      if (field) assert.ok(res.body.error.details?.[field] ?? res.body.error.fields?.[field] ?? JSON.stringify(res.body).includes(field), JSON.stringify(res.body));
    }
    assert.equal((await share(manager, "task", sharedLead, member(repBId))).status, 404, "only the four record kinds");
    assert.equal((await share(manager, "lead", randomUUID(), member(repBId))).status, 404);
    assert.equal((await share(outsider, "lead", sharedLead, member(repBId))).status, 404, "another workspace's member");
    assert.equal((await share(outsider, "lead", sharedLead, member(repBId), elsewhere.id)).status, 404, "another workspace's record");
    assert.equal((await shareRows(sharedLead)).length, 0);
  });

  await t.test("AC-TEN-068: a READ share opens the record; edits and the share list stay closed", async () => {
    assert.equal((await read(repB, "lead", sharedLead)).status, 404);
    const made = ok(await share(manager, "lead", sharedLead, member(repBId)));
    assert.deepEqual([made.granteeType, made.granteeId, made.granteeName, made.access, made.createdByMembershipId], ["MEMBER", repBId, "Bea Grantee", "READ", managerId]);
    const again = ok(await share(manager, "lead", sharedLead, member(repBId)));
    assert.equal(again.shareId, made.shareId, "sharing again with the same access changes nothing");
    const [audit, ...more] = await audits("record.shared");
    assert.equal(more.length, 0, "an unchanged share writes no audit entry");
    assert.deepEqual([audit.entity_type, audit.entity_id, audit.changes.entity, audit.changes.recordId, audit.changes.access], ["record-share", made.shareId, "LEAD", sharedLead, "READ"]);

    assert.equal((await read(repB, "lead", sharedLead)).status, 200);
    assert.ok((await visible(repB, "lead")).includes(sharedLead));
    const found = ok(await call("POST", T.search, { path: path(T.search), as: repB, body: { q: "Sharedlead" } }), 200);
    assert.deepEqual(found.leads.map((hit) => hit.id), [sharedLead]);
    assert.equal((await edit(repB, "lead", sharedLead, { firstName: "Nope" })).status, 403, "READ is not EDIT");
    assert.equal((await shares(repB, "lead", sharedLead)).status, 403, "a share never lets its grantee see or pass on the shares");
    const listed = ok(await shares(manager, "lead", sharedLead), 200);
    assert.deepEqual(listed.map((s) => s.shareId), [made.shareId]);
  });

  await t.test("AC-TEN-066: an EDIT share edits, but never archives, reassigns, converts, merges or shares", async () => {
    const upgraded = ok(await share(manager, "lead", sharedLead, member(repBId, "EDIT")));
    assert.equal(upgraded.access, "EDIT");
    assert.equal((await shareRows(sharedLead)).length, 1, "the access changes in place");
    assert.deepEqual((await audits("record.shared")).at(-1).changes.access, { old: "READ", new: "EDIT" });
    ok(await edit(repB, "lead", sharedLead, { firstName: "Edited" }), 200);
    assert.equal((await archive(repB, "lead", sharedLead)).status, 403);
    assert.equal((await call("POST", T.assign, { path: path(T.assign, { leadId: sharedLead }), as: repB, body: { expectedVersion: await version("lead", sharedLead), ownerMembershipId: repBId } })).status, 403);
    await admin.query("update leads set status = 'QUALIFIED', version = version + 1 where id = $1", [sharedLead]);
    const converting = await call("POST", T.convert, {
      path: path(T.convert, { leadId: sharedLead }),
      as: repB,
      body: { contact: { mode: "create", fields: { lastName: "Sharedlead", email: "sharedlead@example.test" } }, company: { mode: "none" } },
      headers: { "Idempotency-Key": randomUUID() },
    });
    assert.equal(converting.status, 403, JSON.stringify(converting.body));
    assert.equal((await share(repB, "lead", sharedLead, member(repCId))).status, 403);

    // A Manager grantee holds archive, reassign, merge and share rights, but the share reaches none of them.
    ok(await share(owner, "company", sharedCompany, member(loneId, "EDIT")));
    ok(await edit(loneManager, "company", sharedCompany, { name: "Sharedco Ltd" }), 200);
    assert.equal((await archive(loneManager, "company", sharedCompany)).status, 403);
    assert.equal((await edit(loneManager, "company", sharedCompany, { ownerMembershipId: loneId })).status, 403);
    assert.equal((await share(loneManager, "company", sharedCompany, member(repBId))).status, 403);
    assert.equal((await shares(loneManager, "company", sharedCompany)).status, 403);

    ok(await share(owner, "contact", sharedContact, member(loneId, "EDIT")));
    const other = await contact("Sharedcontact twin", loneId);
    const merge = await call("POST", T.contactMerge, {
      path: path(T.contactMerge),
      as: loneManager,
      body: { survivorId: other, loserId: sharedContact, resolution: {}, expectedVersions: { survivor: await version("contact", other), loser: await version("contact", sharedContact) } },
      headers: { "Idempotency-Key": randomUUID().replaceAll("-", "") },
    });
    assert.equal(merge.status, 403, JSON.stringify(merge.body));

    // A team share reaches every member of the team; edits apply, the deal's owner does not change.
    ok(await share(owner, "deal", sharedDeal, { granteeType: "TEAM", granteeId: south, access: "EDIT" }));
    ok(await edit(repC, "deal", sharedDeal, { title: "Shareddeal renamed" }), 200);
    assert.equal((await archive(repC, "deal", sharedDeal)).status, 403);
    assert.equal((await edit(repC, "deal", sharedDeal, { ownerMembershipId: repCId })).status, 403);
  });

  await t.test("AC-TEN-068: lists, search, timeline and export include shared records; reports do not", async () => {
    assert.ok((await visible(repC, "deal")).includes(sharedDeal), "through the team");
    assert.ok(!(await visible(repD, "deal")).includes(sharedDeal), "not for anyone else");
    const found = ok(await call("POST", T.search, { path: path(T.search), as: repC, body: { q: "Shareddeal" } }), 200);
    assert.deepEqual(found.deals.map((hit) => hit.id), [sharedDeal]);
    assert.equal((await call("GET", T.timeline, { path: `${path(T.timeline)}?targetType=deal&targetId=${sharedDeal}`, as: repC })).status, 200);
    assert.equal((await call("GET", T.timeline, { path: `${path(T.timeline)}?targetType=deal&targetId=${sharedDeal}`, as: repD })).status, 404);

    const today = new Date().toISOString().slice(0, 10);
    const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
    const dashboard = ok(await call("GET", T.dashboard, { path: `${path(T.dashboard)}?from=${yearAgo}&to=${today}`, as: repC }), 200);
    assert.equal(dashboard.openPipelineValue.count, 0, "reports follow the role scope only");

    const session = await fetch(`${base}/api/v1/auth/csrf`);
    const token = (await session.json()).data.token;
    const cookie = session.headers.get("set-cookie").split(";")[0];
    const res = await fetch(`${base}/api/v1/workspaces/${ws.id}/exports`, {
      method: "POST",
      headers: { Cookie: `${cookie}; ${loneManager.cookie}`, "Content-Type": "application/json", Origin: origin, "X-CSRF-Token": token },
      body: JSON.stringify({ entity: "COMPANY", columns: ["name"] }),
    });
    assert.equal(res.status, 200);
    const lines = (await res.text()).replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    assert.deepEqual(lines.slice(1), ["Sharedco Ltd"], "the export holds the shared company and nothing else outside the scope");
  });

  await t.test("RLS: shares of another workspace are invisible to the application role", async () => {
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [elsewhere.id]);
      assert.equal((await appRole.query("select count(*)::int as n from record_shares")).rows[0].n, 0);
      await assert.rejects(
        appRole.query("insert into record_shares (workspace_id, entity, record_id, grantee_membership_id, access, created_by_membership_id) values ($1, 'LEAD', $2, $3, 'READ', $4)", [ws.id, sharedLead, repDId, managerId]),
      );
    } finally {
      await appRole.query("rollback");
    }
  });

  await t.test("SHARE_LIMIT and RECORD_CLOSED", async () => {
    const crowded = await company("Crowded", repAId);
    for (let i = 0; i < 50; i += 1) {
      const teamId = await team(`Crowd ${i}`, []);
      await admin.query("insert into record_shares (workspace_id, entity, record_id, grantee_team_id, access, created_by_membership_id) values ($1, 'COMPANY', $2, $3, 'READ', $4)", [ws.id, crowded, teamId, managerId]);
    }
    const full = await share(manager, "company", crowded, member(repBId));
    assert.equal(full.status, 409);
    assert.equal(full.body.error.code, "SHARE_LIMIT");
    const archived = await company("Gone Co", repAId);
    await admin.query("update companies set archived_at = now() where id = $1", [archived]);
    const closed = await share(manager, "company", archived, member(repBId));
    assert.equal(closed.status, 409);
    assert.equal(closed.body.error.code, "RECORD_CLOSED");
  });

  await t.test("AC-TEN-067: revoke, archive, owner change and assignment end shares", async () => {
    const [first] = ok(await shares(manager, "lead", sharedLead), 200);
    assert.equal((await revoke(repB, "lead", sharedLead, first.shareId)).status, 403, "a Rep cannot end a share");
    assert.equal((await revoke(loneManager, "lead", sharedLead, first.shareId)).status, 404);
    ok(await revoke(manager, "lead", sharedLead, first.shareId), 204);
    assert.equal((await revoke(manager, "lead", sharedLead, first.shareId)).status, 404, "already ended");
    assert.deepEqual((await audits("record.unshared")).map((a) => a.entity_id), [first.shareId]);
    assert.equal((await read(repB, "lead", sharedLead)).status, 404);
    assert.ok(!(await visible(repB, "lead")).includes(sharedLead));

    const archivedLater = await contact("Archived later");
    ok(await share(manager, "contact", archivedLater, member(repBId)));
    ok(await archive(owner, "contact", archivedLater), 204);
    assert.equal((await shareRows(archivedLater)).length, 0, "archive");
    ok(await call("POST", `${W}/contacts/{contactId}/restore`, { path: path(`${W}/contacts/{contactId}/restore`, { contactId: archivedLater }), as: owner, body: { expectedVersion: await version("contact", archivedLater) } }), 200);
    assert.equal((await read(repB, "contact", archivedLater)).status, 404, "a restore does not bring a share back");

    assert.equal((await shareRows(sharedCompany)).length, 1);
    ok(await edit(owner, "company", sharedCompany, { ownerMembershipId: repDId }), 200);
    assert.equal((await shareRows(sharedCompany)).length, 0, "owner change");
    assert.equal((await read(loneManager, "company", sharedCompany)).status, 404);

    const assigned = await lead("Assigned later");
    ok(await share(manager, "lead", assigned, member(repBId)));
    ok(await call("POST", T.assign, { path: path(T.assign, { leadId: assigned }), as: owner, body: { expectedVersion: await version("lead", assigned), ownerMembershipId: repDId } }), 200);
    assert.equal((await shareRows(assigned)).length, 0, "lead assignment");
  });

  await t.test("AC-TEN-067: conversion, bulk reassignment and merge end shares", async () => {
    const converted = await lead("Converted later", repAId, "QUALIFIED");
    ok(await share(manager, "lead", converted, member(repBId)));
    ok(await call("POST", T.convert, {
      path: path(T.convert, { leadId: converted }),
      as: owner,
      body: { contact: { mode: "create", fields: { lastName: "Converted later", email: "converted@example.test" } }, company: { mode: "none" } },
      headers: { "Idempotency-Key": randomUUID() },
    }), 200);
    assert.equal((await shareRows(converted)).length, 0, "conversion");

    const moved = await company("Moved Co", repAId);
    const stays = await company("Stays Co", repCId);
    ok(await share(manager, "company", moved, member(repBId)));
    ok(await share(owner, "company", stays, member(repBId)));
    const job = ok(await call("POST", T.reassignments, { path: path(T.reassignments), as: owner, body: { sourceMembershipId: repAId, targetMembershipId: repDId, entities: ["COMPANY"], openOnly: false } }), 202);
    await app.get(Reassignments).run({ workspaceId: ws.id, jobId: job.id });
    assert.equal((await shareRows(moved)).length, 0, "bulk reassignment ends the moved records' shares");
    assert.equal((await shareRows(stays)).length, 1, "and no other record's");

    const loser = await contact("Merged away", repDId);
    const survivor = await contact("Merged into", repDId);
    ok(await share(owner, "contact", loser, member(repBId)));
    ok(await share(owner, "contact", survivor, member(repCId)));
    const merging = ok(await call("POST", T.contactMerge, {
      path: path(T.contactMerge),
      as: owner,
      body: { survivorId: survivor, loserId: loser, resolution: {}, expectedVersions: { survivor: await version("contact", survivor), loser: await version("contact", loser) } },
      headers: { "Idempotency-Key": randomUUID().replaceAll("-", "") },
    }), 202);
    await app.get(Merges).run({ workspaceId: ws.id, jobId: merging.id });
    assert.equal((await shareRows(loser)).length, 0, "the merged-away record's shares end");
    assert.equal((await shareRows(survivor)).length, 1, "the survivor keeps its own");
  });

  await t.test("AC-TEN-067: team deletion and members leaving end shares", async () => {
    assert.equal((await shareRows(sharedDeal)).length, 1);
    ok(await call("DELETE", T.team, { path: path(T.team, { teamId: south }), as: owner }), 204);
    assert.equal((await shareRows(sharedDeal)).length, 0, "team deletion");
    assert.equal((await read(repC, "deal", sharedDeal)).status, 404);

    const toGrantee = await deal("Grantee leaves");
    const fromSharer = await deal("Sharer leaves");
    ok(await share(owner, "deal", toGrantee, member(repBId)));
    ok(await share(manager, "deal", fromSharer, member(repCId)));
    const leave = async (membershipId) => {
      const { rows: [row] } = await admin.query("select version from workspace_memberships where id = $1", [membershipId]);
      return call("PATCH", T.membership, { path: path(T.membership, { membershipId }), as: owner, body: { expectedVersion: row.version, status: "DEACTIVATED" } });
    };
    ok(await leave(repBId), 200);
    assert.equal((await shareRows(toGrantee)).length, 0, "the grantee leaving");
    assert.equal((await shareRows(fromSharer)).length, 1);
    ok(await leave(managerId), 200);
    assert.equal((await shareRows(fromSharer)).length, 0, "the sharer leaving");
    assert.equal((await read(repC, "deal", fromSharer)).status, 404);
  });

  await t.test("BR-ENG-014 a record shared for viewing opens its tasks for reading only", async () => {
    await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [repBId]);
    const seen = { lead: await lead("Tasklead"), contact: await contact("Taskcontact"), company: await company("Taskco"), deal: await deal("Taskdeal") };
    const command = async (as, taskId, kind, body = {}, method = "POST") => {
      const template = kind ? `${W}/tasks/{taskId}/${kind}` : `${W}/tasks/{taskId}`;
      const { version: expectedVersion } = (await admin.query("select version from tasks where id = $1", [taskId])).rows[0];
      return call(method, template, { path: path(template, { taskId }), as, body: { expectedVersion, ...body } });
    };
    for (const [entity, recordId] of Object.entries(seen)) {
      const taskId = await one(`insert into tasks (workspace_id, title, due_at, ${entity}_id, assignee_membership_id) values ($1, 'Call', now() + interval '1 day', $2, $3)`, [ws.id, recordId, repAId]);
      const all = () => [
        command(repB, taskId, "", { title: "Changed" }, "PATCH"),
        command(repB, taskId, "complete"),
        command(repB, taskId, "cancel"),
        command(repB, taskId, "reminders", { remindAt: new Date(Date.now() + 3_600_000).toISOString() }),
      ];
      for (const res of await Promise.all(all())) assert.equal(res.status, 404, "not shared yet");
      ok(await share(owner, entity, recordId, member(repBId, "READ")));
      const [given] = await shareRows(recordId);
      const shown = await call("GET", `${W}/tasks/{taskId}`, { path: path(`${W}/tasks/{taskId}`, { taskId }), as: repB });
      assert.equal(shown.status, 200, "seen with the record");
      for (const res of await Promise.all(all())) assert.deepEqual([res.status, res.body.error?.code], [403, "FORBIDDEN"], entity);
      assert.deepEqual((await admin.query("select title, status, version from tasks where id = $1", [taskId])).rows, [{ title: "Call", status: "PENDING", version: 1 }]);
      // One's own task on such a record stays one's own.
      const own = await one(`insert into tasks (workspace_id, title, due_at, ${entity}_id, assignee_membership_id) values ($1, 'Mine', now() + interval '1 day', $2, $3)`, [ws.id, recordId, repBId]);
      assert.equal((await command(repB, own, "complete")).status, 200);
      ok(await revoke(owner, entity, recordId, given.id), 204);
      ok(await share(owner, entity, recordId, member(repBId, "EDIT")));
      assert.equal((await command(repB, taskId, "complete")).status, 200, "a share for editing allows it");
      assert.equal((await command(repB, taskId, "reopen")).status, 200);
    }
  });
});
