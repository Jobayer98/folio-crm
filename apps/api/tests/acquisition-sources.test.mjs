import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  hook: "/api/v1/workspaces/{workspaceId}/integrations/connections/webhook",
  sources: "/api/v1/workspaces/{workspaceId}/capture-sources",
  source: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}",
  mappings: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/mappings",
  test: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/mappings/test",
  activate: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/activate",
  pause: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/pause",
  archive: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/archive",
};
const complete = [
  { from: "name", to: "fullName", transforms: [{ op: "trim" }] },
  { from: "email", to: "email" },
  { from: "utm_campaign", to: "attribution.utmCampaign" },
];

// TC-ACQ-001 (sources), TC-ACQ-003 (versions, activation, test). Covers AC-ACQ-001 to AC-ACQ-005 and AC-ACQ-013.
test("TC-ACQ-001 capture sources and mappings", async (t) => {
  const { admin, appRole, user, workspace, cleanup, redisCommand } = await startStack(t, "folio_acquisition_sources_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const gone = await user("Gil Gone");
  const ws = await workspace("Capture Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" },
    { user: gone, role: "REP", status: "DEACTIVATED" },
  ]);
  const [ownerId, , , repId, goneId] = ws.memberships;
  const other = await workspace("Other Ltd", [{ user: owner, role: "OWNER" }]);

  const hook = async (workspaceId = ws.id) => {
    const res = await call("POST", T.hook, { path: path(T.hook, { workspaceId }), as: owner, body: { displayName: `Form ${randomUUID().slice(0, 6)}` }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201);
    return res.body.data.connection.id;
  };
  const create = (body, as = adminUser, key = randomUUID(), workspaceId = ws.id) =>
    call("POST", T.sources, { path: path(T.sources, { workspaceId }), as, body, headers: key ? { "Idempotency-Key": key } : {} });
  const at = (template, sourceId) => path(template, { workspaceId: ws.id, sourceId });
  const get = (sourceId, as = owner) => call("GET", T.source, { path: at(T.source, sourceId), as });
  const update = (sourceId, body, as = adminUser) => call("PATCH", T.source, { path: at(T.source, sourceId), as, body });
  const save = (sourceId, body, as = adminUser) => call("POST", T.mappings, { path: at(T.mappings, sourceId), as, body });
  const tryRules = (sourceId, body, as = adminUser) => call("POST", T.test, { path: at(T.test, sourceId), as, body });
  const move = (kind, sourceId, expectedVersion, as = adminUser) => call("POST", T[kind], { path: at(T[kind], sourceId), as, body: { expectedVersion } });
  const audit = async (id) => (await admin.query("select action, changes from audit_logs where entity_id = $1 order by occurred_at, id", [id])).rows;

  const connection = await hook();
  let source;

  await t.test("an Admin creates a DRAFT source; the same key returns it again", async () => {
    const key = randomUUID();
    const res = await create({ connectionId: connection, displayName: " Website form ", leadSource: "WEBSITE", defaultOwnerMembershipId: repId }, adminUser, key);
    assert.equal(res.status, 201);
    source = res.body.data;
    assert.equal(source.status, "DRAFT");
    assert.equal(source.displayName, "Website form");
    assert.deepEqual(source.defaultOwner, { membershipId: repId, name: "Rae Rep" });
    assert.equal(source.mapping, null);
    assert.equal(source.mappingComplete, false);
    const again = await create({ connectionId: connection, displayName: " Website form ", leadSource: "WEBSITE", defaultOwnerMembershipId: repId }, adminUser, key);
    assert.equal(again.status, 201);
    assert.equal(again.body.data.id, source.id);
    assert.deepEqual((await audit(source.id)).map((row) => row.action), ["capture-source.created"]);
  });

  await t.test("AC-ACQ-001 Managers and Reps are refused; another workspace's connection is not found", async () => {
    for (const who of [manager, rep]) {
      assert.equal((await create({ connectionId: connection, displayName: "X", leadSource: "WEBSITE" }, who)).status, 403);
      assert.equal((await update(source.id, { expectedVersion: 1, displayName: "X" }, who)).status, 403);
      assert.equal((await save(source.id, { expectedVersion: 1, rules: complete }, who)).status, 403);
      assert.equal((await tryRules(source.id, { rules: complete, sample: {} }, who)).status, 403);
      assert.equal((await move("activate", source.id, 1, who)).status, 403);
      assert.equal((await get(source.id, who)).status, 403);
    }
    const foreign = await hook(other.id);
    assert.equal((await create({ connectionId: foreign, displayName: "X", leadSource: "WEBSITE" })).status, 404);
    assert.equal((await create({ connectionId: randomUUID(), displayName: "X", leadSource: "WEBSITE" })).status, 404);
    assert.equal((await get(randomUUID())).status, 404);
    assert.equal((await call("GET", T.source, { path: path(T.source, { workspaceId: other.id, sourceId: source.id }), as: owner })).status, 404, "not visible from another workspace");
  });

  await t.test("AC-ACQ-002 one live source per connection; creation rules", async () => {
    const res = await create({ connectionId: connection, displayName: "Second", leadSource: "WEBSITE" });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "SOURCE_EXISTS");
    const { rows: [provider] } = await admin.query(
      "insert into integration_connections (workspace_id, provider, display_name, ceiling, created_by_membership_id) values ($1, 'fakebook', 'Ads', '{}', $2) returning id",
      [ws.id, ownerId],
    );
    const notSupported = await create({ connectionId: provider.id, displayName: "Ads", leadSource: "ADVERTISING" });
    assert.equal(notSupported.status, 400);
    assert.equal(notSupported.body.error.code, "SOURCE_NOT_SUPPORTED");
    const revoked = await hook();
    await admin.query("update integration_connections set status = 'REVOKED', revoked_at = now() where id = $1", [revoked]);
    assert.equal((await create({ connectionId: revoked, displayName: "Gone", leadSource: "WEBSITE" })).body.error.code, "CONNECTION_REVOKED");
    const inactive = await create({ connectionId: await hook(), displayName: "Owner gone", leadSource: "WEBSITE", defaultOwnerMembershipId: goneId });
    assert.equal(inactive.status, 400);
    assert.equal(inactive.body.error.code, "OWNER_INACTIVE");
    assert.equal((await create({ connectionId: connection, displayName: "X", leadSource: "WEBSITE" }, adminUser, null)).body.error.code, "IDEMPOTENCY_KEY_REQUIRED");
    for (const body of [{}, { connectionId: connection, displayName: "", leadSource: "WEBSITE" }, { connectionId: connection, displayName: "X", leadSource: "BILLBOARD" }, { connectionId: "nope", displayName: "X", leadSource: "WEBSITE" }, { connectionId: connection, displayName: "X", leadSource: "WEBSITE", extra: 1 }]) {
      assert.equal((await create(body)).status, 400, JSON.stringify(body));
    }
  });

  await t.test("updates: version, owner rules, attention cleared by a new owner", async () => {
    await admin.query("update capture_sources set attention_code = 'ASSIGNEE_INACTIVE' where id = $1", [source.id]);
    assert.equal((await update(source.id, { expectedVersion: 99, displayName: "Y" })).status, 409);
    assert.equal((await update(source.id, { expectedVersion: 1 })).status, 400, "nothing to change");
    assert.equal((await update(source.id, { expectedVersion: 1, defaultOwnerMembershipId: goneId })).body.error.code, "OWNER_INACTIVE");
    const res = await update(source.id, { expectedVersion: 1, defaultOwnerMembershipId: null, displayName: "Enquiries", leadSource: "REFERRAL" });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.defaultOwner, null);
    assert.equal(res.body.data.attentionCode, null);
    assert.equal(res.body.data.leadSource, "REFERRAL");
    assert.equal(res.body.data.version, 2);
    source = res.body.data;
  });

  await t.test("AC-ACQ-004 an invalid mapping is refused with the failing rule named", async () => {
    const cases = [
      [[{ from: "a", to: "nickname" }], "rules.0.to"],
      [[{ from: "a".repeat(201), to: "email" }], "rules.0.from"],
      [[{ from: "a", to: "email", transforms: [{ op: "script", code: "1" }] }], "rules.0.transforms.0.op"],
      [[{ from: "a", to: "email" }, { from: "b", to: "email" }], "rules.1.to"],
      ["not rules", "rules"],
      [[], "rules"],
    ];
    for (const [rules, field] of cases) {
      const res = await save(source.id, { expectedVersion: source.version, rules });
      assert.equal(res.status, 400, JSON.stringify(rules));
      assert.equal(res.body.error.code, "MAPPING_INVALID");
      assert.ok(Object.keys(res.body.error.details).includes(field), `${field} in ${JSON.stringify(res.body.error.details)}`);
    }
    assert.equal((await save(source.id, { rules: complete })).status, 400, "expectedVersion is required");
  });

  await t.test("AC-ACQ-003 AC-ACQ-013 versions never change, and activation needs a complete mapping", async () => {
    assert.equal((await move("activate", source.id, source.version)).body.error.code, "MAPPING_INCOMPLETE", "no mapping yet");
    let res = await save(source.id, { expectedVersion: source.version, rules: [{ from: "email", to: "email" }] });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.version, 1);
    source = (await get(source.id)).body.data;
    assert.equal(source.mappingComplete, false);
    assert.equal((await move("activate", source.id, source.version)).body.error.code, "MAPPING_INCOMPLETE");
    res = await save(source.id, { expectedVersion: source.version, rules: complete });
    assert.equal(res.body.data.version, 2);
    source = (await get(source.id)).body.data;
    assert.equal(source.currentMappingVersion, 2);
    assert.deepEqual(source.mapping.rules, complete);
    assert.equal(source.mappingComplete, true);
    const first = (await admin.query("select rules from capture_field_mappings where source_id = $1 and version = 1", [source.id])).rows[0];
    assert.deepEqual(first.rules, [{ from: "email", to: "email" }], "version 1 is kept as it was");
    // The app role cannot change or remove a saved version.
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
    await assert.rejects(appRole.query("update capture_field_mappings set rules = '[]' where source_id = $1", [source.id]), /permission denied/);
    await appRole.query("rollback");
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
    await assert.rejects(appRole.query("delete from capture_field_mappings where source_id = $1", [source.id]), /permission denied/);
    await appRole.query("rollback");

    // The connection must be receiving.
    await admin.query("update integration_connections set status = 'NEEDS_REAUTH' where id = $1", [connection]);
    assert.equal((await move("activate", source.id, source.version)).body.error.code, "CONNECTION_NOT_ACTIVE");
    await admin.query("update integration_connections set status = 'ACTIVE' where id = $1", [connection]);
    res = await move("activate", source.id, source.version);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, "ACTIVE");
    source = res.body.data;
    // An active source's mapping must stay complete.
    const incomplete = await save(source.id, { expectedVersion: source.version, rules: [{ from: "n", to: "lastName" }] });
    assert.equal(incomplete.status, 409);
    assert.equal(incomplete.body.error.code, "MAPPING_INCOMPLETE");
    const changes = (await audit(source.id)).filter((row) => row.action === "capture-source.mapping-saved").map((row) => row.changes);
    assert.deepEqual(changes, [{ mappingVersion: 1 }, { mappingVersion: 2 }], "the audit holds the version, not the rules");
  });

  await t.test("BR-ACQ-001 the state machine: pause, resume, archive is final", async () => {
    assert.equal((await move("activate", source.id, source.version)).body.error.code, "INVALID_TRANSITION", "already active");
    let res = await move("pause", source.id, source.version);
    assert.equal(res.body.data.status, "PAUSED");
    assert.equal((await move("pause", source.id, res.body.data.version)).body.error.code, "INVALID_TRANSITION");
    res = await move("activate", source.id, res.body.data.version);
    assert.equal(res.body.data.status, "ACTIVE");
    assert.equal((await move("archive", source.id, 1)).body.error.code, "VERSION_CONFLICT");
    res = await move("archive", source.id, res.body.data.version);
    assert.equal(res.body.data.status, "ARCHIVED");
    assert.ok(res.body.data.archivedAt);
    const archived = res.body.data;
    for (const kind of ["activate", "pause", "archive"]) {
      assert.equal((await move(kind, source.id, archived.version)).body.error.code, "INVALID_TRANSITION", kind);
    }
    assert.equal((await update(source.id, { expectedVersion: archived.version, displayName: "Z" })).body.error.code, "INVALID_TRANSITION");
    assert.equal((await save(source.id, { expectedVersion: archived.version, rules: complete })).body.error.code, "INVALID_TRANSITION");
    assert.deepEqual(
      (await audit(source.id)).map((row) => row.action).filter((action) => action !== "capture-source.mapping-saved"),
      ["capture-source.created", "capture-source.updated", "capture-source.activated", "capture-source.paused", "capture-source.activated", "capture-source.archived"],
    );
    // Archiving frees the connection for a new source.
    const next = await create({ connectionId: connection, displayName: "Website form 2", leadSource: "WEBSITE" });
    assert.equal(next.status, 201);
    source = next.body.data;
  });

  await t.test("AC-ACQ-005 testing returns the would-be lead and stores and logs nothing", async () => {
    const counts = async () =>
      (await admin.query(
        "select (select count(*) from leads) as leads, (select count(*) from capture_field_mappings) as mappings, (select count(*) from audit_logs) as audit, (select count(*) from idempotency_keys) as keys",
      )).rows[0];
    const before = await counts();
    const marker = `marker-${randomUUID()}`;
    const written = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, ...rest) => {
      written.push(String(chunk));
      return write(chunk, ...rest);
    };
    let res;
    try {
      res = await tryRules(source.id, { rules: complete, sample: { name: " Jo  Price ", email: `jo+${marker}@example.com`, utm_campaign: "spring" } });
    } finally {
      process.stdout.write = write;
    }
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.fields, { firstName: "Jo", lastName: "Price", email: `jo+${marker}@example.com`, attribution: { utmCampaign: "spring" } });
    assert.deepEqual(res.body.data.errors, []);
    assert.deepEqual(await counts(), before, "nothing stored");
    assert.ok(!written.join("").includes(marker), "nothing logged");
    const failing = await tryRules(source.id, { rules: complete, sample: { name: { first: "x" }, email: "bad" } });
    assert.deepEqual(failing.body.data.errors.map((error) => error.code).sort(), ["EMAIL_INVALID", "LAST_NAME_MISSING", "PATH_NOT_SCALAR"]);
    assert.equal((await tryRules(source.id, { rules: complete, sample: [1] })).status, 400);
    const big = await tryRules(source.id, { rules: complete, sample: { big: "x".repeat(70 * 1024) } });
    assert.equal(big.status, 400, "a sample over 64 KiB");
    assert.ok(big.body.error.details.sample);
    assert.equal((await tryRules(source.id, { rules: [{ from: "a", to: "nope" }], sample: {} })).body.error.code, "MAPPING_INVALID");
    assert.equal((await tryRules(randomUUID(), { rules: complete, sample: {} })).status, 404);
  });

  await t.test("the mapping test is limited to 20 per member per minute", async () => {
    await redisCommand("FLUSHDB");
    let last;
    for (let i = 0; i < 21; i += 1) last = await tryRules(source.id, { rules: complete, sample: {} });
    assert.equal(last.status, 429);
    assert.equal((await tryRules(source.id, { rules: complete, sample: {} }, owner)).status, 200, "another member has their own window");
  });

  await t.test("lists sources newest first, filtered by connection and status, paged", async () => {
    const list = (query = "") => call("GET", T.sources, { path: `${path(T.sources, { workspaceId: ws.id })}${query}`, as: owner });
    const all = await list();
    assert.equal(all.status, 200);
    assert.ok(all.body.data.length >= 2);
    const archived = await list("?status=ARCHIVED");
    assert.ok(archived.body.data.every((row) => row.status === "ARCHIVED"));
    const mine = await list(`?connectionId=${connection}`);
    assert.ok(mine.body.data.every((row) => row.connectionId === connection));
    const first = await list("?limit=1");
    assert.equal(first.body.data.length, 1);
    const second = await list(`?limit=1&cursor=${first.body.nextCursor}`);
    assert.notEqual(second.body.data[0].id, first.body.data[0].id);
    assert.equal((await list(`?status=DRAFT&cursor=${first.body.nextCursor}`)).status, 400, "a cursor of another filter");
    for (const query of ["?status=OPEN", "?limit=0", "?connectionId=x", "?extra=1"]) assert.equal((await list(query)).status, 400, query);
    assert.equal((await call("GET", T.sources, { path: path(T.sources, { workspaceId: ws.id }), as: rep })).status, 403);
  });
});
