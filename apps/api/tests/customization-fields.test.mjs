import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { drizzle } from "drizzle-orm/node-postgres";
import { ErasurePurgers, Participants } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  fields: "/api/v1/workspaces/{workspaceId}/custom-fields",
  order: "/api/v1/workspaces/{workspaceId}/custom-fields/order",
  field: "/api/v1/workspaces/{workspaceId}/custom-fields/{fieldId}",
  archive: "/api/v1/workspaces/{workspaceId}/custom-fields/{fieldId}/archive",
  restore: "/api/v1/workspaces/{workspaceId}/custom-fields/{fieldId}/restore",
  option: "/api/v1/workspaces/{workspaceId}/option-sets/{setId}/options/{key}",
  options: "/api/v1/workspaces/{workspaceId}/option-sets/{setId}/options",
};
const oneOfEach = [
  { key: "notes_short", label: "Short note", type: "TEXT" },
  { key: "background", label: "Background", type: "LONG_TEXT" },
  { key: "monthly_volume", label: "Monthly volume", type: "NUMBER", numberScale: 2 },
  { key: "budget", label: "Budget", type: "MONEY" },
  { key: "sample_sent_on", label: "Sample sent on", type: "DATE" },
  { key: "newsletter", label: "Newsletter", type: "BOOLEAN" },
  { key: "packaging", label: "Packaging type", type: "SELECT", options: [{ key: "BOX", label: "Box" }, { key: "BAG", label: "Bag" }] },
  { key: "regions", label: "Delivery regions", type: "MULTI_SELECT", options: [{ key: "NORTH", label: "North" }] },
  { key: "portfolio", label: "Portfolio", type: "URL" },
  { key: "billing_email", label: "Billing email", type: "EMAIL" },
  { key: "warehouse_phone", label: "Warehouse phone", type: "PHONE" },
];

