import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const migrations = join(root, "packages/database/migrations");
const requireDb = createRequire(join(root, "packages/database/package.json"));

const T = {
  sets: "/api/v1/workspaces/{workspaceId}/option-sets",
  options: "/api/v1/workspaces/{workspaceId}/option-sets/{setId}/options",
  order: "/api/v1/workspaces/{workspaceId}/option-sets/{setId}/options/order",
  option: "/api/v1/workspaces/{workspaceId}/option-sets/{setId}/options/{key}",
  archive: "/api/v1/workspaces/{workspaceId}/option-sets/{setId}/options/{key}/archive",
  restore: "/api/v1/workspaces/{workspaceId}/option-sets/{setId}/options/{key}/restore",
  leads: "/api/v1/workspaces/{workspaceId}/leads",
  lead: "/api/v1/workspaces/{workspaceId}/leads/{leadId}",
  companies: "/api/v1/workspaces/{workspaceId}/companies",
  company: "/api/v1/workspaces/{workspaceId}/companies/{companyId}",
  contacts: "/api/v1/workspaces/{workspaceId}/contacts",
  contact: "/api/v1/workspaces/{workspaceId}/contacts/{contactId}",
  hook: "/api/v1/workspaces/{workspaceId}/integrations/connections/webhook",
  sources: "/api/v1/workspaces/{workspaceId}/capture-sources",
};
const seededSources = ["WEBSITE", "REFERRAL", "PHONE", "EMAIL", "WALK_IN", "EVENT", "SOCIAL_MEDIA", "ADVERTISING", "PARTNER", "OTHER"];

