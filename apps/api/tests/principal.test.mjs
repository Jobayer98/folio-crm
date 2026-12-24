import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { append } from "../dist/audit/public.js";
import { createApp } from "../dist/app.js";
import { Database } from "../dist/platform/database.js";
import { outbox } from "../dist/platform/outbox.js";
import {
  PrincipalResolvers,
  assertGrantableCeiling,
  auditActorOf,
  delegablePermissions,
  eventActorOf,
  principalCan,
  principalScope,
} from "../dist/tenancy/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const migrations = join(root, "packages/database/migrations");
const requireDb = createRequire(join(root, "packages/database/package.json"));

const status = (error) => error?.getStatus?.();
const actor = (role) => ({ workspaceId: randomUUID(), membershipId: randomUUID(), userId: randomUUID(), role });
const integration = (workspaceId, ceiling, extra = {}) => ({
  kind: "INTEGRATION", workspaceId, id: randomUUID(), source: "API_KEY", ceiling: new Set(ceiling), visibility: "NONE", label: "Website form key", ...extra,
});

// TC-PLT-013 AC-PLT-036: a ceiling is a subset of the creator's permissions and of the delegable list.
test("TC-PLT-013 AC-PLT-036 ceilings a creator may and may not grant", () => {
  assert.equal(delegablePermissions.size, 19);
  assert.doesNotThrow(() => assertGrantableCeiling(actor("REP"), ["leads.create", "leads.read"], "NONE"));
  // Not delegable, even for an Owner who holds it.
  for (const permission of ["leads.archive", "members.role.update", "workspace.erase", "audit.read", "leads.convert"]) {
    assert.throws(() => assertGrantableCeiling(actor("OWNER"), [permission], "NONE"), (e) => status(e) === 400, permission);
  }
  // Delegable but not held: a Rep cannot assign leads.
  assert.throws(() => assertGrantableCeiling(actor("REP"), ["leads.assign"], "NONE"), (e) => status(e) === 403);
  // Workspace-wide visibility only from a creator who sees the whole workspace.
  for (const role of ["MANAGER", "REP"]) assert.throws(() => assertGrantableCeiling(actor(role), ["leads.read"], "WORKSPACE"), (e) => status(e) === 403);
  for (const role of ["OWNER", "ADMIN"]) assert.doesNotThrow(() => assertGrantableCeiling(actor(role), ["leads.read"], "WORKSPACE"));
});

test("TC-PLT-013 principalCan: role matrix for members, ceiling and delegable list for the rest", () => {
  const member = { kind: "MEMBER", ...actor("REP") };
  assert.equal(principalCan(member, "leads.create"), true);
  assert.equal(principalCan(member, "leads.archive"), false);
  // A ceiling that somehow holds a non-delegable permission still does not grant it.
  const wide = integration(randomUUID(), ["leads.create", "leads.archive"]);
  assert.equal(principalCan(wide, "leads.create"), true);
  assert.equal(principalCan(wide, "leads.archive"), false);
  assert.equal(principalCan(wide, "leads.read"), false);
});

