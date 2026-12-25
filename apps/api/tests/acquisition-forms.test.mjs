import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { formDefinition } from "@folio/contracts/capture-forms";
import { FormTokens } from "../dist/acquisition/form-tokens.js";
import { createApp } from "../dist/app.js";
import { ErasurePurgers, EventConsumer, Participants } from "../dist/platform/public.js";
import { client, origin, reactivate, startStack, suspend, validateResponse } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  forms: "/api/v1/workspaces/{workspaceId}/capture-forms",
  form: "/api/v1/workspaces/{workspaceId}/capture-forms/{sourceId}",
  versions: "/api/v1/workspaces/{workspaceId}/capture-forms/{sourceId}/versions",
  rotate: "/api/v1/workspaces/{workspaceId}/capture-forms/{sourceId}/rotate-address",
  source: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}",
  sources: "/api/v1/workspaces/{workspaceId}/capture-sources",
  mappings: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/mappings",
  activate: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/activate",
  pause: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/pause",
  archive: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/archive",
  submissions: "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/submissions",
  history: "/api/v1/workspaces/{workspaceId}/leads/{leadId}/submissions",
  fields: "/api/v1/workspaces/{workspaceId}/custom-fields",
};
const PUBLIC = "/public/forms/{publicId}";
const SUBMIT = "/public/forms/{publicId}/submissions";
const HOUR = 3600_000;

const field = (key, extra = {}) => ({ key, label: key, required: false, ...extra });
const definition = (extra = {}) => ({
  title: "Request a quote",
  fields: [field("firstName"), field("lastName", { required: true }), field("email"), field("phone")],
  consent: null,
  successMessage: "Thanks. We reply within a day.",
  redirectUrl: null,
  allowedOrigins: [],
  ...extra,
});