// TC-CFG-001 (pick lists) and TC-CFG-004 (lifecycle stage, lead sources as a pick list).
// Covers AC-CFG-001, AC-CFG-002, AC-CFG-003, AC-CFG-016 and AC-CFG-017.
test("TC-CFG-001 pick lists", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_customization_options_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent(values[key]));

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const ws = await workspace("Options Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" },
  ]);
  const other = await workspace("Other Ltd", [{ user: owner, role: "OWNER" }]);

  const list = (as = rep, query = "?includeArchived=true", workspaceId = ws.id) =>
    call("GET", T.sets, { path: `${path(T.sets, { workspaceId })}${query}`, as });
  const sets = async (workspaceId = ws.id) => {
    const res = await list(owner, "?includeArchived=true", workspaceId);
    assert.equal(res.status, 200);
    return Object.fromEntries(res.body.data.map((set) => [set.purpose, set]));
  };
  const at = (template, setId, key) => path(template, { workspaceId: ws.id, setId, key });
  const add = (setId, body, as = adminUser) => call("POST", T.options, { path: at(T.options, setId), as, body });
  const rename = (setId, key, body, as = adminUser) => call("PATCH", T.option, { path: at(T.option, setId, key), as, body });
  const reorder = (setId, keys, as = adminUser) => call("PUT", T.order, { path: at(T.order, setId), as, body: { keys } });
  const move = (kind, setId, key, expectedVersion, as = adminUser) =>
    call("POST", T[kind], { path: at(T[kind], setId, key), as, body: { expectedVersion } });
  const optionOf = (set, key) => set.options.find((option) => option.key === key);
  const audit = async (setId) =>
    (await admin.query("select action, changes from audit_logs where entity_id = $1 order by occurred_at, id", [setId])).rows;
  const createLead = (body, as = owner) =>
    call("POST", T.leads, { path: path(T.leads, { workspaceId: ws.id }), as, body: { lastName: "Person", email: `${randomUUID()}@example.test`, ...body } });
  const createCompany = (body, as = owner) => call("POST", T.companies, { path: path(T.companies, { workspaceId: ws.id }), as, body });
  const createContact = (body, as = owner) =>
    call("POST", T.contacts, { path: path(T.contacts, { workspaceId: ws.id }), as, body: { lastName: "Person", email: `${randomUUID()}@example.test`, ...body } });

  let initial;
  await t.test("every member reads both lists, seeded once on first use", async () => {
    const res = await list(rep, "");
    assert.equal(res.status, 200);
    const byPurpose = Object.fromEntries(res.body.data.map((set) => [set.purpose, set]));
    assert.deepEqual(byPurpose.LEAD_SOURCE.options.map((o) => o.key), seededSources);
    assert.equal(byPurpose.LEAD_SOURCE.kind, "SYSTEM");
    assert.deepEqual(byPurpose.LIFECYCLE_STAGE.options.map((o) => [o.key, o.label]), [
      ["PROSPECT", "Prospect"],
      ["CUSTOMER", "Customer"],
      ["FORMER_CUSTOMER", "Former customer"],
    ]);
    // Reading again does not seed twice.
    await list(manager, "");
    assert.equal(Number((await admin.query("select count(*) from option_sets where workspace_id = $1", [ws.id])).rows[0].count), 2);
    const filtered = await list(rep, "?purpose=LIFECYCLE_STAGE");
    assert.deepEqual(filtered.body.data.map((set) => set.purpose), ["LIFECYCLE_STAGE"]);
    assert.equal((await list(rep, "?purpose=NOPE")).status, 400);
    assert.equal((await list(rep, "?extra=1")).status, 400);
    initial = await sets();
  });

  await t.test("AC-CFG-001 an Admin adds, renames and reorders; keys never change and each change is audited", async () => {
    const setId = initial.LEAD_SOURCE.id;
    const added = await add(setId, { key: "PACKAGING_EXPO_2026", label: "  Packaging Expo 2026 " });
    assert.equal(added.status, 201);
    const expo = optionOf(added.body.data, "PACKAGING_EXPO_2026");
    assert.deepEqual([expo.label, expo.position, expo.archived, expo.version], ["Packaging Expo 2026", 10, false, 1]);

    const renamed = await rename(setId, "PACKAGING_EXPO_2026", { expectedVersion: 1, label: "Expo 2026" });
    assert.equal(renamed.status, 200);
    assert.equal(optionOf(renamed.body.data, "PACKAGING_EXPO_2026").label, "Expo 2026");
    assert.equal(optionOf(renamed.body.data, "PACKAGING_EXPO_2026").version, 2);
    // A stale version is a conflict, and nothing changes.
    assert.equal((await rename(setId, "PACKAGING_EXPO_2026", { expectedVersion: 1, label: "Old" })).status, 409);

    const keys = ["PACKAGING_EXPO_2026", ...seededSources];
    const reordered = await reorder(setId, keys);
    assert.equal(reordered.status, 200);
    assert.deepEqual(reordered.body.data.options.filter((o) => !o.archived).map((o) => o.key), keys);
    assert.deepEqual(reordered.body.data.options.map((o) => o.position), keys.map((_, index) => index));

    const rows = await audit(setId);
    assert.deepEqual(rows.map((row) => row.action), ["option.added", "option.updated", "option.reordered"]);
    assert.equal(rows[0].changes.set, "LEAD_SOURCE");
    assert.equal(rows[0].changes.key, "PACKAGING_EXPO_2026");
    assert.deepEqual(rows[1].changes.label, { old: "Packaging Expo 2026", new: "Expo 2026" });
  });

  await t.test("input is checked at the boundary", async () => {
    const setId = initial.LEAD_SOURCE.id;
    for (const body of [
      { key: "lower", label: "Lower" },
      { key: "A".repeat(41), label: "Long key" },
      { key: "", label: "No key" },
      { key: "BLANK", label: "   " },
      { key: "LONG", label: "x".repeat(61) },
      { key: "CTRL", label: "Bad\u0007" },
      { key: "EXTRA", label: "Extra", position: 1 },
    ]) {
      const res = await add(setId, body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.equal((await rename(setId, "WEBSITE", { label: "No version" })).status, 400);
    assert.equal((await reorder(setId, ["WEBSITE", "WEBSITE"])).status, 400);
    // Every active key exactly once: a missing or unknown key is refused.
    assert.equal((await reorder(setId, seededSources)).status, 400);
    assert.equal((await reorder(setId, [...seededSources, "PACKAGING_EXPO_2026", "NOPE"])).status, 400);
    assert.equal((await rename(setId, "NOPE", { expectedVersion: 1, label: "Nope" })).status, 404);
    assert.equal((await rename(setId, "bad key", { expectedVersion: 1, label: "Nope" })).status, 404);
    assert.equal((await add(randomUUID(), { key: "X", label: "X" })).status, 404);
    // Another workspace's set is not found from this one.
    const foreign = (await sets(other.id)).LEAD_SOURCE.id;
    assert.equal((await add(foreign, { key: "X", label: "X" })).status, 404);
  });

  await t.test("AC-CFG-002 duplicates, the last active option and the limit are refused with their codes", async () => {
    const setId = initial.LEAD_SOURCE.id;
    const dupKey = await add(setId, { key: "WEBSITE", label: "Web two" });
    assert.equal(dupKey.status, 409);
    assert.equal(dupKey.body.error.code, "OPTION_EXISTS");
    const dupLabel = await add(setId, { key: "WEB_TWO", label: " website " });
    assert.equal(dupLabel.status, 409);
    assert.equal(dupLabel.body.error.code, "OPTION_EXISTS");
    const current = await sets();
    const referral = optionOf(current.LEAD_SOURCE, "REFERRAL");
    const renameTaken = await rename(setId, "REFERRAL", { expectedVersion: referral.version, label: "Phone" });
    assert.equal(renameTaken.status, 409);
    assert.equal(renameTaken.body.error.code, "OPTION_EXISTS");

    // An archived option's key stays taken, and its label is free again; restoring then meets the label rule.
    const archived = await move("archive", setId, "REFERRAL", referral.version);
    assert.equal(archived.status, 200);
    assert.equal(optionOf(archived.body.data, "REFERRAL").archived, true);
    assert.equal((await add(setId, { key: "REFERRAL", label: "Referral again" })).body.error.code, "OPTION_EXISTS");
    const reused = await add(setId, { key: "REFERRAL_NEW", label: "Referral" });
    assert.equal(reused.status, 201);
    const blocked = await move("restore", setId, "REFERRAL", referral.version + 1);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "OPTION_EXISTS");
    const renamedNew = await rename(setId, "REFERRAL_NEW", { expectedVersion: 1, label: "Referral (new)" });
    assert.equal(renamedNew.status, 200);
    const restored = await move("restore", setId, "REFERRAL", referral.version + 1);
    assert.equal(restored.status, 200);
    const back = optionOf(restored.body.data, "REFERRAL");
    assert.equal(back.archived, false);
    assert.equal(back.position, Math.max(...restored.body.data.options.filter((o) => !o.archived).map((o) => o.position)));
    // Restoring an active option changes nothing.
    const again = await move("restore", setId, "REFERRAL", back.version);
    assert.equal(again.status, 200);
    assert.equal(optionOf(again.body.data, "REFERRAL").version, back.version);
    assert.equal((await move("archive", setId, "REFERRAL", 1)).status, 409);

    // The last active option of a list stays.
    const stages = (await sets()).LIFECYCLE_STAGE;
    for (const key of ["PROSPECT", "CUSTOMER"]) {
      assert.equal((await move("archive", stages.id, key, optionOf(stages, key).version)).status, 200);
    }
    const last = await move("archive", stages.id, "FORMER_CUSTOMER", 1);
    assert.equal(last.status, 409);
    assert.equal(last.body.error.code, "LAST_ACTIVE_OPTION");
    for (const key of ["PROSPECT", "CUSTOMER"]) {
      assert.equal((await move("restore", stages.id, key, 2)).status, 200);
    }

    // 100 options at most, archived ones included.
    const fresh = await sets();
    let count = fresh.LEAD_SOURCE.options.length;
    while (count < 100) {
      assert.equal((await add(setId, { key: `FILL_${count}`, label: `Fill ${count}` })).status, 201);
      count += 1;
    }
    const full = await add(setId, { key: "ONE_TOO_MANY", label: "One too many" });
    assert.equal(full.status, 409);
    assert.equal(full.body.error.code, "OPTION_LIMIT");
    const filled = await sets();
    const fill = optionOf(filled.LEAD_SOURCE, "FILL_99");
    assert.equal((await move("archive", setId, "FILL_99", fill.version)).status, 200);
    assert.equal((await add(setId, { key: "ONE_TOO_MANY", label: "One too many" })).body.error.code, "OPTION_LIMIT");
  });

  await t.test("AC-CFG-002 an option that a capture source uses as its default cannot be archived", async () => {
    const hook = await call("POST", T.hook, {
      path: path(T.hook, { workspaceId: ws.id }),
      as: owner,
      body: { displayName: "Form" },
      headers: { "Idempotency-Key": randomUUID() },
    });
    assert.equal(hook.status, 201);
    const created = await call("POST", T.sources, {
      path: path(T.sources, { workspaceId: ws.id }),
      as: adminUser,
      body: { connectionId: hook.body.data.connection.id, displayName: "Expo form", leadSource: "PACKAGING_EXPO_2026" },
      headers: { "Idempotency-Key": randomUUID() },
    });
    assert.equal(created.status, 201, "a custom lead source is usable at once");
    const current = await sets();
    const expo = optionOf(current.LEAD_SOURCE, "PACKAGING_EXPO_2026");
    const refused = await move("archive", current.LEAD_SOURCE.id, "PACKAGING_EXPO_2026", expo.version);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, "OPTION_IN_USE_AS_DEFAULT");
    assert.equal(refused.body.error.details.uses, "1");
    assert.equal(optionOf((await sets()).LEAD_SOURCE, "PACKAGING_EXPO_2026").archived, false);
    // An archived source no longer counts.
    const source = created.body.data;
    assert.equal(
      (await call("POST", `${T.sources}/{sourceId}/archive`, {
        path: `${path(T.sources, { workspaceId: ws.id })}/${source.id}/archive`,
        as: adminUser,
        body: { expectedVersion: source.version },
      })).status,
      200,
    );
    assert.equal((await move("archive", current.LEAD_SOURCE.id, "PACKAGING_EXPO_2026", expo.version)).status, 200);
    // A capture source cannot take an archived or unknown lead source.
    const refusedSource = await call("POST", T.sources, {
      path: path(T.sources, { workspaceId: ws.id }),
      as: adminUser,
      body: { connectionId: hook.body.data.connection.id, displayName: "Old expo", leadSource: "PACKAGING_EXPO_2026" },
      headers: { "Idempotency-Key": randomUUID() },
    });
    assert.equal(refusedSource.status, 400);
    assert.ok(refusedSource.body.error.details.leadSource);
  });

  await t.test("AC-CFG-003 Managers and Reps cannot change a list, and nothing changes", async () => {
    const before = await sets();
    const setId = before.LIFECYCLE_STAGE.id;
    const prospect = optionOf(before.LIFECYCLE_STAGE, "PROSPECT");
    for (const as of [manager, rep]) {
      assert.equal((await add(setId, { key: "LEAD", label: "Lead" }, as)).status, 403);
      assert.equal((await rename(setId, "PROSPECT", { expectedVersion: prospect.version, label: "P" }, as)).status, 403);
      assert.equal((await reorder(setId, ["FORMER_CUSTOMER", "CUSTOMER", "PROSPECT"], as)).status, 403);
      assert.equal((await move("archive", setId, "PROSPECT", prospect.version, as)).status, 403);
      assert.equal((await move("restore", setId, "PROSPECT", prospect.version, as)).status, 403);
    }
    assert.deepEqual(await sets(), before);
    // An Owner can, like an Admin.
    assert.equal((await add(setId, { key: "PARTNER", label: "Partner" }, owner)).status, 201);
  });

  await t.test("two Admins adding at once both land with distinct positions", async () => {
    const setId = initial.LIFECYCLE_STAGE.id;
    const [a, b] = await Promise.all([add(setId, { key: "CHURN_RISK", label: "Churn risk" }), add(setId, { key: "CHAMPION", label: "Champion" }, owner)]);
    assert.deepEqual([a.status, b.status], [201, 201]);
    const positions = (await sets()).LIFECYCLE_STAGE.options.filter((o) => !o.archived).map((o) => o.position);
    assert.equal(new Set(positions).size, positions.length);
    const [c, d] = await Promise.all([add(setId, { key: "SAME", label: "Same" }), add(setId, { key: "SAME", label: "Same" }, owner)]);
    assert.deepEqual([c.status, d.status].sort(), [201, 409]);
  });

  await t.test("AC-CFG-016 lifecycle stages on contacts and companies: filter, archived values kept on edit", async () => {
    const acme = await createCompany({ name: "Acme", lifecycleStage: "CUSTOMER" });
    assert.equal(acme.status, 201);
    assert.equal(acme.body.data.lifecycleStage, "CUSTOMER");
    const blank = await createCompany({ name: "Blank Ltd" });
    assert.equal(blank.body.data.lifecycleStage, null);
    const unknown = await createCompany({ name: "Nope", lifecycleStage: "NOT_A_STAGE" });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error.code, "INVALID_INPUT");
    assert.ok(unknown.body.error.details.lifecycleStage);
    assert.equal((await createCompany({ name: "Bad", lifecycleStage: "lower" })).status, 400);

    const companies = (query) => call("GET", T.companies, { path: `${path(T.companies, { workspaceId: ws.id })}${query}`, as: owner });
    assert.deepEqual((await companies("?lifecycleStage=CUSTOMER")).body.data.map((c) => c.name), ["Acme"]);
    assert.deepEqual((await companies("?lifecycleStage=none")).body.data.map((c) => c.name), ["Blank Ltd"]);
    assert.equal((await companies("?lifecycleStage=bad-value")).status, 400);

    const contact = await createContact({ lifecycleStage: "PROSPECT" });
    assert.equal(contact.status, 201);
    const contacts = (query) => call("GET", T.contacts, { path: `${path(T.contacts, { workspaceId: ws.id })}${query}`, as: owner });
    assert.deepEqual((await contacts("?lifecycleStage=PROSPECT")).body.data.map((c) => c.id), [contact.body.data.id]);
    assert.deepEqual((await contacts("?lifecycleStage=CUSTOMER")).body.data, []);

    // Archive Customer: Acme keeps it and can still be edited without changing it, but nobody can choose it anew.
    const stages = (await sets()).LIFECYCLE_STAGE;
    assert.equal((await move("archive", stages.id, "CUSTOMER", optionOf(stages, "CUSTOMER").version)).status, 200);
    const companyPath = path(T.company, { workspaceId: ws.id, companyId: acme.body.data.id });
    const kept = await call("PATCH", T.company, { path: companyPath, as: owner, body: { expectedVersion: acme.body.data.version, industry: "Packaging", lifecycleStage: "CUSTOMER" } });
    assert.equal(kept.status, 200);
    assert.equal(kept.body.data.lifecycleStage, "CUSTOMER");
    const blankPath = path(T.company, { workspaceId: ws.id, companyId: blank.body.data.id });
    const chosen = await call("PATCH", T.company, { path: blankPath, as: owner, body: { expectedVersion: blank.body.data.version, lifecycleStage: "CUSTOMER" } });
    assert.equal(chosen.status, 400);
    assert.ok(chosen.body.error.details.lifecycleStage);
    const cleared = await call("PATCH", T.company, { path: companyPath, as: owner, body: { expectedVersion: kept.body.data.version, lifecycleStage: null } });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.data.lifecycleStage, null);
    const contactPath = path(T.contact, { workspaceId: ws.id, contactId: contact.body.data.id });
    const moved = await call("PATCH", T.contact, { path: contactPath, as: owner, body: { expectedVersion: contact.body.data.version, lifecycleStage: "CHAMPION" } });
    assert.equal(moved.status, 200);
    assert.equal(moved.body.data.lifecycleStage, "CHAMPION");
    const audited = (await admin.query("select changes from audit_logs where entity_id = $1 and action = 'contact.updated'", [contact.body.data.id])).rows;
    assert.deepEqual(audited[0].changes.lifecycleStage, { old: "PROSPECT", new: "CHAMPION" });
  });

  await t.test("AC-CFG-017 leads take any active source, and keep an archived one on edit", async () => {
    const custom = await createLead({ source: "REFERRAL_NEW" });
    assert.equal(custom.status, 201);
    assert.equal(custom.body.data.source, "REFERRAL_NEW");
    const unknown = await createLead({ source: "NOT_A_SOURCE" });
    assert.equal(unknown.status, 400);
    assert.ok(unknown.body.error.details.source);
    const archivedSource = await createLead({ source: "PACKAGING_EXPO_2026" });
    assert.equal(archivedSource.status, 400);
    const leads = (query) => call("GET", T.leads, { path: `${path(T.leads, { workspaceId: ws.id })}${query}`, as: owner });
    assert.deepEqual((await leads("?source=REFERRAL_NEW")).body.data.map((l) => l.id), [custom.body.data.id]);
    assert.equal((await leads("?source=lower")).status, 400);

    // Archive the source the lead holds: an edit of another field keeps it.
    const current = await sets();
    const option = optionOf(current.LEAD_SOURCE, "REFERRAL_NEW");
    assert.equal((await move("archive", current.LEAD_SOURCE.id, "REFERRAL_NEW", option.version)).status, 200);
    const leadPath = path(T.lead, { workspaceId: ws.id, leadId: custom.body.data.id });
    const edited = await call("PATCH", T.lead, { path: leadPath, as: owner, body: { expectedVersion: custom.body.data.version, firstName: "Kept", source: "REFERRAL_NEW" } });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.data.source, "REFERRAL_NEW");
    const other = await createLead({ source: "WEBSITE" });
    const otherPath = path(T.lead, { workspaceId: ws.id, leadId: other.body.data.id });
    assert.equal((await call("PATCH", T.lead, { path: otherPath, as: owner, body: { expectedVersion: other.body.data.version, source: "REFERRAL_NEW" } })).status, 400);
  });

  await t.test("lists are tenant-scoped and never deleted", async () => {
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [other.id]);
    const seen = (await appRole.query("select distinct workspace_id from option_set_options")).rows.map((row) => row.workspace_id);
    await appRole.query("rollback");
    assert.deepEqual(seen, [other.id]);
    await assert.rejects(appRole.query("delete from option_set_options"), /permission denied/);
    await assert.rejects(appRole.query("delete from option_sets"), /permission denied/);
    await assert.rejects(appRole.query("update option_sets set purpose = purpose"), /permission denied/);
  });
});