test("TC-PLT-013 principals in a real unit of work", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_principal_test");
  const app = await createApp();
  cleanup.push(() => app.close());
  const database = app.get(Database);
  const resolvers = app.get(PrincipalResolvers);
  const owner = await user("Olga Owner");
  const ws = await workspace("Principal Co", [{ user: owner, role: "OWNER" }]);
  // The stored state a resolver reads: which keys are live and what each may do.
  const store = new Map();
  resolvers.register({
    name: "test.api-key",
    kind: "INTEGRATION",
    reconfirm: async (_tx, principal) => {
      const row = store.get(principal.id);
      return row ? { ...principal, ceiling: new Set(row.ceiling), visibility: row.visibility } : null;
    },
  });
  assert.throws(() => resolvers.register({ name: "test.api-key", kind: "INTEGRATION", reconfirm: async () => null }));
  // Start-up freezes the registry (BR-PLT-007): resolvers register before it, as modules do.
  await app.init();
  assert.throws(() => resolvers.register({ name: "test.late", kind: "INTEGRATION", reconfirm: async () => null }), /after start-up/);
  const audits = async () => Number((await admin.query("select count(*) from audit_logs where workspace_id = $1", [ws.id])).rows[0].count);

  // A command: reconfirm, then write. A refusal rolls the whole unit of work back.
  const command = (principal, permission) =>
    database.run({ workspaceId: ws.id }, async (tx) => {
      await append(tx, { type: "SYSTEM", workspaceId: ws.id }, { action: "lead.created", entityType: "lead", entityId: randomUUID(), changes: {} });
      const current = await resolvers.reconfirm(tx, principal, "test.api-key", permission);
      await append(tx, auditActorOf(current), { action: "lead.created", entityType: "lead", entityId: randomUUID(), changes: {} });
      return current;
    });

  await t.test("AC-PLT-035 a ceiling without the permission is refused inside the unit of work", async () => {
    const key = integration(ws.id, ["leads.read"]);
    store.set(key.id, { ceiling: ["leads.read"], visibility: "NONE" });
    const before = await audits();
    await assert.rejects(command(key, "leads.create"), (e) => status(e) === 403);
    assert.equal(await audits(), before, "nothing written");
  });

  await t.test("AC-PLT-035 a key revoked before the command commits is refused", async () => {
    const key = integration(ws.id, ["leads.create"]);
    store.set(key.id, { ceiling: ["leads.create"], visibility: "NONE" });
    assert.equal((await command(key, "leads.create")).id, key.id);
    store.delete(key.id);
    const before = await audits();
    await assert.rejects(command(key, "leads.create"), (e) => status(e) === 403 && e.getResponse().error.code === "PRINCIPAL_REVOKED");
    assert.equal(await audits(), before);
  });

  await t.test("AC-PLT-035 a principal's claimed ceiling is ignored: the stored one decides", async () => {
    const key = integration(ws.id, ["leads.create", "leads.update"]);
    store.set(key.id, { ceiling: ["leads.read"], visibility: "NONE" });
    await assert.rejects(command(key, "leads.create"), (e) => status(e) === 403);
    // Another workspace's ID, or a resolver nobody registered, is refused too.
    await assert.rejects(command({ ...key, workspaceId: randomUUID() }, "leads.read"), (e) => status(e) === 403);
    await assert.rejects(
      database.run({ workspaceId: ws.id }, (tx) => resolvers.reconfirm(tx, key, "nobody.registered", "leads.read")),
      (e) => status(e) === 403,
    );
  });

  await t.test("AC-PLT-035 no route turns request input into a principal", async () => {
    const base = await (async () => {
      await app.listen(await freePort(), "127.0.0.1");
      return app.getUrl();
    })();
    const call = await client(base);
    // Claims in a header or body change nothing: the caller is still the authenticated member, and without a session
    // the request is refused.
    const res = await call("GET", "/api/v1/workspaces/{workspaceId}", {
      path: `/api/v1/workspaces/${ws.id}`,
      headers: { "X-Principal": JSON.stringify(integration(ws.id, ["leads.read"])), "X-Api-Key": "anything" },
    });
    assert.equal(res.status, 401);
  });

  await t.test("visibility: workspace-wide or none for non-members", async () => {
    await database.run({ workspaceId: ws.id }, async (tx) => {
      const everyone = await principalScope(tx, integration(ws.id, ["leads.read"], { visibility: "WORKSPACE" }), "leads.read");
      assert.equal(everyone.all, true);
      const none = await principalScope(tx, integration(ws.id, ["leads.read"]), "leads.read");
      assert.equal(none.all, false);
      for (const id of ws.memberships) assert.equal(none.allows(id), false);
      assert.equal(none.allows(null), false);
      // A permission outside the ceiling reaches nothing, even with workspace-wide visibility.
      const outside = await principalScope(tx, integration(ws.id, [], { visibility: "WORKSPACE" }), "leads.read");
      assert.equal(outside.all, false);
      for (const id of ws.memberships) assert.equal(outside.allows(id), false);
    });
  });

  await t.test("AC-PLT-037 audit entries and events carry kind, ID and label", async () => {
    const rule = { kind: "AUTOMATION", workspaceId: ws.id, id: randomUUID(), ruleVersionId: randomUUID(), runId: randomUUID(), ceiling: new Set(), visibility: "NONE", label: "Route web leads" };
    const key = integration(ws.id, ["leads.create"], { label: "Meta Lead Ads · Page Acme" });
    const entityId = randomUUID();
    const [eventId, ruleEventId] = await database.run({ workspaceId: ws.id }, async (tx) => {
      await append(tx, auditActorOf(key), { action: "lead.created", entityType: "lead", entityId, changes: {} });
      await append(tx, auditActorOf(rule), { action: "lead.assigned", entityType: "lead", entityId, changes: {} });
      const a = await outbox.add(tx, { type: "leads.lead-created", version: 1, payload: { leadId: entityId }, ...eventActorOf(key) });
      const b = await outbox.add(tx, { type: "leads.lead-assigned", version: 1, payload: { leadId: entityId }, ...eventActorOf(rule), causationDepth: 1, originRunId: rule.runId });
      return [a, b];
    });
    const { rows } = await admin.query("select actor_type, actor_id, actor_label, actor_membership_id from audit_logs where entity_id = $1 order by action", [entityId]);
    assert.deepEqual(rows, [
      { actor_type: "AUTOMATION", actor_id: rule.id, actor_label: "Route web leads", actor_membership_id: null },
      { actor_type: "INTEGRATION", actor_id: key.id, actor_label: "Meta Lead Ads · Page Acme", actor_membership_id: null },
    ]);
    const events = (await admin.query("select id, actor_kind, actor_id, actor_membership_id, causation_depth, origin_run_id from outbox_events where id = any($1)", [[eventId, ruleEventId]])).rows;
    const byId = Object.fromEntries(events.map((row) => [row.id, row]));
    assert.deepEqual(byId[eventId], { id: eventId, actor_kind: "INTEGRATION", actor_id: key.id, actor_membership_id: null, causation_depth: 0, origin_run_id: null });
    assert.deepEqual(byId[ruleEventId], { id: ruleEventId, actor_kind: "AUTOMATION", actor_id: rule.id, actor_membership_id: null, causation_depth: 1, origin_run_id: rule.runId });
    // Members and the system keep their kinds.
    const [memberId] = (await admin.query("select id from workspace_memberships where workspace_id = $1", [ws.id])).rows.map((r) => r.id);
    const system = await database.run({ workspaceId: ws.id }, (tx) => outbox.add(tx, { type: "leads.lead-created", version: 1, payload: {}, actorMembershipId: null }));
    const member = await database.run({ workspaceId: ws.id }, (tx) => outbox.add(tx, { type: "leads.lead-created", version: 1, payload: {}, actorMembershipId: memberId }));
    const kinds = (await admin.query("select id, actor_kind from outbox_events where id = any($1)", [[system, member]])).rows;
    assert.deepEqual(Object.fromEntries(kinds.map((r) => [r.id, r.actor_kind])), { [system]: "SYSTEM", [member]: "MEMBER" });
  });

  await t.test("AC-PLT-037 the database refuses an actor without its identity", async () => {
    const insert = (type, membership, id, label) =>
      admin.query(
        "insert into audit_logs (workspace_id, actor_type, actor_membership_id, actor_id, actor_label, action, entity_type, entity_id, changes) values ($1, $2, $3, $4, $5, 'lead.created', 'lead', $6, '{}')",
        [ws.id, type, membership, id, label, randomUUID()],
      );
    await assert.rejects(insert("INTEGRATION", null, null, null), /audit_logs_actor_identity/);
    await assert.rejects(insert("INTEGRATION", null, randomUUID(), null), /audit_logs_actor_identity/);
    await assert.rejects(insert("SYSTEM", null, randomUUID(), "x"), /audit_logs_actor_identity/);
    await assert.rejects(insert("AUTOMATION", null, randomUUID(), "x".repeat(101)), /audit_logs_actor_label/);
    await assert.rejects(insert("ROBOT", null, null, null), /audit_logs_actor_kind/);
    await assert.rejects(
      admin.query("insert into outbox_events (workspace_id, type, version, payload, actor_kind) values ($1, 'leads.lead-created', 1, '{}', 'ROBOT')", [ws.id]),
      /outbox_events_actor_kind/,
    );
    // The application refuses an empty or oversized label, and the unit of work rolls back.
    const before = Number((await admin.query("select count(*) from audit_logs where workspace_id = $1", [ws.id])).rows[0].count);
    for (const label of ["", "x".repeat(101)]) {
      await assert.rejects(
        database.run({ workspaceId: ws.id }, (tx) =>
          append(tx, { type: "INTEGRATION", workspaceId: ws.id, id: randomUUID(), label }, { action: "lead.created", entityType: "lead", entityId: randomUUID(), changes: {} }),
        ),
      );
    }
    assert.equal(Number((await admin.query("select count(*) from audit_logs where workspace_id = $1", [ws.id])).rows[0].count), before);
  });
});

