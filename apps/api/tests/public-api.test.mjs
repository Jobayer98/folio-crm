import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, origin, startStack, validateResponse } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const contract = JSON.parse(readFileSync(new URL("../../../docs/openapi/public/v1/generated/openapi.json", import.meta.url), "utf8"));
const W = "/api/v1/workspaces/{workspaceId}";
const ALL = ["leads", "contacts", "companies"].flatMap((kind) => ["create", "read", "update"].map((verb) => `${kind}.${verb}`));
const UNKNOWN = "00000000-0000-4000-8000-000000000001";

// TC-INT-011 AC-INT-023 to 026 BR-INT-014 to 017 TM-144, TM-145: the public API over HTTP, as a customer's server
// calls it. Every response is validated against the public v1 bundle.
test("TC-INT-011 public API v1", async (t) => {
  const { admin, user, workspace, count, cleanup, redisCommand } = await startStack(t, "folio_public_api_test");
  process.env.PUBLIC_API_RATE_LIMIT_PER_MINUTE = "50000";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const internal = await client(base);

  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const gone = await user("Gus Gone");
  const stranger = await user("Sid Stranger");
  const ws = await workspace("Public Co", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: gone, role: "REP", status: "DEACTIVATED" }]);
  const other = await workspace("Elsewhere Ltd", [{ user: stranger, role: "OWNER" }]);
  const [, repMember, goneMember] = ws.memberships;

  const at = (path, id = ws.id) => path.replace("{workspaceId}", id);
  const newKey = async (ceiling, visibility = "WORKSPACE", { as = owner, id = ws.id } = {}) => {
    const made = await internal("POST", `${W}/api-keys`, {
      path: at(`${W}/api-keys`, id), as, headers: { "Idempotency-Key": randomUUID() },
      body: { name: "Booking system", ceiling, visibility, expiresInDays: 30 },
    });
    assert.equal(made.status, 201);
    return { id: made.body.data.key.id, secret: made.body.data.secret };
  };

  /** One request to the public API. Without `key` there is no Authorization; `idem` null sends no Idempotency-Key. */
  const send = (url) => async (method, path, { key, body, idem = randomUUID(), headers = {}, check = true } = {}) => {
    const write = method === "POST" || method === "PATCH";
    const res = await fetch(`${url}/public/api/v1/${path}`, {
      method,
      headers: {
        ...(key ? { Authorization: `Bearer ${key.secret}` } : {}),
        ...(write ? { "Content-Type": "application/json", ...(idem ? { "Idempotency-Key": idem } : {}) } : {}),
        ...headers,
      },
      ...(write && body !== undefined ? { body: typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body) } : {}),
    });
    const json = await res.json().catch(() => null);
    const [kind, id] = path.split("?")[0].split("/");
    if (check) validateResponse(method, `/public/api/v1/${kind}${id ? "/{id}" : ""}`, res.status, json, contract);
    assert.equal(res.headers.get("set-cookie"), null, "never sets a cookie");
    assert.equal(res.headers.get("access-control-allow-origin"), null, "never allows another origin");
    return { status: res.status, body: json, headers: res.headers, code: json?.error?.code };
  };
  const call = send(base);
  const full = await newKey([...ALL, "leads.assign"]);
  const createOnly = await newKey(["leads.create"], "NONE");

  await t.test("AC-INT-026 create, get, list and update every record type; audited as the key", async () => {
    const cases = {
      leads: { entity: "lead", create: { lastName: " Price ", firstName: "Jordan", email: "Jordan@Example.test", phone: "+44 20 7946 0958", source: "WEBSITE" }, update: { companyName: "Brightside" } },
      contacts: { entity: "contact", create: { lastName: "Quill", email: "quill@example.test" }, update: { jobTitle: "Baker" } },
      companies: { entity: "company", create: { name: "Brightside", domain: "Brightside.Example", address: "1 High St" }, update: { address: "2 High St" } },
    };
    for (const [kind, { entity, create, update }] of Object.entries(cases)) {
      const made = await call("POST", kind, { key: full, body: create });
      assert.equal(made.status, 201, kind);
      const record = made.body.data;
      assert.equal(record.ownerMembershipId, null, "BR-INT-014 no owner unless named");
      assert.equal(record.version, 1);
      assert.equal(made.headers.get("cache-control"), "no-store");
      assert.equal("ownerName" in record, false, "members' names are not part of v1");

      const got = await call("GET", `${kind}/${record.id}`, { key: full });
      assert.deepEqual(got.body.data, record);
      const listed = await call("GET", kind, { key: full });
      assert.deepEqual(listed.body, { data: [record], nextCursor: null });

      const changed = await call("PATCH", `${kind}/${record.id}`, { key: full, body: { expectedVersion: 1, ...update } });
      assert.equal(changed.status, 200, kind);
      assert.equal(changed.body.data.version, 2);

      const { rows } = await admin.query("select action, actor_type, actor_id, actor_label, actor_membership_id, request_id, changes::text from audit_logs where entity_id = $1", [record.id]);
      assert.deepEqual(rows.map((row) => row.action).sort(), [`${entity}.created`, `${entity}.updated`]);
      for (const row of rows) {
        assert.deepEqual([row.actor_type, row.actor_id, row.actor_label, row.actor_membership_id], ["INTEGRATION", full.id, "Booking system", null]);
        assert.ok(row.request_id);
        assert.ok(!row.changes.includes("High St"), "the address is recorded without its value");
      }
    }
    // The same rules as a member's form: trimmed, and the phone in international form.
    const { rows: [lead] } = await admin.query("select last_name, phone, owner_membership_id from leads where workspace_id = $1", [ws.id]);
    assert.deepEqual(lead, { last_name: "Price", phone: "+442079460958", owner_membership_id: null });
    assert.equal(await count("select count(*) from outbox_events where type = 'leads.lead-assigned'"), 0);
  });

  await t.test("AC-INT-024 a key without visibility creates a lead but reads none", async () => {
    const made = await call("POST", "leads", { key: createOnly, body: { lastName: "Webb", phone: "+442079460959" } });
    assert.equal(made.status, 201);
    for (const path of ["leads", `leads/${made.body.data.id}`, `leads/${UNKNOWN}`, "contacts", "companies"]) {
      const refused = await call("GET", path, { key: createOnly });
      assert.deepEqual([refused.status, refused.code], [403, "FORBIDDEN"], path);
    }
    for (const [kind, body] of [["contacts", { lastName: "No", email: "no@example.test" }], ["companies", { name: "No" }]]) {
      assert.equal((await call("POST", kind, { key: createOnly, body })).status, 403, kind);
    }
    assert.equal((await call("PATCH", `leads/${made.body.data.id}`, { key: createOnly, body: { expectedVersion: 1, firstName: "X" } })).status, 403);
    assert.equal(await count("select count(*) from contacts where last_name = 'No'"), 0);
  });

  await t.test("TM-144 an update answers with the record, so it needs the permission to read it", async () => {
    const blind = await newKey(["leads.update"]);
    const { rows: [lead] } = await admin.query("select id, version from leads where workspace_id = $1 limit 1", [ws.id]);
    const refused = await call("PATCH", `leads/${lead.id}`, { key: blind, body: { expectedVersion: lead.version, firstName: "Peek" } });
    assert.equal(refused.status, 403);
    assert.equal(await count("select count(*) from leads where first_name = 'Peek'"), 0);
  });

  await t.test("AC-INT-025 a write without a usable Idempotency-Key is 400 and writes nothing", async () => {
    const before = await count("select count(*) from leads");
    const missing = await call("POST", "leads", { key: full, body: { lastName: "A", email: "a@example.test" }, idem: null });
    assert.deepEqual([missing.status, missing.code], [400, "IDEMPOTENCY_KEY_REQUIRED"]);
    const patch = await call("PATCH", `leads/${UNKNOWN}`, { key: full, body: { expectedVersion: 1, firstName: "A" }, idem: null });
    assert.equal(patch.code, "IDEMPOTENCY_KEY_REQUIRED");
    for (const idem of ["has space", "x".repeat(65), "a/b"]) {
      assert.equal((await call("POST", "leads", { key: full, body: { lastName: "A", email: "a@example.test" }, idem })).status, 400, idem);
    }
    assert.equal(await count("select count(*) from leads"), before);
  });

  await t.test("a repeated write happens once, for its own key only", async () => {
    const idem = randomUUID();
    const body = { lastName: "Once", email: "once@example.test" };
    const answers = await Promise.all([1, 2, 3, 4].map(() => call("POST", "leads", { key: full, body, idem })));
    for (const answer of answers) assert.deepEqual([answer.status, answer.body.data.id], [201, answers[0].body.data.id]);
    assert.equal(await count("select count(*) from leads where last_name = 'Once'"), 1);
    const conflict = await call("POST", "leads", { key: full, body: { ...body, firstName: "Else" }, idem });
    assert.deepEqual([conflict.status, conflict.code], [409, "IDEMPOTENCY_CONFLICT"]);
    // The same value from another key is another request, and never shows the first key's answer.
    const theirs = await call("POST", "leads", { key: createOnly, body, idem });
    assert.equal(theirs.status, 201);
    assert.notEqual(theirs.body.data.id, answers[0].body.data.id);

    // An update repeated after it worked is not a version conflict.
    const id = answers[0].body.data.id;
    const again = randomUUID();
    const change = { key: full, body: { expectedVersion: 1, firstName: "Ann" }, idem: again };
    const first = await call("PATCH", `leads/${id}`, change);
    assert.equal(first.status, 200);
    assert.deepEqual((await call("PATCH", `leads/${id}`, change)).body, first.body);
    // The same value for another record is refused, not answered with this one.
    assert.equal((await call("PATCH", `leads/${theirs.body.data.id}`, change)).code, "IDEMPOTENCY_CONFLICT");

    // A refused write leaves the value free for the corrected request.
    const retry = randomUUID();
    assert.equal((await call("POST", "leads", { key: full, body: { lastName: "Fix", email: "fix@example.test", source: "NOPE" }, idem: retry })).status, 400);
    assert.equal((await call("POST", "leads", { key: full, body: { lastName: "Fix", email: "fix@example.test" }, idem: retry })).status, 201);
  });

  await t.test("AC-INT-023, 025 only a working key is a credential; the same 401 otherwise", async () => {
    const T = `${W}/api-keys/{apiKeyId}/revoke`;
    const revoked = await newKey(["leads.read"]);
    const writer = await newKey(["leads.create"], "NONE");
    const idem = randomUUID();
    const last = { lastName: "Last", email: "last@example.test" };
    assert.equal((await call("POST", "leads", { key: writer, body: last, idem })).status, 201);
    for (const key of [revoked, writer]) assert.equal((await internal("POST", T, { path: at(T).replace("{apiKeyId}", key.id), as: owner })).status, 200);
    const expired = await newKey(["leads.read"]);
    await admin.query("update api_keys set created_at = now() - interval '31 days', expires_at = now() - interval '1 second' where id = $1", [expired.id]);
    const unknown = { secret: `fk_AAAAAAAA_${"a".repeat(43)}` };
    const answers = {
      "no key": await call("GET", "leads"),
      "only a session cookie": await call("GET", "leads", { headers: { Cookie: owner.cookie, Origin: origin } }),
      "a session cookie and a wrong key": await call("GET", "leads", { key: unknown, headers: { Cookie: owner.cookie } }),
      "a session token as the key": await call("GET", "leads", { headers: { Authorization: `Bearer ${owner.cookie.split("=")[1]}` } }),
      "Basic": await call("GET", "leads", { headers: { Authorization: `Basic ${full.secret}` } }),
      "in the query": await call("GET", `leads?api_key=${full.secret}`),
      revoked: await call("GET", "leads", { key: revoked }),
      expired: await call("GET", "leads", { key: expired }),
      unknown: await call("GET", "leads", { key: unknown }),
      "a write with a session cookie": await call("POST", "leads", { headers: { Cookie: owner.cookie, Origin: origin }, body: { lastName: "C", email: "c@example.test" } }),
      "a repeat of a write after revocation": await call("POST", "leads", { key: writer, body: last, idem }),
    };
    for (const [name, answer] of Object.entries(answers)) {
      const { requestId, ...error } = answer.body.error;
      assert.ok(requestId);
      assert.deepEqual({ status: answer.status, error }, { status: 401, error: { code: "UNAUTHORIZED", message: "A valid API key is required." } }, name);
      assert.equal(answer.headers.get("www-authenticate"), "Bearer", name);
    }
    // An API key opens nothing in the browser API.
    const crossed = await fetch(`${base}${at(`${W}/leads`)}`, { headers: { Authorization: `Bearer ${full.secret}` } });
    assert.equal(crossed.status, 401);
    // A working key with somebody's cookie acts as the key.
    const made = await call("POST", "leads", { key: createOnly, headers: { Cookie: owner.cookie }, body: { lastName: "Both", email: "both@example.test" } });
    assert.equal(await count("select count(*) from audit_logs where entity_id = $1 and actor_type = 'INTEGRATION'", [made.body.data.id]), 1);
  });

  await t.test("BR-INT-014 naming an owner", async () => {
    const lead = (extra) => ({ lastName: "Owned", email: "owned@example.test", ...extra });
    const named = await call("POST", "leads", { key: full, body: lead({ ownerMembershipId: repMember }) });
    assert.equal(named.status, 201);
    assert.equal(named.body.data.ownerMembershipId, repMember);
    const { rows } = await admin.query("select actor_kind, actor_id, actor_membership_id, payload from outbox_events where type = 'leads.lead-assigned'");
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].actor_kind, rows[0].actor_id, rows[0].actor_membership_id], ["INTEGRATION", full.id, null]);
    assert.equal(rows[0].payload.toMembershipId, repMember);

    assert.equal((await call("POST", "leads", { key: createOnly, body: lead({ ownerMembershipId: repMember }) })).status, 403, "without leads.assign");
    assert.equal((await call("POST", "leads", { key: createOnly, body: { lastName: "Free", email: "free@example.test", ownerMembershipId: null } })).status, 201, "null is no owner");
    for (const [who, id] of [["inactive", goneMember], ["another workspace's", other.memberships[0]], ["unknown", UNKNOWN]]) {
      const refused = await call("POST", "leads", { key: full, body: lead({ ownerMembershipId: id }) });
      assert.deepEqual([refused.status, refused.code], [400, "INACTIVE_MEMBER"], who);
    }
    for (const [kind, body] of [["contacts", { lastName: "Own", email: "own@example.test" }], ["companies", { name: "Own" }]]) {
      assert.equal((await call("POST", kind, { key: full, body: { ...body, ownerMembershipId: repMember } })).status, 403, kind);
      const free = await call("POST", kind, { key: full, body: { ...body, ownerMembershipId: null } });
      assert.equal(free.status, 201, kind);
      const patch = (change) => call("PATCH", `${kind}/${free.body.data.id}`, { key: full, body: { expectedVersion: 1, ...change } });
      assert.equal((await patch({ ownerMembershipId: repMember })).status, 403, kind);
      await admin.query(`update ${kind} set owner_membership_id = $1 where id = $2`, [repMember, free.body.data.id]);
      assert.equal((await patch({ ownerMembershipId: null })).status, 403, `${kind}: nor take the owner away`);
      // Naming the owner it already has changes nothing.
      assert.equal((await patch({ ownerMembershipId: repMember, phone: "+442079460960" })).status, 200, kind);
    }
  });

  await t.test("AC-INT-026 writes follow the internal rules", async () => {
    const F = `${W}/custom-fields`;
    const field = await internal("POST", F, { path: at(F), as: owner, headers: { "Idempotency-Key": randomUUID() }, body: { entity: "COMPANY", key: "seats", label: "Seats", type: "NUMBER", numberScale: 0, required: false } });
    assert.equal(field.status, 201, JSON.stringify(field.body));
    const { key: seats } = field.body.data;
    const x = { lastName: "X", email: "x@example.test" };
    const cases = [
      ["leads", { email: "x@example.test" }, 400, "INVALID_INPUT"],
      ["leads", { lastName: "X" }, 400, "INVALID_INPUT"],
      ["leads", { lastName: "X", email: "not an email" }, 400, "INVALID_INPUT"],
      ["leads", { lastName: "X", phone: "020 7946 0958" }, 400, "INVALID_INPUT"],
      ["leads", { ...x, source: "NOT_A_SOURCE" }, 400],
      ["leads", { ...x, status: "QUALIFIED" }, 400, "INVALID_INPUT"],
      ["leads", { ...x, workspaceId: other.id }, 400, "INVALID_INPUT"],
      ["leads", { ...x, tagIds: [UNKNOWN] }, 400],
      ["leads", { ...x, customFields: { nope: 1 } }, 400],
      ["contacts", { lastName: "X" }, 400, "INVALID_INPUT"],
      ["contacts", { lastName: "X", email: "QUILL@example.test" }, 409, "EMAIL_IN_USE"],
      ["contacts", { ...x, companyId: UNKNOWN }, 404, "NOT_FOUND"],
      ["companies", {}, 400, "INVALID_INPUT"],
      ["companies", { name: "X", website: "javascript:alert(1)" }, 400, "INVALID_INPUT"],
      ["companies", { name: "X", customFields: { [seats]: "many" } }, 400],
      ["companies", [], 400, "INVALID_INPUT"],
      ["companies", "null", 400, "INVALID_INPUT"],
    ];
    const records = "select (select count(*) from leads) + (select count(*) from contacts) + (select count(*) from companies) as count";
    const before = await count(records);
    for (const [kind, body, status, code] of cases) {
      const refused = await call("POST", kind, { key: full, body });
      assert.equal(refused.status, status, `${kind} ${JSON.stringify(body)}`);
      if (code) assert.equal(refused.code, code, `${kind} ${JSON.stringify(body)}`);
    }
    assert.equal(await count(records), before);

    const made = await call("POST", "companies", { key: full, body: { name: "Seated", customFields: { [seats]: "12" } } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(Number(made.body.data.customFields[seats]), 12);

    // Updates: a stale version, a cleared required field, nothing to change, a final lead.
    const lead = (await call("POST", "leads", { key: full, body: { lastName: "Rules", email: "rules@example.test" } })).body.data;
    const patch = (body, id = lead.id) => call("PATCH", `leads/${id}`, { key: full, body });
    assert.equal((await patch({ expectedVersion: 9, firstName: "A" })).code, "VERSION_CONFLICT");
    assert.equal((await patch({ expectedVersion: 1, email: null })).status, 400);
    assert.equal((await patch({ expectedVersion: 1, lastName: null })).status, 400);
    assert.equal((await patch({ expectedVersion: 1 })).status, 400);
    assert.equal((await patch({ firstName: "A" })).status, 400);
    assert.equal((await patch({ expectedVersion: 1, ownerMembershipId: repMember })).status, 400, "a lead's owner is not part of an update");
    assert.equal((await patch({ expectedVersion: 1, firstName: "A" }, UNKNOWN)).status, 404);
    assert.equal((await patch({ expectedVersion: 1, firstName: "A" }, "not-an-id")).status, 400);
    await admin.query("update leads set status = 'DISQUALIFIED', disqualification_reason = 'Spam' where id = $1", [lead.id]);
    assert.equal((await patch({ expectedVersion: 1, firstName: "A" })).code, "LEAD_FINAL");
    // Two changes from the same version: one wins.
    const raced = (await call("POST", "leads", { key: full, body: { lastName: "Race", email: "race@example.test" } })).body.data;
    const outcomes = await Promise.all(["A", "B"].map((firstName) => patch({ expectedVersion: 1, firstName }, raced.id)));
    assert.deepEqual(outcomes.map((answer) => answer.status).sort(), [200, 409]);
  });

  await t.test("a contact's company is hidden from a key that may not read companies", async () => {
    const company = (await call("POST", "companies", { key: full, body: { name: "Hidden Works" } })).body.data;
    const contact = (await call("POST", "contacts", { key: full, body: { lastName: "Linked", email: "linked@example.test", companyId: company.id } })).body.data;
    assert.deepEqual([contact.companyId, contact.companyRestricted], [company.id, false]);
    const narrow = await newKey(["contacts.create", "contacts.read"]);
    const seen = await call("GET", `contacts/${contact.id}`, { key: narrow });
    assert.deepEqual([seen.body.data.companyId, seen.body.data.companyRestricted], [null, true]);
    assert.ok(!JSON.stringify(seen.body).includes(company.id));
    assert.deepEqual((await call("GET", `contacts?companyId=${company.id}`, { key: narrow })).body.data, []);
    assert.equal((await call("GET", `contacts?companyId=${company.id}`, { key: full })).body.data.length, 1);
    const linked = { lastName: "Try", email: "try@example.test", companyId: company.id };
    assert.equal((await call("POST", "contacts", { key: narrow, body: linked })).status, 404);
    await admin.query("update companies set archived_at = now() where id = $1", [company.id]);
    assert.equal((await call("POST", "contacts", { key: full, body: linked })).code, "COMPANY_ARCHIVED");
  });

  await t.test("lists page by cursor and stay inside their filters", async () => {
    const total = await count("select count(*) from leads where workspace_id = $1 and archived_at is null", [ws.id]);
    const seen = [];
    let cursor;
    do {
      const page = await call("GET", `leads?limit=3&sort=name&direction=asc${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { key: full });
      assert.equal(page.status, 200);
      assert.ok(page.body.data.length <= 3);
      seen.push(...page.body.data.map((lead) => lead.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    assert.equal(seen.length, total);
    assert.equal(new Set(seen).size, total);

    const { body: { nextCursor } } = await call("GET", "leads?limit=1", { key: full });
    for (const query of ["limit=0", "limit=101", "limit=ten", "page=1", "page=2&limit=1", "sort=email", "status=OPEN", "unknown=1", "cursor=nonsense", `cursor=${nextCursor}&sort=name`]) {
      assert.equal((await call("GET", `leads?${query}`, { key: full })).status, 400, query);
    }
    assert.equal((await call("GET", "leads?limit=100", { key: full })).status, 200);
    assert.equal((await call("GET", `leads/${seen[0]}?x=1`, { key: full })).status, 400);
    const owned = await call("GET", `leads?owner=${repMember}`, { key: full });
    assert.deepEqual(owned.body.data.map((lead) => lead.lastName), ["Owned"]);
    const found = await call("GET", "leads?status=DISQUALIFIED&status=NEW&q=rules", { key: full });
    assert.deepEqual(found.body.data.map((lead) => lead.lastName), ["Rules"]);
    // Another workspace's cursor is not accepted.
    const foreign = await newKey(["leads.read"], "WORKSPACE", { as: stranger, id: other.id });
    assert.equal((await call("GET", `leads?limit=1&cursor=${nextCursor}`, { key: foreign })).status, 400);
  });

  await t.test("a key reaches its own workspace only", async () => {
    const foreign = await newKey(ALL, "WORKSPACE", { as: stranger, id: other.id });
    for (const kind of ["leads", "contacts", "companies"]) {
      assert.deepEqual((await call("GET", kind, { key: foreign })).body.data, [], kind);
      const { rows: [row] } = await admin.query(`select id, version from ${kind} where workspace_id = $1 limit 1`, [ws.id]);
      assert.equal((await call("GET", `${kind}/${row.id}`, { key: foreign })).status, 404, kind);
      assert.equal((await call("PATCH", `${kind}/${row.id}`, { key: foreign, body: { expectedVersion: row.version, phone: "+442079460961" } })).status, 404, kind);
    }
    // A workspace awaiting erasure answers nobody.
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days' where id = $1", [other.id]);
    assert.equal((await call("GET", "leads", { key: foreign })).status, 401);
  });

  await t.test("BR-INT-015 no access from another site's page", async () => {
    const preflight = await fetch(`${base}/public/api/v1/leads`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" },
    });
    const read = await call("GET", "leads?limit=1", { key: full, headers: { Origin: "https://evil.example" } });
    for (const { headers } of [preflight, read]) assert.deepEqual([...headers.keys()].filter((name) => name.startsWith("access-control-")), []);
  });

  await t.test("bodies: JSON only, at most 256 KiB; other methods and paths do not exist", async () => {
    const post = (body, headers = {}) => call("POST", "leads", { key: full, body, headers });
    assert.equal((await post("lastName=X", { "Content-Type": "application/x-www-form-urlencoded" })).status, 415);
    assert.equal((await post('{"lastName":"X"}', { "Content-Type": "text/plain" })).status, 415);
    assert.equal((await post('{"lastName":')).status, 400);
    assert.equal((await post("")).status, 400);
    assert.equal((await post(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]))).status, 400);
    assert.equal((await post({ lastName: "X", email: "x@example.test", firstName: "x".repeat(256 * 1024) })).status, 413);
    // Without a declared length the cap still holds.
    const status = await new Promise((resolve, reject) => {
      const headers = { Authorization: `Bearer ${full.secret}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID(), "Transfer-Encoding": "chunked" };
      const req = request(`${base}/public/api/v1/leads`, { method: "POST", headers }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      for (let i = 0; i < 5; i += 1) req.write("x".repeat(64 * 1024));
    });
    assert.equal(status, 413);
    // A sender still sending when it is refused gets the answer, not a reset connection.
    const answer = await new Promise((resolve, reject) => {
      const { hostname, port } = new URL(base);
      const size = 400 * 1024;
      let text = "";
      const socket = connect(Number(port), hostname, async () => {
        socket.write(`POST /public/api/v1/leads HTTP/1.1\r\nHost: ${hostname}\r\nAuthorization: Bearer ${full.secret}\r\nContent-Type: application/json\r\nIdempotency-Key: ${randomUUID()}\r\nContent-Length: ${size}\r\n\r\n`);
        for (let sent = 0; sent < size; sent += 100 * 1024) {
          socket.write("x".repeat(100 * 1024));
          await new Promise((next) => setTimeout(next, 100));
        }
      });
      socket.on("data", (chunk) => (text += chunk));
      socket.on("error", reject);
      socket.on("close", () => resolve(text));
    });
    assert.match(answer, /^HTTP\/1\.1 413 /);
    assert.match(answer, /PAYLOAD_TOO_LARGE/);
    for (const [method, path] of [["DELETE", `leads/${UNKNOWN}`], ["PUT", `leads/${UNKNOWN}`], ["GET", "deals"], ["GET", ""]]) {
      assert.equal((await call(method, path, { key: full, check: false })).status, 404, `${method} ${path}`);
    }
  });

  await t.test("AC-INT-025 TM-145 limits per key and per address", async () => {
    process.env.PUBLIC_API_RATE_LIMIT_PER_MINUTE = "4";
    const limited = await createApp();
    await limited.listen(await freePort(), "127.0.0.1");
    cleanup.push(() => limited.close());
    const slow = send(await limited.getUrl());
    const [one, two] = [await newKey(["leads.read"]), await newKey(["leads.read"])];
    // This file's own requests filled the address window already.
    await redisCommand("FLUSHALL");
    const statuses = [];
    for (let i = 0; i < 5; i += 1) statuses.push((await slow("GET", "leads", { key: one })).status);
    assert.deepEqual(statuses, [200, 200, 200, 200, 429]);
    const refused = await slow("GET", "leads", { key: one });
    assert.equal(refused.code, "RATE_LIMITED");
    const wait = Number(refused.headers.get("retry-after"));
    assert.ok(wait >= 1 && wait <= 60);
    assert.equal((await slow("GET", "leads", { key: two })).status, 200, "another key is not affected");
    // Twice the key's limit from one address, refused before the key is looked at.
    assert.equal((await slow("GET", "leads")).status, 401);
    assert.equal((await slow("GET", "leads")).status, 429);
  });
});