// AC-CFG-017: the migration turns the ten fixed lead sources into a seeded list without touching existing leads.
test("TC-CFG-004 AC-CFG-017 the option-sets migration keeps existing lead sources", async (t) => {
  const { admin, cleanup } = await startStack(t, "folio_customization_migration_test", { migrate: false });
  const folder = mkdtempSync(join(tmpdir(), "folio-migrations-"));
  cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(migrations, folder, { recursive: true });
  const journalPath = join(folder, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const cut = journal.entries.findIndex((entry) => entry.tag === "0041_option_sets");
  assert.ok(cut > 0);
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut) }));
  const { drizzle } = requireDb("drizzle-orm/node-postgres");
  const { migrate } = requireDb("drizzle-orm/node-postgres/migrator");
  await migrate(drizzle(admin), { migrationsFolder: folder });

  const ownerId = randomUUID();
  await admin.query(
    "insert into users (id, normalized_email, name, password_hash, verified_at) values ($1, 'm@example.test', 'M', '$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA', now())",
    [ownerId],
  );
  const ws = (await admin.query("insert into workspaces (name, currency, timezone, created_by_user_id) values ('Old Co', 'EUR', 'UTC', $1) returning id", [ownerId])).rows[0].id;
  await admin.query("insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, 'OWNER')", [ws, ownerId]);
  for (const source of seededSources) {
    await admin.query("insert into leads (workspace_id, last_name, email, source) values ($1, $2, $3, $4)", [ws, source, `${source}@example.test`, source]);
  }

  await exec(process.execPath, ["packages/database/dist/migrate.js"], { cwd: root });
  const leads = (await admin.query("select source from leads where workspace_id = $1 order by source", [ws])).rows.map((row) => row.source);
  assert.deepEqual(leads, [...seededSources].sort());
  const options = (
    await admin.query(
      "select s.purpose, o.key, o.label, o.position from option_set_options o join option_sets s on s.workspace_id = o.workspace_id and s.id = o.option_set_id where o.workspace_id = $1 order by s.purpose, o.position",
      [ws],
    )
  ).rows;
  assert.deepEqual(options.filter((o) => o.purpose === "LEAD_SOURCE").map((o) => o.key), seededSources);
  assert.deepEqual(options.filter((o) => o.purpose === "LIFECYCLE_STAGE").map((o) => o.key), ["PROSPECT", "CUSTOMER", "FORMER_CUSTOMER"]);
  assert.equal(options.find((o) => o.key === "WALK_IN").label, "Walk-in");
  // The fixed list is gone from the table: a well-formed key the workspace defines is accepted by the column.
  await admin.query("insert into leads (workspace_id, last_name, email, source) values ($1, 'New', 'new@example.test', 'TRADE_FAIR')", [ws]);
  await assert.rejects(admin.query("insert into leads (workspace_id, last_name, email, source) values ($1, 'Bad', 'bad@example.test', 'bad key')", [ws]), /leads_source_key/);
});