// TC-CFG-002 field definitions. Covers AC-CFG-004 and AC-CFG-005.
test("TC-CFG-002 custom field definitions", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_customization_fields_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent(values[key]));

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const ws = await workspace("Fields Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" },
  ]);
  const other = await workspace("Other Ltd", [{ user: owner, role: "OWNER" }]);

  const at = (template, values = {}, workspaceId = ws.id) => path(template, { workspaceId, ...values });
  const list = (entity = "LEAD", as = rep, extra = "", workspaceId = ws.id) =>
    call("GET", T.fields, { path: `${at(T.fields, {}, workspaceId)}?entity=${entity}${extra}`, as });
  const create = (body, as = adminUser, key = randomUUID(), workspaceId = ws.id) =>
    call("POST", T.fields, { path: at(T.fields, {}, workspaceId), as, body, headers: key ? { "Idempotency-Key": key } : {} });
  const lead = (body) => ({ entity: "LEAD", required: false, ...body });
  const update = (fieldId, body, as = adminUser) => call("PATCH", T.field, { path: at(T.field, { fieldId }), as, body });
  const move = (kind, fieldId, expectedVersion, as = adminUser) => call("POST", T[kind], { path: at(T[kind], { fieldId }), as, body: { expectedVersion } });
  const reorder = (body, as = adminUser) => call("PUT", T.order, { path: at(T.order), as, body });
  const audit = async (id) => (await admin.query("select action, changes from audit_logs where entity_id = $1 order by occurred_at, id", [id])).rows;

  const made = {};
  await t.test("AC-CFG-004 each of the eleven types is created and listed with its type and position", async () => {
    assert.deepEqual((await list()).body.data, []);
    for (const [index, body] of oneOfEach.entries()) {
      const res = await create(lead({ ...body, helpText: index === 0 ? "  Shown under the field " : undefined, required: index === 1 }));
      assert.equal(res.status, 201, body.type);
      made[body.key] = res.body.data;
      assert.equal(res.body.data.type, body.type);
      assert.equal(res.body.data.position, index);
    }
    assert.equal(made.notes_short.helpText, "Shown under the field");
    assert.equal(made.background.required, true);
    assert.equal(made.monthly_volume.numberScale, 2);
    assert.equal(made.budget.numberScale, null);
    assert.deepEqual(made.packaging.options.map((o) => o.key), ["BOX", "BAG"]);
    assert.equal(made.notes_short.options, null);
    const listed = await list("LEAD", rep);
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.data.map((f) => [f.key, f.type, f.position]), oneOfEach.map((f, i) => [f.key, f.type, i]));
    assert.deepEqual((await list("CONTACT")).body.data, [], "fields belong to one record type");
    // The same key on another record type is its own field.
    assert.equal((await create({ ...oneOfEach[0], entity: "DEAL", required: false })).status, 201);
    const rows = await audit(made.packaging.id);
    assert.deepEqual(rows.map((r) => r.action), ["custom-field.created"]);
    assert.deepEqual(rows[0].changes, { entity: "LEAD", key: "packaging", type: "SELECT", label: "Packaging type", required: false });
  });

  await t.test("the same Idempotency-Key returns the same field once; other details with it are refused", async () => {
    const key = randomUUID();
    const body = lead({ key: "trade_fair_badge", label: "Trade fair badge", type: "TEXT" });
    const first = await create(body, adminUser, key);
    const again = await create(body, adminUser, key);
    assert.equal(again.status, 201);
    assert.equal(again.body.data.id, first.body.data.id);
    assert.equal((await create({ ...body, label: "Other" }, adminUser, key)).status, 409);
    assert.equal((await create(body, adminUser, null)).status, 400);
    made.trade_fair_badge = first.body.data;
  });

  await t.test("input is checked at the boundary", async () => {
    const bad = [
      lead({ key: "Upper", label: "Upper", type: "TEXT" }),
      lead({ key: "1st", label: "First", type: "TEXT" }),
      lead({ key: "a".repeat(41), label: "Long", type: "TEXT" }),
      lead({ key: "blank", label: "  ", type: "TEXT" }),
      lead({ key: "long_label", label: "x".repeat(61), type: "TEXT" }),
      lead({ key: "help", label: "Help", type: "TEXT", helpText: "x".repeat(201) }),
      lead({ key: "kind", label: "Kind", type: "COLOUR" }),
      { key: "entity", label: "Entity", type: "TEXT", required: false, entity: "TASK" },
      { key: "no_required", label: "No required", type: "TEXT", entity: "LEAD" },
      lead({ key: "scale_missing", label: "Scale missing", type: "NUMBER" }),
      lead({ key: "scale_big", label: "Scale big", type: "NUMBER", numberScale: 7 }),
      lead({ key: "scale_text", label: "Scale text", type: "TEXT", numberScale: 0 }),
      lead({ key: "no_options", label: "No options", type: "SELECT" }),
      lead({ key: "empty_options", label: "Empty options", type: "SELECT", options: [] }),
      lead({ key: "text_options", label: "Text options", type: "TEXT", options: [{ key: "A", label: "A" }] }),
      lead({ key: "dup_keys", label: "Dup keys", type: "SELECT", options: [{ key: "A", label: "A" }, { key: "A", label: "B" }] }),
      lead({ key: "dup_labels", label: "Dup labels", type: "SELECT", options: [{ key: "A", label: "Same" }, { key: "B", label: "same" }] }),
      lead({ key: "extra", label: "Extra", type: "TEXT", position: 3 }),
      lead({ key: "set", label: "Set", type: "SELECT", optionSetId: randomUUID(), options: [{ key: "A", label: "A" }] }),
    ];
    for (const body of bad) assert.equal((await create(body)).status, 400, JSON.stringify(body));
    const builtIn = await create(lead({ key: "my_email", label: "email", type: "EMAIL" }));
    assert.equal(builtIn.status, 400);
    assert.ok(builtIn.body.error.details.label);
    // A label built in on one record type is free on another: deals have no "Source".
    assert.equal((await create({ entity: "DEAL", key: "source", label: "Source", type: "TEXT", required: false })).status, 201);
    assert.equal((await list("TASK")).status, 400);
    assert.equal((await call("GET", T.fields, { path: at(T.fields), as: rep })).status, 400, "entity is required");
  });

  await t.test("AC-CFG-005 key, type and scale never change; duplicates and the 101st field are refused", async () => {
    const field = made.monthly_volume;
    for (const body of [{ key: "volume" }, { type: "TEXT" }, { numberScale: 0 }, { entity: "CONTACT" }, { options: [] }]) {
      const res = await update(field.id, { expectedVersion: field.version, ...body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, "FIELD_IMMUTABLE");
      assert.ok(res.body.error.details[Object.keys(body)[0]]);
    }
    const dupKey = await create(lead({ key: "monthly_volume", label: "Volume two", type: "TEXT" }));
    assert.equal(dupKey.status, 409);
    assert.equal(dupKey.body.error.code, "FIELD_KEY_EXISTS");
    const dupLabel = await create(lead({ key: "volume_two", label: "MONTHLY VOLUME", type: "TEXT" }));
    assert.equal(dupLabel.status, 409);
    assert.equal(dupLabel.body.error.code, "FIELD_LABEL_EXISTS");

    // An archived field's key stays taken.
    const archived = await move("archive", made.portfolio.id, made.portfolio.version);
    assert.equal(archived.status, 200);
    assert.equal(archived.body.data.archived, true);
    made.portfolio = archived.body.data;
    assert.equal((await create(lead({ key: "portfolio", label: "Portfolio site", type: "URL" }))).body.error.code, "FIELD_KEY_EXISTS");

    // Fill the leads to 100 fields, archived included.
    let count = (await list("LEAD", rep, "&includeArchived=true")).body.data.length;
    while (count < 100) {
      assert.equal((await create(lead({ key: `fill_${count}`, label: `Fill ${count}`, type: "BOOLEAN" }))).status, 201);
      count += 1;
    }
    const full = await create(lead({ key: "one_too_many", label: "One too many", type: "TEXT" }));
    assert.equal(full.status, 409);
    assert.equal(full.body.error.code, "FIELD_LIMIT");
    assert.equal((await create({ entity: "CONTACT", key: "one_too_many", label: "One too many", type: "TEXT", required: false })).status, 201, "per entity");
  });

  await t.test("label, help text and required change with a version; an empty change is refused", async () => {
    const field = made.notes_short;
    const res = await update(field.id, { expectedVersion: field.version, label: "Short notes", helpText: "", required: true });
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.data.label, res.body.data.helpText, res.body.data.required, res.body.data.version], ["Short notes", null, true, 2]);
    assert.equal((await update(field.id, { expectedVersion: 1, label: "Stale" })).status, 409);
    assert.equal((await update(field.id, { expectedVersion: 2 })).status, 400);
    const same = await update(field.id, { expectedVersion: 2, label: "Short notes" });
    assert.equal(same.body.data.version, 2, "unchanged values write nothing");
    const taken = await update(field.id, { expectedVersion: 2, label: "budget" });
    assert.equal(taken.body.error.code, "FIELD_LABEL_EXISTS");
    assert.equal((await update(field.id, { expectedVersion: 2, label: "Owner" })).status, 400, "built-in label");
    const rows = await audit(field.id);
    assert.deepEqual(rows.map((r) => r.action), ["custom-field.created", "custom-field.updated"]);
    assert.deepEqual(rows[1].changes, {
      entity: "LEAD",
      key: "notes_short",
      label: { old: "Short note", new: "Short notes" },
      helpText: { old: "Shown under the field", new: null },
      required: { old: false, new: true },
    });
    assert.equal((await update(randomUUID(), { expectedVersion: 1, label: "Nope" })).status, 404);
    made.notes_short = res.body.data;
  });

  await t.test("archive and restore: repeats change nothing, a taken label blocks restore, restore goes last", async () => {
    const repeat = await move("archive", made.portfolio.id, made.portfolio.version);
    assert.equal(repeat.status, 200);
    assert.equal(repeat.body.data.version, made.portfolio.version);
    assert.deepEqual(
      (await list("LEAD", rep)).body.data.map((f) => f.key).includes("portfolio"),
      false,
      "archived fields leave the default list",
    );
    const all = (await list("LEAD", rep, "&includeArchived=true")).body.data;
    assert.equal(all.at(-1).key, "portfolio", "archived fields are listed last");
    // The 100-field limit is reached, so free a label by renaming another field instead of creating one.
    const budget = made.budget;
    const renamed = await update(budget.id, { expectedVersion: budget.version, label: "Portfolio" });
    assert.equal(renamed.status, 200);
    const blocked = await move("restore", made.portfolio.id, made.portfolio.version);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "FIELD_LABEL_EXISTS");
    assert.equal((await update(budget.id, { expectedVersion: renamed.body.data.version, label: "Budget" })).status, 200);
    const restored = await move("restore", made.portfolio.id, made.portfolio.version);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.data.archived, false);
    const active = (await list("LEAD", rep)).body.data;
    assert.equal(active.at(-1).key, "portfolio");
    assert.deepEqual((await audit(made.portfolio.id)).map((r) => r.action), ["custom-field.created", "custom-field.archived", "custom-field.restored"]);
    made.portfolio = restored.body.data;
  });

  await t.test("reorder takes every active field once", async () => {
    const active = (await list("LEAD", rep)).body.data.map((f) => f.id);
    const reversed = [...active].reverse();
    const res = await reorder({ entity: "LEAD", fieldIds: reversed });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.map((f) => f.id), reversed);
    assert.deepEqual(res.body.data.map((f) => f.position), reversed.map((_, i) => i));
    assert.equal((await reorder({ entity: "LEAD", fieldIds: reversed.slice(1) })).status, 400);
    assert.equal((await reorder({ entity: "LEAD", fieldIds: [...reversed.slice(1), randomUUID()] })).status, 400);
    assert.equal((await reorder({ entity: "LEAD", fieldIds: [reversed[0], reversed[0]] })).status, 400);
    assert.equal((await reorder({ entity: "CONTACT", fieldIds: reversed })).status, 400);
  });

  await t.test("a pick list field's options are managed through its option set", async () => {
    const setId = made.packaging.optionSetId;
    const added = await call("POST", T.options, { path: at(T.options, { setId }), as: adminUser, body: { key: "CRATE", label: "Crate" } });
    assert.equal(added.status, 201);
    assert.equal(added.body.data.kind, "FIELD");
    assert.equal(added.body.data.purpose, null);
    const field = (await list("LEAD", rep)).body.data.find((f) => f.key === "packaging");
    assert.deepEqual(field.options.map((o) => o.key), ["BOX", "BAG", "CRATE"]);
    const rows = (await admin.query("select changes from audit_logs where entity_id = $1 and action = 'option.added'", [setId])).rows;
    assert.equal(rows[0].changes.set, "FIELD");
    // Field sets are not system pick lists: lead source, lost reason and ticket category are.
    const sets = await call("GET", "/api/v1/workspaces/{workspaceId}/option-sets", { path: at("/api/v1/workspaces/{workspaceId}/option-sets"), as: rep });
    assert.deepEqual(sets.body.data.map((s) => s.kind), ["SYSTEM", "SYSTEM", "SYSTEM"]);
  });

  await t.test("Managers and Reps read but never change fields", async () => {
    const field = made.newsletter;
    for (const as of [manager, rep]) {
      assert.equal((await list("LEAD", as)).status, 200);
      assert.equal((await create(lead({ key: "nope", label: "Nope", type: "TEXT" }), as)).status, 403);
      assert.equal((await update(field.id, { expectedVersion: field.version, label: "Nope" }, as)).status, 403);
      assert.equal((await move("archive", field.id, field.version, as)).status, 403);
      assert.equal((await reorder({ entity: "LEAD", fieldIds: [field.id] }, as)).status, 403);
    }
    const unchanged = (await list("LEAD", owner)).body.data.find((f) => f.id === field.id);
    assert.equal(unchanged.version, field.version);
  });

  await t.test("AC-CFG-004 fields and option sets stay in their workspace", async () => {
    assert.deepEqual((await list("LEAD", owner, "", other.id)).body.data, []);
    const foreign = await call("PATCH", T.field, { path: at(T.field, { fieldId: made.newsletter.id }, other.id), as: owner, body: { expectedVersion: 1, label: "Stolen" } });
    assert.equal(foreign.status, 404);
    // Under RLS, another workspace's rows are invisible, and a field cannot point at another workspace's option set.
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [other.id]);
    assert.equal((await appRole.query("select count(*) from custom_field_definitions")).rows[0].count, "0");
    const otherOwner = (await admin.query("select id from workspace_memberships where workspace_id = $1", [other.id])).rows[0].id;
    await assert.rejects(
      appRole.query(
        "insert into custom_field_definitions (workspace_id, entity, key, label, type, option_set_id, position, created_by_membership_id) values ($1, 'LEAD', 'stolen', 'Stolen', 'SELECT', $2, 0, $3)",
        [other.id, made.packaging.optionSetId, otherOwner],
      ),
      /custom_field_definitions_option_set_fk/,
    );
    await appRole.query("rollback");
    await assert.rejects(appRole.query("delete from custom_field_definitions"), /permission denied/);
  });

  await t.test("concurrent creates of one key give one field", async () => {
    const body = { entity: "COMPANY", key: "same", label: "Same", type: "TEXT", required: false };
    const results = await Promise.all([create(body), create(body, owner)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  });

  await t.test("erasure removes fields before their option sets", async () => {
    // The erasure runner's role: the app role may not delete these rows.
    const purger = app.get(Participants).find(ErasurePurgers, "customization.workspace");
    const db = drizzle(admin);
    let removed;
    do {
      removed = await db.transaction((tx) => purger.purge(tx, ws.id, 7));
      assert.ok(removed <= 7);
    } while (removed > 0);
    for (const table of ["custom_field_definitions", "option_set_options", "option_sets"]) {
      assert.equal((await admin.query(`select count(*) from ${table} where workspace_id = $1`, [ws.id])).rows[0].count, "0", table);
    }
  });
});