// AC-PLT-037 backfill: rows written before the migration become MEMBER or SYSTEM, and audit rows keep their meaning.
test("TC-PLT-013 AC-PLT-037 the principal-kinds migration backfills existing events", async (t) => {
  const { admin, cleanup } = await startStack(t, "folio_principal_backfill_test", { migrate: false });
  // Apply every migration before 0033 from a copy of the folder with the journal cut there.
  const folder = mkdtempSync(join(tmpdir(), "folio-migrations-"));
  cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(migrations, folder, { recursive: true });
  const journalPath = join(folder, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const cut = journal.entries.findIndex((entry) => entry.tag === "0033_principal_kinds");
  assert.ok(cut > 0);
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut) }));
  const { drizzle } = requireDb("drizzle-orm/node-postgres");
  const { migrate } = requireDb("drizzle-orm/node-postgres/migrator");
  await migrate(drizzle(admin), { migrationsFolder: folder });

  const owner = randomUUID();
  await admin.query("insert into users (id, normalized_email, name, password_hash, verified_at) values ($1, 'b@example.test', 'B', '$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA', now())", [owner]);
  const ws = (await admin.query("insert into workspaces (name, currency, timezone, created_by_user_id) values ('Old Co', 'EUR', 'UTC', $1) returning id", [owner])).rows[0].id;
  const member = (await admin.query("insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, 'OWNER') returning id", [ws, owner])).rows[0].id;
  const byMember = (await admin.query("insert into outbox_events (workspace_id, type, version, payload, actor_membership_id) values ($1, 'leads.lead-created', 1, '{}', $2) returning id", [ws, member])).rows[0].id;
  const bySystem = (await admin.query("insert into outbox_events (workspace_id, type, version, payload) values ($1, 'leads.lead-created', 1, '{}') returning id", [ws])).rows[0].id;
  await admin.query("insert into audit_logs (workspace_id, actor_type, actor_membership_id, action, entity_type, entity_id, changes) values ($1, 'MEMBER', $2, 'lead.created', 'lead', $3, '{}')", [ws, member, randomUUID()]);

  await exec(process.execPath, ["packages/database/dist/migrate.js"], { cwd: root });
  const kinds = (await admin.query("select id, actor_kind, causation_depth from outbox_events")).rows;
  assert.deepEqual(Object.fromEntries(kinds.map((r) => [r.id, [r.actor_kind, r.causation_depth]])), { [byMember]: ["MEMBER", 0], [bySystem]: ["SYSTEM", 0] });
  const checks = (await admin.query("select conname, convalidated from pg_constraint where conrelid = 'audit_logs'::regclass and conname like 'audit_logs_actor%' order by conname")).rows;
  assert.deepEqual(checks, [
    { conname: "audit_logs_actor_identity", convalidated: true },
    { conname: "audit_logs_actor_kind", convalidated: true },
    { conname: "audit_logs_actor_label", convalidated: true },
    { conname: "audit_logs_actor_membership_fk", convalidated: true },
    { conname: "audit_logs_actor_run", convalidated: true },
  ]);
});
