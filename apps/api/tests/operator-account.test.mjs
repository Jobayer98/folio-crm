import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PASSWORD, codeFor, startConsole } from "./operator-stack.mjs";

test("the operator's own account, and the log as a file", async (t) => {
  const { admin, browser, count, operator, entries, forgetCodes, liftLimits } = await startConsole(t, "folio_operator_account_test");
  const ana = await operator("Security Admin", "Ana Costa");
  const ben = await operator("Read-only Admin", "Ben Osei");
  /** Another browser of the same person. */
  const signIn = async (who, password = PASSWORD) => {
    await forgetCodes();
    const client = await browser();
    const first = await client.call("POST", "login", { body: { email: who.email, password } });
    if (first.status !== 200) return first;
    assert.equal((await client.call("POST", "verify", { body: { code: codeFor(who.secret) } })).status, 200);
    return client;
  };

  await t.test("AC-OPS-018: name and job title change with the version that was read; email and role cannot", async () => {
    const { version, email, role } = ana.me;
    const changed = await ana.call("PATCH", "me", { body: { version, name: "  Ana Costa-Lima ", jobTitle: "Head of security" } });
    assert.equal(changed.status, 200);
    const now = changed.body.data;
    assert.deepEqual([now.name, now.jobTitle, now.version, now.email, now.role], ["Ana Costa-Lima", "Head of security", version + 1, email, role]);
    const [entry] = await entries("action = 'operator.update'");
    assert.deepEqual([entry.before, entry.after], [{ name: "Ana Costa", jobTitle: null }, { name: "Ana Costa-Lima", jobTitle: "Head of security" }]);

    const stale = await ana.call("PATCH", "me", { body: { version, name: "Someone else", jobTitle: null } });
    assert.deepEqual([stale.status, stale.code], [409, "VERSION_CONFLICT"]);
    // Two changes from the same version at once: one of them wins.
    const both = await Promise.all(["One", "Two"].map((name) => ana.call("PATCH", "me", { body: { version: now.version, name, jobTitle: null } })));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);

    const body = { version: now.version + 1, name: "Ana", jobTitle: null };
    for (const wrong of [{ ...body, email: "new@folio.test" }, { ...body, role: "Super Admin" }, { ...body, roleId: randomUUID() }, { ...body, status: "ACTIVE" }, { ...body, name: "" }, { ...body, name: " " }, { ...body, name: "x".repeat(81) }, { ...body, name: "a\u0007b" }, { ...body, jobTitle: "" }, { ...body, version: 0 }, { name: "Ana", jobTitle: null }, {}]) {
      assert.equal((await ana.call("PATCH", "me", { body: wrong })).status, 400, JSON.stringify(wrong));
    }
    const { rows: [row] } = await admin.query("select o.email, r.name as role from operators o join operator_roles r on r.id = o.role_id where o.id = $1", [ana.id]);
    assert.deepEqual(row, { email, role });
    assert.equal((await ana.call("PATCH", "me", { body: { ...body, name: "x".repeat(80) } })).status, 200, "80 characters fit");
  });

  await t.test("AC-OPS-018: a new password needs the current one and ends the other sessions", async () => {
    await liftLimits();
    const other = await signIn(ana);
    const next = "Another horse 43";
    const wrong = await ana.call("POST", "me/password", { body: { currentPassword: "Wrong horse 42", password: next } });
    assert.deepEqual([wrong.status, Object.keys(wrong.body.error.details)], [400, ["currentPassword"]]);
    const weak = await ana.call("POST", "me/password", { body: { currentPassword: PASSWORD, password: "too short 1" } });
    assert.deepEqual([weak.status, Object.keys(weak.body.error.details)], [400, ["password"]]);
    assert.equal((await other.call("GET", "me")).status, 200, "a refused change ends nothing");
    assert.equal((await ana.call("POST", "me/password", { body: { currentPassword: PASSWORD, password: next } })).status, 204);
    assert.equal((await ana.call("GET", "me")).status, 200, "this session stays");
    assert.equal((await other.call("GET", "me")).status, 401);
    assert.equal((await ben.call("GET", "me")).status, 200, "nobody else is signed out");
    assert.equal((await signIn(ana)).status, 401, "the old password is gone");
    ana.password = next;
    const logged = await entries("action = 'operator.change-password'");
    assert.deepEqual(logged.map((e) => e.result), ["FAILURE", "SUCCESS"]);
    assert.ok(!JSON.stringify(logged).includes("horse"));
    // The limit counts attempts per person, right or wrong.
    for (let i = 0; i < 2; i += 1) await ana.call("POST", "me/password", { body: { currentPassword: "Wrong horse 42", password: next } });
    const limited = await ana.call("POST", "me/password", { body: { currentPassword: next, password: PASSWORD } });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
  });

  await t.test("AC-OPS-018: preferences are kept, whole and nothing else", async () => {
    assert.deepEqual(ana.me.preferences, { incidents: true, disputes: true, accessDecisions: true, weeklySummary: false });
    const wanted = { incidents: false, disputes: false, accessDecisions: true, weeklySummary: true };
    assert.deepEqual((await ana.call("PUT", "me/preferences", { body: wanted })).body.data.preferences, wanted);
    assert.deepEqual((await ana.call("GET", "me")).body.data.preferences, wanted);
    for (const wrong of [{}, { incidents: true }, { ...wanted, incidents: "yes" }, { ...wanted, sms: true }]) {
      assert.equal((await ana.call("PUT", "me/preferences", { body: wrong })).status, 400, JSON.stringify(wrong));
    }
    assert.deepEqual((await ben.call("GET", "me")).body.data.preferences, ben.me.preferences);
  });

  await t.test("AC-OPS-018: open sessions are listed and ended; someone else's does not exist", async () => {
    await liftLimits();
    const other = await signIn(ana, ana.password);
    // One idle, one too old and one whose code was never entered are not open.
    await admin.query(`insert into operator_sessions (operator_id, token_hash, created_at, expires_at, confirmed_at, last_seen_at) values
      ($1, repeat('a', 64), now(), now() + interval '1 hour', now(), now() - interval '2 days'), ($1, repeat('b', 64), now() - interval '9 hours', now() - interval '1 second', now(), now()), ($1, repeat('c', 64), now(), now() + interval '1 hour', null, now())`, [ana.id]);
    const { data } = (await ana.call("GET", "me/sessions")).body;
    assert.deepEqual(data.map((s) => s.current).sort(), [false, true]);
    assert.equal(data.filter((s) => s.ip === "127.0.0.1").length, 2);
    const target = data.find((s) => !s.current).id;
    const end = (who, id) => who.call("DELETE", "me/sessions/{sessionId}", { path: `me/sessions/${id}` });
    assert.equal((await end(ben, target)).status, 404);
    assert.equal((await end(ana, randomUUID())).status, 404);
    assert.equal((await end(ana, "1")).status, 400);
    assert.equal((await other.call("GET", "me")).status, 200);
    assert.deepEqual([(await end(ana, target)).status, (await end(ana, target)).status], [204, 204]);
    assert.equal((await other.call("GET", "me")).status, 401);
    assert.equal((await entries("action = 'session.revoke'")).length, 1, "ending it again changes nothing and logs nothing");
  });

  const download = (who, query = "") => who.call("GET", "audit/export", { path: `audit/export?${query}` });
  await t.test("AC-OPS-016: an export has the filtered rows, is logged, and no cell can run as a formula", async () => {
    await admin.query("insert into operator_audit_logs (operator_name, action, result, resource_type, resource_label, reason) values ('=HYPERLINK(\"x\")', 'operator.update', 'SUCCESS', 'operator', '+1', 'Said \"no\", twice')");
    const file = await download(ana, "action=operator.update&result=SUCCESS&sort=time");
    assert.equal(file.status, 200);
    assert.match(file.headers.get("content-type"), /^text\/csv/);
    assert.match(file.headers.get("content-disposition"), /^attachment; filename="audit-log-\d{4}-\d\d-\d\d\.csv"$/);
    const matching = await count("select count(*) from operator_audit_logs where action = 'operator.update' and result = 'SUCCESS'");
    assert.deepEqual([file.headers.get("x-export-rows"), file.headers.get("x-export-complete")], [String(matching), "true"]);
    const lines = file.text.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    assert.equal(lines.length, matching + 1);
    assert.match(lines[0], /^Time \(UTC\),Administrator,Role,Action,Result/);
    assert.ok(lines.slice(1).every((line) => line.includes("operator.update")));
    assert.ok(lines.at(-1).includes(`"'=HYPERLINK(""x"")"`) && lines.at(-1).includes(",'+1,") && lines.at(-1).includes('"Said ""no"", twice"'), lines.at(-1));
    const [logged] = await entries("action = 'audit.export'");
    assert.deepEqual([logged.operator_id, logged.details], [ana.id, { rows: matching, complete: true, filters: { action: ["operator.update"], result: ["SUCCESS"] } }]);
    for (const query of ["page=2", "limit=10", "from=2026-02-02&to=2026-02-01", "action=DROP"]) assert.equal((await download(ana, query)).status, 400, query);
    assert.equal((await entries("action = 'audit.export'")).length, 1, "a refused export is not an export");
    const empty = await download(ana, "to=2020-01-01");
    assert.deepEqual([empty.status, empty.headers.get("x-export-rows"), empty.text.trimEnd().split("\r\n").length], [200, "0", 1]);
  });

  await t.test("AC-OPS-016: an export stops at 10,000 rows and says so, and so does the list", async () => {
    const fill = (rows, name) => admin.query("insert into operator_audit_logs (operator_name, action, result) select $2, 'operator.update', 'SUCCESS' from generate_series(1, $1::int)", [rows, name]);
    await fill(10_000, "Exactly");
    await fill(10_001, "One over");
    const file = async (name) => {
      const { headers, text } = await download(ana, `search=${name}`);
      return [headers.get("x-export-rows"), headers.get("x-export-complete"), text.trimEnd().split("\r\n").length];
    };
    assert.deepEqual(await file("Exactly"), ["10000", "true", 10_001]);
    assert.deepEqual(await file("One%20over"), ["10000", "false", 10_001]);
    const list = async (query) => (await ana.call("GET", "audit", { path: `audit?${query}` })).body;
    const last = await list("search=One%20over&limit=100&page=100");
    assert.deepEqual([last.total, last.more, last.data.length], [10_000, true, 100]);
    assert.equal((await list("search=One%20over&limit=100&page=101")).data.length, 0);
    assert.equal((await list("search=Exactly&limit=1")).more, false);
    await liftLimits();
    const tries = [];
    for (let i = 0; i < 11; i += 1) tries.push((await download(ben, "to=2020-01-01")).status);
    assert.deepEqual(tries, [...Array(10).fill(200), 429]);
  });
});