async function setup(t, database) {
  const stack = await startStack(t, database);
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  // Each visitor of a test has an address of their own, as behind the real front door.
  process.env.TRUSTED_PROXIES = "127.0.0.1";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  stack.cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const owner = await stack.user("Olga Owner");
  const rep = await stack.user("Rae Rep");
  const manager = await stack.user("Max Manager");
  const ws = await stack.workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: manager, role: "MANAGER" }]);
  await stack.admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);
  const at = (template, values = {}, workspaceId = ws.id) => template.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId, ...values })[key]);
  const as = async (method, template, values, body, who = owner, headers = {}) => call(method, template, { path: at(template, values), as: who, body, headers });
  const create = async (name = "Website quote", extra = {}) => {
    const made = await as("POST", T.forms, {}, { displayName: name, leadSource: "WEBSITE", ...extra }, owner, { "Idempotency-Key": randomUUID() });
    assert.equal(made.status, 201);
    return made.body.data;
  };
  const save = (form, body, who = owner) => as("POST", T.versions, { sourceId: form.id }, { expectedVersion: form.version, ...body }, who);
  const move = (kind, form) => as("POST", T[kind], { sourceId: form.id }, { expectedVersion: form.version });
  /** A saved and activated form, as its detail shows it. */
  const live = async (body = definition(), extra = {}) => {
    const saved = await save(await create("Website quote", extra), body);
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.equal((await move("activate", saved.body.data)).status, 200);
    return (await as("GET", T.form, { sourceId: saved.body.data.id })).body.data;
  };
  let visitor = 0;
  const newAddress = () => {
    visitor += 1;
    return `198.51.${visitor >> 8}.${visitor & 255}`;
  };
  const visit = async (method, template, publicId, { body, headers = {}, ip = newAddress(), raw } = {}) => {
    const res = await fetch(`${base}${template.replace("{publicId}", publicId)}`, {
      method,
      headers: { "X-Forwarded-For": ip, ...(method === "POST" ? { "Content-Type": "application/json", Origin: origin } : {}), ...headers },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    const json = await res.json().catch(() => null);
    validateResponse(method, template, res.status, json);
    return { status: res.status, body: json, headers: res.headers };
  };
  const address = (form) => form.publicUrl.split("/f/")[1];
  const tokens = app.get(FormTokens);
  const token = (form, age = 10_000, version = form.formVersion) => tokens.issue(form.id, version, Date.now() - age);
  const submit = (form, answers, extra = {}, options = {}) => visit("POST", SUBMIT, address(form), { body: { token: token(form), answers, ...extra }, ...options });
  const consumer = app.get(EventConsumer);
  /** Runs what the worker runs for received submissions. */
  const drain = async () => {
    const { rows } = await stack.admin.query(
      `select o.id, o.workspace_id from outbox_events o where o.type = 'platform.inbound-received'
         and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = 'platform.inbound-process')`,
    );
    for (const row of rows) await consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
  };
  const recorded = async (form) => (await stack.admin.query("select * from lead_submissions where source_id = $1 order by created_at, id", [form.id])).rows;
  const custom = async (body) => {
    const made = await as("POST", T.fields, {}, { entity: "LEAD", required: false, ...body }, owner, { "Idempotency-Key": randomUUID() });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.data;
  };
  return { ...stack, app, base, call, owner, rep, manager, ws, at, as, create, save, move, live, visit, address, token, tokens, submit, drain, recorded, custom };
}

// Shared rules, without a server.
test("TC-ACQ-008 the form rules name what is wrong", () => {
  const problem = (body) => {
    const parsed = formDefinition.safeParse(definition(body));
    return parsed.success ? null : parsed.error.issues[0].path.join(".");
  };
  assert.equal(problem({}), null);
  const last = field("lastName", { required: true });
  // The person needs a last name and a way to be reached.
  assert.equal(problem({ fields: [field("email", { required: true })] }), "fields");
  assert.equal(problem({ fields: [last] }), "fields");
  assert.equal(problem({ fields: [field("lastName"), field("email", { required: true })] }), "fields.0.required");
  assert.equal(problem({ fields: [last, field("email")] }), "fields.1.required", "the only way to reach them is required");
  assert.equal(problem({ fields: [last, field("phone", { required: true })] }), null);
  // Fields a visitor may never set, unknown ones and repeats.
  for (const key of ["owner", "status", "source", "tagIds", "customValues", "custom.", "custom.Upper", "__proto__"]) assert.equal(problem({ fields: [last, field("email"), field("phone"), field(key)] }), "fields.3.key", key);
  assert.equal(problem({ fields: [last, field("email"), field("phone"), field("email")] }), "fields.3.key");
  // 30 fields pass, 31 do not.
  const many = (count) => [last, field("email"), field("phone"), ...Array.from({ length: count - 3 }, (_, n) => field(`custom.f${n}`))];
  assert.equal(problem({ fields: many(30) }), null);
  assert.equal(problem({ fields: many(31) }), "fields");
  assert.equal(problem({ fields: [] }), "fields");
  // Lengths at and past their limits, and control characters.
  assert.equal(problem({ title: "t".repeat(100) }), null);
  assert.equal(problem({ title: "t".repeat(101) }), "title");
  assert.equal(problem({ title: "   " }), "title");
  assert.equal(problem({ title: "a\u0007b" }), "title");
  assert.equal(problem({ fields: [{ ...last, label: "" }, field("email"), field("phone")] }), "fields.0.label");
  assert.equal(problem({ fields: [{ ...last, help: "h".repeat(201) }, field("email"), field("phone")] }), "fields.0.help");
  assert.equal(problem({ consent: { text: "c".repeat(1000), required: true } }), null);
  assert.equal(problem({ consent: { text: "c".repeat(1001), required: true } }), "consent.text");
  assert.equal(problem({ consent: { text: "", required: false } }), "consent.text");
  assert.equal(problem({ successMessage: "m".repeat(501) }), "successMessage");
  // Hidden fields belong to the workspace's pick lists and always have a value.
  assert.equal(problem({ fields: [last, field("email", { hidden: true, value: "x" }), field("phone")] }), "fields.1.hidden");
  assert.equal(problem({ fields: [last, field("email"), field("phone"), field("custom.region", { hidden: true })] }), "fields.3.value");
  assert.equal(problem({ fields: [last, field("email"), field("phone"), field("custom.region", { value: "NORTH" })] }), "fields.3.value");
  // Sites are https origins only; a redirect stays on one of them.
  for (const site of ["http://shop.example", "https://shop.example/path", "https://user@shop.example", "https://*.example.com", "javascript:alert(1)", "shop.example", "null", ""]) assert.equal(problem({ allowedOrigins: [site] }), "allowedOrigins.0", site);
  assert.deepEqual(formDefinition.parse(definition({ allowedOrigins: [" HTTPS://Shop.Example:443/ "] })).allowedOrigins, ["https://shop.example"]);
  assert.equal(problem({ allowedOrigins: ["https://shop.example", "https://SHOP.example/"] }), "allowedOrigins", "the same site twice");
  const sites = (count) => Array.from({ length: count }, (_, n) => `https://s${n}.example`);
  assert.equal(problem({ allowedOrigins: sites(10) }), null);
  assert.equal(problem({ allowedOrigins: sites(11) }), "allowedOrigins");
  const allowed = { allowedOrigins: ["https://shop.example"] };
  assert.equal(problem({ ...allowed, redirectUrl: "https://shop.example/thanks?x=1" }), null);
  for (const url of ["http://shop.example/", "https://evil.example/", "https://shop.example.evil.example/", "//shop.example", "javascript:alert(1)", "https://a@shop.example/", "/thanks"]) assert.equal(problem({ ...allowed, redirectUrl: url }), "redirectUrl", url);
  assert.equal(problem({ redirectUrl: "https://shop.example/" }), "redirectUrl", "no allowed site, no redirect");
});

test("TC-ACQ-008 building a web form", async (t) => {
  const { admin, appRole, user, workspace, call, owner, rep, manager, ws, at, as, create, save, move, live, visit, address, custom, count } = await setup(t, "folio_forms_builder_test");

  await t.test("a new form is complete, in draft, and answers nobody yet", async () => {
    const key = randomUUID();
    const body = { displayName: "Website quote", leadSource: "WEBSITE" };
    const made = await as("POST", T.forms, {}, body, owner, { "Idempotency-Key": key });
    assert.equal(made.status, 201);
    const form = made.body.data;
    assert.equal(form.status, "DRAFT");
    assert.equal(form.formVersion, 1);
    assert.deepEqual(form.fields.map((entry) => [entry.key, entry.required]), [["firstName", false], ["lastName", true], ["email", false], ["phone", false], ["companyName", false]]);
    assert.match(form.publicUrl, /^http:\/\/127\.0\.0\.1:3000\/f\/[A-Za-z0-9_-]{22}$/);
    assert.ok(form.embedCode.includes(`src="${form.publicUrl}"`));
    assert.equal(form.savedByName, "Olga Owner");
    assert.equal((await visit("GET", PUBLIC, address(form))).status, 404);
    // The same request again is the same form; the key with other content is refused.
    const again = await as("POST", T.forms, {}, body, owner, { "Idempotency-Key": key });
    assert.equal(again.body.data.id, form.id);
    assert.equal((await as("POST", T.forms, {}, { ...body, displayName: "Other" }, owner, { "Idempotency-Key": key })).status, 409);
    const source = await as("GET", T.source, { sourceId: form.id });
    assert.equal(source.body.data.kind, "FORM");
    assert.equal(source.body.data.connectionId, null);
    assert.equal(source.body.data.mappingComplete, true);
  });

  await t.test("creation refuses missing and unusable settings", async () => {
    const attempt = (body, headers = { "Idempotency-Key": randomUUID() }) => as("POST", T.forms, {}, body, owner, headers);
    for (const [body, key] of [[{}, "displayName"], [{ displayName: "", leadSource: "WEBSITE" }, "displayName"], [{ displayName: "x".repeat(101), leadSource: "WEBSITE" }, "displayName"], [{ displayName: "Form" }, "leadSource"], [{ displayName: "Form", leadSource: "NOPE" }, "leadSource"]]) {
      const refused = await attempt(body);
      assert.equal(refused.status, 400, JSON.stringify(body));
      assert.ok(refused.body.error.details[key], JSON.stringify(refused.body));
    }
    assert.equal((await attempt({ displayName: "Form", leadSource: "WEBSITE" }, {})).status, 400, "no idempotency key");
    const stranger = await attempt({ displayName: "Form", leadSource: "WEBSITE", defaultOwnerMembershipId: randomUUID() });
    assert.equal(stranger.body.error.code, "OWNER_INACTIVE");
  });

  await t.test("AC-ACQ-016 a form that breaks a rule is refused by name and stores nothing", async () => {
    const form = await create();
    const last = field("lastName", { required: true });
    for (const [body, path] of [
      [{ fields: [field("email", { required: true })] }, "fields"],
      [{ fields: [last] }, "fields"],
      [{ fields: [last, field("email"), field("phone"), field("owner")] }, "fields.3.key"],
      [{ fields: [last, field("email"), field("phone"), field("custom.unknown")] }, "fields.3.key"],
      [{ redirectUrl: "http://shop.example/", allowedOrigins: ["https://shop.example"] }, "redirectUrl"],
      [{ redirectUrl: "https://elsewhere.example/", allowedOrigins: ["https://shop.example"] }, "redirectUrl"],
      [{ surprise: true }, "surprise"],
    ]) {
      const refused = await save(form, definition(body));
      assert.equal(refused.status, 400);
      assert.equal(refused.body.error.code, "FORM_INVALID", JSON.stringify(body));
      assert.deepEqual(Object.keys(refused.body.error.details), [path]);
    }
    const missing = await as("POST", T.versions, { sourceId: form.id }, { expectedVersion: form.version });
    assert.equal(missing.body.error.code, "FORM_INVALID");
    assert.equal(await count("select count(*) from capture_form_versions where source_id = $1", [form.id]), 1);
  });

  await t.test("a hidden field names a live option of a pick list with one choice", async () => {
    await custom({ key: "region", label: "Region", type: "SELECT", options: [{ key: "NORTH", label: "North" }, { key: "SOUTH", label: "South" }] });
    await custom({ key: "topics", label: "Topics", type: "MULTI_SELECT", options: [{ key: "A", label: "A" }] });
    await custom({ key: "note", label: "Note", type: "TEXT" });
    const form = await create();
    const withHidden = (key, value) => definition({ fields: [...definition().fields, field(key, { hidden: true, value })] });
    assert.deepEqual(Object.keys((await save(form, withHidden("custom.region", "WEST"))).body.error.details), ["fields.4.value"]);
    assert.deepEqual(Object.keys((await save(form, withHidden("custom.topics", "A"))).body.error.details), ["fields.4.hidden"]);
    assert.deepEqual(Object.keys((await save(form, withHidden("custom.note", "A"))).body.error.details), ["fields.4.hidden"]);
    assert.equal((await save(form, withHidden("custom.region", "NORTH"))).status, 201);
  });

  await t.test("AC-ACQ-017 every save is a new version and none ever changes", async () => {
    const form = await create();
    const second = (await save(form, definition({ title: "Second" }))).body.data;
    assert.equal(second.formVersion, 2);
    const third = (await save(second, definition({ title: "Third", allowedOrigins: ["https://shop.example"] }))).body.data;
    assert.deepEqual([third.formVersion, third.title, third.allowedOrigins], [3, "Third", ["https://shop.example"]]);
    const { rows } = await admin.query("select version, title from capture_form_versions where source_id = $1 order by version", [form.id]);
    assert.deepEqual(rows, [{ version: 1, title: "Website quote" }, { version: 2, title: "Second" }, { version: 3, title: "Third" }]);
    // The application's role cannot rewrite history.
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
    await assert.rejects(appRole.query("update capture_form_versions set title = 'x' where source_id = $1", [form.id]), /permission denied/);
    await appRole.query("rollback");
    // Two people saving from the same page: one wins, the other is told.
    const results = await Promise.all([save(third, definition({ title: "A" })), save(third, definition({ title: "B" }))]);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
    assert.equal(results.find((result) => result.status === 409).body.error.code, "VERSION_CONFLICT");
    const { rows: audit } = await admin.query("select action, changes from audit_logs where entity_id = $1 order by occurred_at", [form.id]);
    assert.deepEqual(audit.map((entry) => entry.action), ["capture-source.created", ...Array(3).fill("capture-source.form-saved")]);
  });

  await t.test("a form's mapping follows its fields and is not edited on its own", async () => {
    const form = await create();
    const refused = await as("POST", T.mappings, { sourceId: form.id }, { expectedVersion: form.version, rules: [{ from: "a", to: "lastName" }] });
    assert.equal(refused.body.error.code, "INVALID_TRANSITION");
  });

  await t.test("states: active, paused, archived; an archived form stays as it is", async () => {
    let form = await live();
    assert.equal((await visit("GET", PUBLIC, address(form))).status, 200);
    assert.equal((await move("pause", form)).status, 200);
    assert.equal((await visit("GET", PUBLIC, address(form))).status, 404);
    form = (await as("GET", T.form, { sourceId: form.id })).body.data;
    assert.equal((await move("archive", form)).status, 200);
    form = (await as("GET", T.form, { sourceId: form.id })).body.data;
    assert.equal(form.status, "ARCHIVED");
    assert.equal((await save(form, definition())).body.error.code, "INVALID_TRANSITION");
    assert.equal((await as("POST", T.rotate, { sourceId: form.id }, { expectedVersion: form.version })).body.error.code, "INVALID_TRANSITION");
    assert.equal((await visit("GET", PUBLIC, address(form))).status, 404);
  });

  await t.test("a new address replaces the old one at once", async () => {
    const form = await live();
    const stale = await as("POST", T.rotate, { sourceId: form.id }, { expectedVersion: form.version - 1 });
    assert.equal(stale.body.error.code, "VERSION_CONFLICT");
    const rotated = await as("POST", T.rotate, { sourceId: form.id }, { expectedVersion: form.version });
    assert.equal(rotated.status, 200);
    assert.notEqual(rotated.body.data.publicUrl, form.publicUrl);
    assert.equal((await visit("GET", PUBLIC, address(form))).status, 404);
    assert.equal((await visit("GET", PUBLIC, address(rotated.body.data))).status, 200);
    const { rows: [entry] } = await admin.query("select changes::text from audit_logs where entity_id = $1 and action = 'capture-source.address-changed'", [form.id]);
    assert.ok(!entry.changes.includes(address(rotated.body.data)));
  });

  await t.test("only Owners and Admins see or change forms, and only their own workspace's", async () => {
    const form = await create();
    for (const who of [rep, manager]) {
      assert.equal((await as("GET", T.forms, {}, undefined, who)).status, 403);
      assert.equal((await as("GET", T.form, { sourceId: form.id }, undefined, who)).status, 403);
      assert.equal((await as("POST", T.forms, {}, { displayName: "X", leadSource: "WEBSITE" }, who, { "Idempotency-Key": randomUUID() })).status, 403);
      assert.equal((await save(form, definition(), who)).status, 403);
      assert.equal((await as("POST", T.rotate, { sourceId: form.id }, { expectedVersion: form.version }, who)).status, 403);
    }
    const stranger = await user("Sid Stranger");
    const other = await workspace("Elsewhere", [{ user: stranger, role: "OWNER" }]);
    const theirs = (template, method = "GET", body) => call(method, template, { path: at(template, { sourceId: form.id }, other.id), as: stranger, body });
    assert.equal((await theirs(T.form)).status, 404);
    assert.equal((await theirs(T.versions, "POST", { expectedVersion: form.version, ...definition() })).status, 404);
    assert.equal((await theirs(T.rotate, "POST", { expectedVersion: form.version })).status, 404);
    assert.deepEqual((await theirs(T.forms)).body.data, []);
    // A webhook source is not a form, and an unknown ID is no form at all.
    assert.equal((await as("GET", T.form, { sourceId: randomUUID() })).status, 404);
    assert.equal((await as("GET", T.form, { sourceId: "nope" })).status, 400);
  });

  await t.test("the list pages newest first, with a cursor of its own", async () => {
    const all = (await as("GET", T.forms, {})).body.data.map((form) => form.id);
    assert.ok(all.length > 3);
    const seen = [];
    let cursor = null;
    do {
      const page = await call("GET", T.forms, { path: `${at(T.forms)}?limit=2${cursor ? `&cursor=${cursor}` : ""}`, as: owner });
      assert.equal(page.status, 200);
      seen.push(...page.body.data.map((form) => form.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    assert.deepEqual(seen, all);
    for (const query of ["limit=0", "limit=101", "cursor=nonsense", "status=ACTIVE"]) assert.equal((await call("GET", T.forms, { path: `${at(T.forms)}?${query}`, as: owner })).status, 400, query);
    const sources = await call("GET", T.sources, { path: `${at(T.sources)}?limit=100`, as: owner });
    assert.ok(sources.body.data.every((source) => source.kind === "FORM" && source.connectionId === null));
  });
});

test("TC-ACQ-009 visitors and their submissions", async (t) => {
  const { app, admin, appRole, ws, as, save, move, live, visit, address, token, tokens, submit, drain, recorded, custom, count, manager, base } = await setup(t, "folio_forms_public_test");
  const [ownerId, repId] = ws.memberships;
  const jo = (extra = {}) => ({ firstName: "Jo", lastName: "Price", email: "Jo.Price@Example.com", ...extra });
  const accepted = { message: "Thanks. We reply within a day.", redirectUrl: null };

  await t.test("AC-ACQ-019 the public form shows its questions and nothing about the workspace but its name", async () => {
    const form = await live(definition({ allowedOrigins: ["https://shop.example"], consent: { text: "You may contact me.", required: true } }));
    const shown = await visit("GET", PUBLIC, address(form), { headers: { Cookie: "folio_access=whatever" } });
    assert.equal(shown.status, 200);
    assert.equal(shown.headers.get("set-cookie"), null);
    assert.equal(shown.headers.get("cache-control"), "no-store");
    assert.equal(shown.headers.get("access-control-allow-origin"), null);
    const { token: issued, ...rest } = shown.body.data;
    assert.ok(issued);
    assert.deepEqual(rest, {
      workspaceName: "Lantern Bay Supply",
      title: "Request a quote",
      questions: definition().fields.map(({ key, label, required }) => ({ key, label, required, help: null, type: { email: "EMAIL", phone: "PHONE" }[key] ?? "TEXT", options: null, numberScale: null })),
      consent: { text: "You may contact me.", required: true },
      phoneRegion: "GB",
      allowedOrigins: ["https://shop.example"],
      formVersion: 2,
    });
    assert.ok(!JSON.stringify(shown.body).includes(ws.id) && !JSON.stringify(shown.body).includes(form.id));
  });

  await t.test("AC-ACQ-019 unknown, malformed, inactive and erased-to-be addresses are one and the same 404", async () => {
    const form = await live();
    const without = (answer) => {
      const { requestId, ...error } = answer.body.error;
      return { status: answer.status, error };
    };
    const unknown = without(await visit("GET", PUBLIC, randomBytes(16).toString("base64url")));
    assert.equal(unknown.status, 404);
    assert.deepEqual(without(await visit("GET", PUBLIC, "short")), unknown);
    const paused = await live();
    await move("pause", paused);
    assert.deepEqual(without(await visit("GET", PUBLIC, address(paused))), unknown);
    assert.deepEqual(without(await submit(paused, jo())), unknown);
    assert.deepEqual(without(await submit(form, jo(), {}, { headers: { Origin: "https://evil.example" } })), unknown, "a script on another site");
    assert.deepEqual(without(await submit(form, jo(), {}, { headers: { Origin: "null" } })), unknown);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days', erasure_requested_by = $2 where id = $1", [ws.id, ownerId]);
    assert.deepEqual(without(await visit("GET", PUBLIC, address(form))), unknown);
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null, erasure_requested_by = null where id = $1", [ws.id]);
    // AC-OPS-028: a suspended workspace's form is as good as gone, until the workspace is open again.
    await suspend(admin, ws.id);
    assert.deepEqual(without(await visit("GET", PUBLIC, address(form))), unknown);
    assert.deepEqual(without(await submit(form, jo())), unknown);
    await reactivate(admin, ws.id);
    assert.equal((await visit("GET", PUBLIC, address(form))).status, 200);
    assert.equal(await count("select count(*) from inbound_deliveries where target_id = $1", [form.id]), 0);
  });

  await t.test("the lookup view shows a role without context nothing, and one form to one hash", async () => {
    await live();
    assert.equal((await appRole.query("select * from capture_form_targets")).rowCount, 0);
    assert.equal((await appRole.query("select * from capture_forms")).rowCount, 0);
    assert.equal((await appRole.query("select * from capture_form_versions")).rowCount, 0);
  });

  await t.test("AC-ACQ-020 a submission becomes one lead with the form's source, owner, campaign and hints", async () => {
    const form = await live(definition(), { defaultOwnerMembershipId: repId });
    const { rows: [known] } = await admin.query("insert into leads (workspace_id, last_name, email) values ($1, 'Price', 'jo.price@example.com') returning id", [ws.id]);
    const answer = await submit(form, jo({ phone: "07911 123456" }), { utm: { utmCampaign: "spring", utmSource: "  " } });
    assert.equal(answer.status, 202);
    assert.deepEqual(answer.body.data, accepted);
    await drain();
    const [row] = await recorded(form);
    assert.deepEqual([row.outcome, row.form_version, row.mapping_version, row.consent_given, row.owner_applied], ["CREATED", 2, 2, null, "DEFAULT_OWNER"]);
    assert.deepEqual(row.attribution, { utmCampaign: "spring" });
    assert.deepEqual(row.duplicate_lead_ids, [known.id]);
    const { rows: [lead] } = await admin.query("select * from leads where id = $1", [row.lead_id]);
    assert.deepEqual([lead.status, lead.source, lead.owner_membership_id, lead.first_name, lead.last_name, lead.email, lead.phone], ["NEW", "WEBSITE", repId, "Jo", "Price", "jo.price@example.com", "+447911123456"]);
    const { rows: [audit] } = await admin.query("select actor_type, actor_label from audit_logs where entity_id = $1", [lead.id]);
    assert.deepEqual([audit.actor_type, audit.actor_label], ["INTEGRATION", "Website quote"]);
    const history = await as("GET", T.history, { leadId: lead.id });
    assert.deepEqual([history.body.data[0].sourceName, history.body.data[0].providerName], ["Website quote", "Web form"]);
    const { rows: [delivery] } = await admin.query("select status, error_code from inbound_deliveries where target_id = $1", [form.id]);
    assert.deepEqual(delivery, { status: "PROCESSED", error_code: null });
    const shown = (await as("GET", T.form, { sourceId: form.id })).body.data;
    assert.deepEqual(shown.lastSevenDays, { created: 1, spam: 0, otherRejected: 0 });
  });

  await t.test("AC-ACQ-020 the same page sent twice, one after another or at once, is one lead", async () => {
    const form = await live();
    const page = token(form);
    const answers = await Promise.all(Array.from({ length: 4 }, () => submit(form, jo({ email: "twice@example.com" }), { token: page })));
    assert.ok(answers.every((answer) => answer.status === 202));
    await submit(form, jo({ email: "twice@example.com" }), { token: page });
    await drain();
    assert.equal((await recorded(form)).length, 1);
    assert.equal(await count("select count(*) from leads where email = 'twice@example.com'"), 1);
  });

  await t.test("AC-ACQ-018 suspected spam sees the same answer, makes no lead and leaves no values", async () => {
    const form = await live();
    const other = await live();
    const good = token(form);
    const cases = {
      honeypot: [jo(), { website: "http://spam.example" }],
      "too fast": [jo(), () => ({ token: token(form, 2_000) })],
      "too old": [jo(), { token: token(form, 24 * HOUR + 1_000) }],
      "from the future": [jo(), { token: token(form, -60_000) }],
      forged: [jo(), { token: `${good.slice(0, -4)}AAAA` }],
      "changed time": [jo(), { token: good.replace(/^\d{13}/, String(Date.now() - 5 * HOUR)) }],
      "another form's": [jo(), { token: token(other) }],
      "no token at all": [jo(), { token: "" }],
      "too long": [jo({ lastName: "x".repeat(201) }), {}],
      "a field the form does not have": [jo({ companyName: "Acme" }), {}],
      "a field nobody may set": [jo({ owner: ownerId }), {}],
    };
    const normal = await submit(form, jo({ email: "real@example.com" }), { token: token(form, 3_050) });
    for (const [name, [answers, extra]] of Object.entries(cases)) {
      // A token that must be young is made when it is sent.
      const answer = await submit(form, answers, typeof extra === "function" ? extra() : extra);
      assert.equal(answer.status, normal.status, name);
      assert.deepEqual(answer.body, normal.body, name);
    }
    await drain();
    const rows = await recorded(form);
    const refused = rows.filter((row) => row.outcome === "REJECTED");
    assert.equal(rows.length - refused.length, 1);
    assert.equal(refused.length, Object.keys(cases).length);
    assert.ok(refused.every((row) => row.rejection_code === "SPAM_SUSPECTED" && row.lead_id === null));
    const { rows: bodies } = await admin.query("select convert_from(payload, 'UTF8') as body from inbound_deliveries where target_id = $1 and error_code = 'SPAM_SUSPECTED'", [form.id]);
    assert.equal(bodies.length, refused.length);
    assert.ok(bodies.every(({ body }) => !body.includes("Price") && !body.includes("spam.example")));
    const { data } = (await as("GET", T.form, { sourceId: form.id })).body;
    assert.deepEqual(data.lastSevenDays, { created: 1, spam: refused.length, otherRejected: 0 });
    assert.equal(data.attentionCode, null);
  });

  await t.test("much spam does not blame the form's fields", async () => {
    const form = await live();
    for (let n = 0; n < 12; n += 1) await submit(form, jo(), { website: "x" });
    await drain();
    assert.equal((await as("GET", T.form, { sourceId: form.id })).body.data.attentionCode, null);
  });

  await t.test("AC-ACQ-018 the eleventh submission of an address in a minute is 429; others go on", async () => {
    const form = await live();
    const ip = "203.0.113.9";
    for (let n = 0; n < 10; n += 1) assert.equal((await submit(form, jo({ email: `n${n}@example.com` }), {}, { ip })).status, 202);
    const limited = await submit(form, jo(), {}, { ip });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    assert.equal((await submit(form, jo())).status, 202);
    assert.equal((await visit("GET", PUBLIC, address(form), { ip })).status, 200, "reading has its own limit");
  });

  await t.test("answers a person can correct are 400 by question, and the page stays good", async () => {
    await custom({ key: "size", label: "Size", type: "NUMBER", numberScale: 0 });
    await custom({ key: "need", label: "Need", type: "SELECT", options: [{ key: "BOXES", label: "Boxes" }, { key: "WRAP", label: "Wrap" }] });
    const form = await live(definition({ fields: [...definition().fields, field("custom.size"), field("custom.need", { required: true })] }));
    const page = token(form);
    const problems = async (answers) => {
      const answer = await submit(form, answers, { token: page });
      assert.equal(answer.status, 400, JSON.stringify(answer.body));
      return Object.keys(answer.body.error.details).sort();
    };
    const need = { "custom.need": "BOXES" };
    assert.deepEqual(await problems({}), ["answers.custom.need", "answers.emailOrPhone", "answers.lastName"]);
    assert.deepEqual(await problems({ lastName: "  ", email: " ", ...need }), ["answers.emailOrPhone", "answers.lastName"]);
    assert.deepEqual(await problems(jo({ email: "nope", ...need })), ["answers.email"]);
    assert.deepEqual(await problems(jo({ phone: "12", ...need })), ["answers.phone"]);
    assert.deepEqual(await problems(jo({ "custom.need": "GONE" })), ["answers.custom.need"]);
    assert.deepEqual(await problems(jo({ "custom.size": "1.5", ...need })), ["answers.custom.size"]);
    assert.deepEqual(await problems(jo({ "custom.size": true, ...need })), ["answers.custom.size"]);
    assert.equal(await count("select count(*) from inbound_deliveries where target_id = $1", [form.id]), 0);
    assert.equal((await submit(form, jo({ "custom.size": "12", ...need }), { token: page })).status, 202);
    await drain();
    const [row] = await recorded(form);
    const { rows: [lead] } = await admin.query("select custom_values from leads where id = $1", [row.lead_id]);
    assert.deepEqual(Object.values(lead.custom_values).sort(), ["12", "BOXES"]);
    const { rows: [audit] } = await admin.query("select changes from audit_logs where entity_id = $1", [row.lead_id]);
    assert.deepEqual(audit.changes.customFields, ["need", "size"], "keys, never values");
  });

  await t.test("a malformed request is refused before anything is stored", async () => {
    const form = await live();
    const post = (options) => visit("POST", SUBMIT, address(form), options);
    assert.equal((await post({ raw: "{nope" })).status, 400);
    assert.equal((await post({ raw: "null" })).status, 400);
    assert.equal((await post({ raw: "[]" })).status, 400);
    assert.equal((await post({ body: { token: token(form) } })).status, 400);
    assert.equal((await post({ body: { token: token(form), answers: { lastName: { a: 1 } } } })).status, 400);
    assert.equal((await post({ body: { token: token(form), answers: jo(), ownerMembershipId: ownerId } })).status, 400);
    assert.equal((await post({ body: { token: token(form), answers: jo() }, headers: { "Content-Type": "text/plain" } })).status, 415);
    assert.equal((await post({ raw: JSON.stringify({ token: "x", answers: { lastName: "x".repeat(65 * 1024) } }) })).status, 413);
    assert.equal(await count("select count(*) from inbound_deliveries where target_id = $1", [form.id]), 0);
    for (const method of ["PUT", "DELETE", "OPTIONS"]) {
      const res = await fetch(`${base}/public/forms/${address(form)}/submissions`, { method });
      assert.ok(res.status === 404 && !res.headers.get("access-control-allow-origin"), method);
    }
  });

  await t.test("AC-ACQ-021 required consent: without it no lead, with it the version and the answer are kept", async () => {
    const form = await live(definition({ consent: { text: "You may contact me.", required: true } }));
    const page = token(form);
    const refused = await submit(form, jo({ email: "consent@example.com" }), { token: page });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error.code, "CONSENT_MISSING");
    await submit(form, jo({ email: "consent@example.com" }), { token: page, consent: false });
    await drain();
    assert.equal(await count("select count(*) from leads where email = 'consent@example.com'"), 0);
    assert.equal((await submit(form, jo({ email: "consent@example.com" }), { token: page, consent: true })).status, 202, "the same page, once agreed");
    await drain();
    const rows = await recorded(form);
    assert.deepEqual(rows.map((row) => [row.outcome, row.rejection_code, row.consent_given, row.form_version]), [["REJECTED", "CONSENT_MISSING", false, 2], ["CREATED", null, true, 2]]);
    const listed = (await as("GET", T.submissions, { sourceId: form.id })).body.data;
    assert.deepEqual(listed.map((entry) => [entry.formVersion, entry.consentGiven]), [[2, true], [2, false]]);
    // Optional consent records a no and still makes the lead.
    const optional = await live(definition({ consent: { text: "News, please.", required: false } }));
    await submit(optional, jo({ email: "no-news@example.com" }));
    await drain();
    const [row] = await recorded(optional);
    assert.deepEqual([row.outcome, row.consent_given], ["CREATED", false]);
  });

  await t.test("AC-ACQ-017 a page opened before a save is judged and recorded by what it showed", async () => {
    const form = await live(definition({ fields: [...definition().fields, field("companyName", { required: true })] }));
    const page = token(form);
    const next = await save(form, definition({ successMessage: "New words." }));
    assert.equal(next.body.data.formVersion, 3);
    assert.equal((await submit(form, jo(), { token: page })).status, 400, "the company its page required");
    assert.equal((await submit(form, jo({ companyName: "Acme", email: "old-page@example.com" }), { token: page })).status, 202);
    await drain();
    const [row] = await recorded(form);
    assert.equal(row.form_version, 2);
    const { rows: [lead] } = await admin.query("select company_name from leads where id = $1", [row.lead_id]);
    assert.equal(lead.company_name, "Acme");
  });

  await t.test("hidden values come from the form, never the visitor, and an archived option does not lose a lead", async () => {
    const segment = await custom({ key: "segment", label: "Segment", type: "SELECT", options: [{ key: "RETAIL", label: "Retail" }, { key: "TRADE", label: "Trade" }] });
    const form = await live(definition({ fields: [...definition().fields, field("custom.segment", { hidden: true, value: "TRADE" })] }));
    assert.ok(!(await visit("GET", PUBLIC, address(form))).body.data.questions.some((question) => question.key === "custom.segment"));
    await submit(form, jo({ email: "hidden@example.com", "custom.segment": "RETAIL" }));
    await drain();
    const value = async (email) => (await admin.query("select custom_values from leads where email = $1", [email])).rows[0].custom_values;
    assert.deepEqual(await value("hidden@example.com"), { [segment.id]: "TRADE" });
    await submit(form, jo({ email: "archived@example.com" }));
    await admin.query("update option_set_options set archived_at = now() where key = 'TRADE' and workspace_id = $1", [ws.id]);
    await drain();
    assert.deepEqual(await value("archived@example.com"), {});
  });

  await t.test("a submission accepted before a pause still becomes a lead; an owner who left leaves it unassigned", async () => {
    const form = await live(definition(), { defaultOwnerMembershipId: ws.memberships[2] });
    await submit(form, jo({ email: "just-in-time@example.com" }));
    await move("pause", form);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [ws.memberships[2]]);
    await drain();
    const [row] = await recorded(form);
    assert.deepEqual([row.outcome, row.owner_applied], ["CREATED", "UNASSIGNED_INACTIVE_OWNER"]);
    assert.equal((await as("GET", T.form, { sourceId: form.id })).body.data.attentionCode, "ASSIGNEE_INACTIVE");
    assert.equal(manager.name, "Max Manager");
  });

  await t.test("tokens signed with a retired key still count while the key is listed", async () => {
    const form = await live();
    const keys = tokens.keys.bind(tokens);
    const page = token(form);
    tokens.keys = () => [randomBytes(32), ...keys()];
    assert.equal(tokens.read(form.id, page)?.version, form.formVersion);
    tokens.keys = () => [randomBytes(32)];
    assert.equal(tokens.read(form.id, page), undefined);
    tokens.keys = keys;
  });

  await t.test("erasure removes forms and their versions before their sources", async () => {
    const purger = app.get(Participants).list(ErasurePurgers).find((entry) => entry.name === "acquisition.workspace").impl;
    while ((await purger.purge(drizzle(admin), ws.id, 5)) > 0);
    for (const table of ["lead_submissions", "capture_field_mappings", "capture_form_versions", "capture_forms", "capture_sources"]) assert.equal(await count(`select count(*) from ${table} where workspace_id = $1`, [ws.id]), 0, table);
  });
});
