import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  companies: `${W}/companies`,
  company: `${W}/companies/{companyId}`,
  companyRestore: `${W}/companies/{companyId}/restore`,
  companyHints: `${W}/companies/duplicates`,
  contacts: `${W}/contacts`,
  contact: `${W}/contacts/{contactId}`,
  contactRestore: `${W}/contacts/{contactId}/restore`,
  contactHints: `${W}/contacts/duplicates`,
  leads: `${W}/leads`,
  lead: `${W}/leads/{leadId}`,
  leadRestore: `${W}/leads/{leadId}/restore`,
  leadAssign: `${W}/leads/{leadId}/assign`,
  leadTransition: `${W}/leads/{leadId}/transition`,
  leadHints: `${W}/leads/duplicates`,
};

// Permission regression across Customers and Leads (Customers §I, Leads §I, domain model §4). For each role
// (Owner, Admin, Manager, Rep) and each record owner (the Manager, a Rep in the Manager's team, a Rep outside it,
// nobody), every operation is run on a fresh record and its status compared with the specification's tables. A
// refused operation must leave the record unchanged. Complements TC-CUS-003, TC-LEA-003 and TC-LEA-004, which test
// each rule once; this matrix guards every combination against regressions in later milestones.
test("M04 permission regression: every role, record owner and operation", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_m04_permissions_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const people = {
    OWNER: await user("Olga Owner"),
    ADMIN: await user("Ada Admin"),
    MANAGER: await user("Max Manager"),
    REP: await user("Rae Rep"),
    OUTSIDE: await user("Otto Rep"),
  };
  const ws = await workspace("Matrix Co", [
    { user: people.OWNER, role: "OWNER" }, { user: people.ADMIN, role: "ADMIN" }, { user: people.MANAGER, role: "MANAGER" },
    { user: people.REP, role: "REP" }, { user: people.OUTSIDE, role: "REP" },
  ]);
  const [, , managerId, repId, outsideId] = ws.memberships;
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }

  // Record owners, and who can see a record of each (domain model §4: Owner and Admin all; Manager own and team;
  // Rep own; unassigned records only Owner and Admin).
  const owners = { manager: managerId, teamRep: repId, outsideRep: outsideId, unassigned: null };
  const visible = (role, ownerKey) =>
    role === "OWNER" || role === "ADMIN" || (role === "MANAGER" ? ownerKey === "manager" || ownerKey === "teamRep" : ownerKey === "teamRep");
  const roles = ["OWNER", "ADMIN", "MANAGER", "REP"];
  let serial = 0;
  const unique = () => {
    serial += 1;
    return `m${serial}`;
  };

  const kinds = {
    company: {
      create: (ownerMembershipId) => ({ path: T.companies, body: { name: `Matrix ${unique()}`, ownerMembershipId } }),
      one: T.company, restore: T.companyRestore, idName: "companyId", edit: { name: "Renamed Co" }, hints: T.companyHints,
      hintQuery: (record) => ({ name: record.name }), reassign: true,
    },
    contact: {
      create: (ownerMembershipId) => ({ path: T.contacts, body: { lastName: "Matrix", email: `${unique()}@matrix.example`, ownerMembershipId } }),
      one: T.contact, restore: T.contactRestore, idName: "contactId", edit: { firstName: "Renamed" }, hints: T.contactHints,
      hintQuery: (record) => ({ email: record.email }), reassign: true,
    },
    lead: {
      create: (ownerMembershipId) => ({ path: T.leads, body: { lastName: "Matrix", email: `${unique()}@lead.example`, ownerMembershipId } }),
      one: T.lead, restore: T.leadRestore, idName: "leadId", edit: { firstName: "Renamed" }, hints: T.leadHints,
      hintQuery: (record) => ({ email: record.email }), reassign: false,
    },
  };
  const seed = async (kind, ownerKey) => {
    const { path: template, body } = kinds[kind].create(owners[ownerKey]);
    const res = await call("POST", template, { path: path(template, { workspaceId: ws.id }), as: people.OWNER, body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const at = (kind, template, record, suffix = "") =>
    `${path(template, { workspaceId: ws.id, [kinds[kind].idName]: record.id })}${suffix}`;
  const version = async (kind, record) =>
    (await admin.query(`select version from ${kind === "company" ? "companies" : kind === "contact" ? "contacts" : "leads"} where id = $1`, [record.id])).rows[0].version;

  for (const kind of Object.keys(kinds)) {
    const k = kinds[kind];
    await t.test(`${kind}: read, list, edit, archive, restore${k.reassign ? ", reassign" : ", assign, transition"} and hints by role and owner`, async () => {
      const failures = [];
      const check = (label, actual, expected) => {
        if (actual !== expected) failures.push(`${label}: got ${actual}, expected ${expected}`);
      };
      for (const role of roles) {
        const as = people[role];
        for (const ownerKey of Object.keys(owners)) {
          const sees = visible(role, ownerKey);
          const label = (op) => `${kind} ${op} as ${role} on ${ownerKey}`;
          const keyHidden = sees ? 200 : 404;

          // Read by ID and presence in the list (default filters).
          const record = await seed(kind, ownerKey);
          check(label("get"), (await call("GET", k.one, { path: at(kind, k.one, record), as })).status, keyHidden);
          const listPath = k.create(null).path;
          const q = encodeURIComponent(kind === "company" ? record.name : record.email);
          const list = await call("GET", listPath, { path: `${path(listPath, { workspaceId: ws.id })}?limit=100&q=${q}`, as });
          check(label("listed"), list.body.data.some((row) => row.id === record.id), sees);

          // Duplicate hints: always answered; the record is suggested only to those who can see it (AC-CUS-023, AC-LEA-016).
          await redisCommand("DEL", `duplicate-hints:${ws.id}:${ws.memberships[["OWNER", "ADMIN", "MANAGER", "REP"].indexOf(role)]}`);
          const hints = await call("GET", k.hints, { path: `${path(k.hints, { workspaceId: ws.id })}?${new URLSearchParams(k.hintQuery(record))}`, as });
          check(label("hints status"), hints.status, 200);
          check(label("hinted"), hints.body.data.some((row) => row.id === record.id), sees);

          // Edit: visible records only; a refused edit changes nothing.
          const edited = await call("PATCH", k.one, { path: at(kind, k.one, record), as, body: { expectedVersion: 1, ...k.edit } });
          check(label("edit"), edited.status, keyHidden);
          check(label("version after edit"), await version(kind, record), sees ? 2 : 1);

          // Archive: Reps lack the permission (403 for every record); others within visibility.
          const target = await seed(kind, ownerKey);
          const archived = await call("DELETE", k.one, { path: at(kind, k.one, target, "?expectedVersion=1"), as });
          check(label("archive"), archived.status, role === "REP" ? 403 : sees ? 204 : 404);
          check(label("version after archive"), await version(kind, target), role !== "REP" && sees ? 2 : 1);

          // Restore: the same rights as archive (BR-CUS-018, REQ-LEA-005).
          const gone = await seed(kind, ownerKey);
          await call("DELETE", k.one, { path: at(kind, k.one, gone, "?expectedVersion=1"), as: people.OWNER });
          const restored = await call("POST", k.restore, { path: at(kind, k.restore, gone), as, body: { expectedVersion: 2 } });
          check(label("restore"), restored.status, role === "REP" ? 403 : sees ? 200 : 404);
          check(label("version after restore"), await version(kind, gone), role !== "REP" && sees ? 3 : 2);

          if (k.reassign) {
            // Reassign to the Manager: Reps never may (403); others within visibility (BR-CUS-015, REQ-CUS-004).
            const moved = await seed(kind, ownerKey);
            const res = await call("PATCH", k.one, { path: at(kind, k.one, moved), as, body: { expectedVersion: 1, ownerMembershipId: managerId } });
            const wasManagers = ownerKey === "manager";
            check(label("reassign"), res.status, !sees ? 404 : role === "REP" ? 403 : 200);
            check(label("version after reassign"), await version(kind, moved), sees && role !== "REP" && !wasManagers ? 2 : 1);
          } else {
            // Assign to the Manager: Reps lack leads.assign (403); others within visibility (BR-LEA-016).
            const moved = await seed(kind, ownerKey);
            const res = await call("POST", T.leadAssign, { path: at(kind, T.leadAssign, moved), as, body: { expectedVersion: 1, ownerMembershipId: managerId } });
            check(label("assign"), res.status, role === "REP" ? 403 : sees ? 200 : 404);
            // Transition: the edit right (leads.update) within visibility.
            const stepped = await seed(kind, ownerKey);
            const step = await call("POST", T.leadTransition, { path: at(kind, T.leadTransition, stepped), as, body: { expectedVersion: 1, toStatus: "CONTACTED" } });
            check(label("transition"), step.status, keyHidden);
            check(label("version after transition"), await version(kind, stepped), sees ? 2 : 1);
          }
        }
      }
      assert.deepEqual(failures, []);
    });

    await t.test(`${kind}: who may create a record for which owner`, async () => {
      // BR-CUS-015, BR-LEA-016: Owner and Admin any active member or none; Manager members in scope; Rep only themselves.
      const expected = {
        OWNER: { omitted: 201, manager: 201, teamRep: 201, outsideRep: 201, unassigned: 201 },
        ADMIN: { omitted: 201, manager: 201, teamRep: 201, outsideRep: 201, unassigned: 201 },
        MANAGER: { omitted: 201, manager: 201, teamRep: 201, outsideRep: 403, unassigned: 403 },
        REP: { omitted: 201, manager: 403, teamRep: 201, outsideRep: 403, unassigned: 403 },
      };
      const failures = [];
      for (const role of roles) {
        for (const [ownerKey, status] of Object.entries(expected[role])) {
          const { path: template, body } = k.create(ownerKey === "omitted" ? undefined : owners[ownerKey]);
          const before = Number((await admin.query(`select count(*) from ${kind === "company" ? "companies" : kind === "contact" ? "contacts" : "leads"}`)).rows[0].count);
          const res = await call("POST", template, { path: path(template, { workspaceId: ws.id }), as: people[role], body });
          if (res.status !== status) failures.push(`${kind} create as ${role} for ${ownerKey}: got ${res.status}, expected ${status}`);
          const after = Number((await admin.query(`select count(*) from ${kind === "company" ? "companies" : kind === "contact" ? "contacts" : "leads"}`)).rows[0].count);
          if (after - before !== (status === 201 ? 1 : 0)) failures.push(`${kind} create as ${role} for ${ownerKey}: ${after - before} rows written`);
          if (res.status === 201 && ownerKey === "omitted") {
            const own = ws.memberships[["OWNER", "ADMIN", "MANAGER", "REP"].indexOf(role)];
            if (res.body.data.ownerMembershipId !== own) failures.push(`${kind} create as ${role}: owner defaults to the creator`);
          }
        }
      }
      assert.deepEqual(failures, []);
    });
  }
});
