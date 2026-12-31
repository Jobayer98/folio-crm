import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { hashPassword } from "../dist/auth/public.js";
import { SignalHub } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { startConsole } from "./operator-stack.mjs";
import { client, origin } from "./stack.mjs";

const PASSWORD = "Correct horse battery 42";
const NEW_PASSWORD = "A different horse 43";
const REASON = "Their company asked us to, ticket 4711.";
const bundle = JSON.parse(readFileSync(new URL("../../../docs/openapi/generated/openapi.json", import.meta.url), "utf8"));

// TC-OPS-007: the people an administrator sees, and what closing, unlocking and signing out do to a real sign-in.
test("TC-OPS-007 users: list, disable, unlock, sessions and security events", async (t) => {
  const { app, admin, count, operator, entries, user, workspace, redisCommand, mail, liftLimits, cleanup } = await startConsole(t, "folio_operator_users_test", { mail: true });
  const base = await app.getUrl();
  const crm = await client(base);
  process.env.WORKER_HEALTH_PORT = "0";
  const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 100 });
  cleanup.push(() => worker.close());

  const viewer = await operator("Read-only Admin");
  const billing = await operator("Billing Admin");
  const sam = await operator("Support Admin", "Sam Support");
  const sid = await operator("Security Admin", "Sid Secure");

  const passwordHash = await hashPassword(PASSWORD);
  /** A person who really can sign in; the fixtures' own hash fits no password. */
  const person = async (name, email) => {
    const made = await user(name, email);
    await admin.query("update users set password_hash = $2 where id = $1", [made.id, passwordHash]);
    await admin.query("delete from auth_sessions where user_id = $1", [made.id]);
    return made;
  };
  const olga = await person("Olga Owner", "olga@northwind.test");
  const rae = await person("Rae Rep", "rae@northwind.test");
  const lone = await person("Lone Wolf", "lone@nowhere.test");
  const pending = await person("Pia Pending", "pia@pending.test");
  await admin.query("update users set verified_at = null where id = $1", [pending.id]);
  const north = await workspace("Northwind", [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }]);
  await workspace("Southwind", [{ user: olga, role: "OWNER" }, { user: rae, role: "ADMIN", status: "DEACTIVATED" }]);

  /** Attempt limits have tests of their own; here they would stand in the way. */
  const lift = async () => {
    await liftLimits();
    const keys = (await redisCommand("--scan", "--pattern", "auth:*")).stdout.split(/\r?\n/).filter(Boolean);
    if (keys.length) await redisCommand("del", ...keys);
  };
  /** One browser of the CRM: its cookies and a user agent of its own. */
  const device = async (agent = "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36") => {
    const first = await fetch(`${base}/api/v1/auth/csrf`);
    const jar = new Map();
    const keep = (res) => {
      for (const line of res.headers.getSetCookie()) {
        const [name, value] = line.split(";")[0].split("=");
        jar.set(name, value);
      }
    };
    keep(first);
    const token = (await first.json()).data.token;
    const call = async (method, path, body) => {
      const res = await fetch(`${base}/api/v1/${path}`, {
        method,
        headers: { Cookie: [...jar].map((pair) => pair.join("=")).join("; "), Origin: origin, "X-CSRF-Token": token, "User-Agent": agent, ...(body && { "Content-Type": "application/json" }) },
        body: body && JSON.stringify(body),
      });
      keep(res);
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    return { call, jar, login: async (who, password = PASSWORD) => { await lift(); return call("POST", "auth/login", { email: who.email, password }); }, me: () => call("GET", "auth/me"), refresh: () => call("POST", "auth/refresh", {}) };
  };
  const signedIn = async (who, agent) => {
    const browser = await device(agent);
    assert.equal((await browser.login(who)).status, 200);
    return browser;
  };
  const fail = async (who, times) => {
    const browser = await device();
    for (let n = 0; n < times; n += 1) assert.equal((await browser.login(who, "wrong password here")).status, 401);
  };

  const U = "users/{userId}";
  const get = (who, part = "", by = viewer, query = "") => by.call("GET", `${U}${part}`, { path: `users/${who.id ?? who}${part}${query}` });
  const read = async (who) => (await get(who)).body.data;
  const act = (who, action, { by = sam, reason = REASON, ...body } = {}) => by.call("POST", `${U}/${action}`, { path: `users/${who.id ?? who}/${action}`, body: { reason, ...body } });
  const resend = (who, by = sam) => by.call("POST", `${U}/resend-verification`, { path: `users/${who.id}/resend-verification` });
  const endOne = (who, sessionId, by = sam) => by.call("DELETE", `${U}/sessions/{sessionId}`, { path: `users/${who.id}/sessions/${sessionId}` });
  const list = async (query = "", by = viewer) => {
    const res = await by.call("GET", "users", { path: `users${query}` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };
  const names = async (query) => (await list(query)).data.map((row) => row.name);
  const kinds = async (who) => (await get(who, "/security-events", viewer, "?limit=100")).body.data.map((event) => event.kind);
  const refused = (res, status, code) => assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));

  await t.test("AC-OPS-032 the list, its filters and the counts are those of the database", async () => {
    await admin.query("update users set last_active_at = now() - interval '31 days', created_at = '2026-01-15T23:59:59Z' where id = $1", [lone.id]);
    await admin.query("update users set last_active_at = now() - interval '29 days' where id = $1", [rae.id]);
    const all = await list("?sort=name");
    assert.deepEqual([all.total, all.more, all.data.map((row) => row.name)], [4, false, ["Lone Wolf", "Olga Owner", "Pia Pending", "Rae Rep"]]);
    assert.deepEqual(all.data[1], { id: olga.id, name: "Olga Owner", email: olga.email, status: "ACTIVE", verified: true, businesses: 2, sessions: 0, registeredAt: all.data[1].registeredAt, lastActiveAt: null });
    assert.deepEqual((await names("?sort=-active")).slice(0, 2), ["Rae Rep", "Lone Wolf"], "who was never active comes last");
    assert.deepEqual((await names("?sort=active")).slice(0, 2), ["Lone Wolf", "Rae Rep"]);
    assert.deepEqual(await names("?businesses=several"), ["Olga Owner"]);
    assert.deepEqual(await names("?businesses=one"), ["Rae Rep"], "a membership that ended does not count");
    assert.deepEqual(await names("?businesses=none&sort=name"), ["Lone Wolf", "Pia Pending"]);
    assert.deepEqual(await names("?businesses=one,several&sort=name"), ["Olga Owner", "Rae Rep"]);
    assert.deepEqual(await names("?verified=no"), ["Pia Pending"]);
    assert.equal((await list("?verified=yes,no")).total, 4);
    assert.deepEqual(await names("?status=PENDING"), ["Pia Pending"]);
    assert.deepEqual(await names("?from=2026-01-15&to=2026-01-15"), ["Lone Wolf"], "both days are included, in UTC");
    assert.deepEqual(await names("?to=2026-01-14"), []);
    assert.deepEqual(await names("?search=NORTHWIND&sort=name"), ["Olga Owner", "Rae Rep"]);
    assert.deepEqual(await names(`?search=${rae.id}`), ["Rae Rep"]);
    assert.deepEqual(await names("?search=%25"), [], "a wildcard is only a character");
    assert.deepEqual([(await list("?limit=3&page=2")).data.length, (await list("?limit=3&page=9")).data.length], [1, 0]);
    for (const query of ["?status=GONE", "?verified=maybe", "?businesses=2", "?sort=email", "?limit=101", "?page=0", "?from=2026-02-02&to=2026-02-01", "?password=x", "?search="]) refused(await viewer.call("GET", "users", { path: `users${query}` }), 400, "INVALID_INPUT");
    const { data } = (await viewer.call("GET", "users-summary")).body;
    assert.deepEqual(data, { all: 4, activeRecently: 1, locked: 0, disabled: 0, unverified: 1 });
  });

  await t.test("AC-OPS-032 a user's page and tabs, and nothing for an unknown one", async () => {
    const page = await read(olga);
    assert.deepEqual([page.status, page.memberships, page.businesses, page.lockedAt, page.disabled], ["ACTIVE", 2, 2, null, null]);
    const { body } = await get(rae, "/memberships");
    assert.deepEqual(body.data.map((row) => [row.business.name, row.business.status, row.role, row.status]), [["Northwind", "ACTIVE", "REP", "ACTIVE"], ["Southwind", "ACTIVE", "ADMIN", "DEACTIVATED"]]);
    assert.equal((await read(rae)).memberships, 2);
    assert.equal((await get(rae, "/memberships", viewer, "?limit=1&page=2")).body.data.length, 1);
    for (const part of ["", "/memberships", "/sessions", "/security-events", "/audit"]) {
      refused(await get(randomUUID(), part), 404, "NOT_FOUND");
      assert.equal((await get("me", part)).status, 400);
    }
    refused(await get(rae, "/sessions", viewer, "?limit=0"), 400, "INVALID_INPUT");
    const { body: members } = await viewer.call("GET", "businesses/{businessId}/members", { path: `businesses/${north.id}/members?search=rae` });
    assert.deepEqual([members.data[0].userStatus, members.data[0].lastActiveAt !== null], ["ACTIVE", true]);
  });

  await t.test("AC-OPS-035 ending one session leaves the others, and one already over changes nothing", async () => {
    const desk = await signedIn(rae);
    const phone = await signedIn(rae, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1");
    const [last, first] = (await get(rae, "/sessions")).body.data;
    assert.match(last.device, /iPhone/);
    assert.match(first.device, /Windows/);
    assert.deepEqual([last.ip, first.ip], ["127.0.0.1", "127.0.0.1"]);
    // Renewing keeps the session: the same ID and start, seen later.
    const before = first;
    assert.equal((await desk.refresh()).status, 200);
    const [renewed] = (await get(rae, "/sessions")).body.data;
    assert.deepEqual([renewed.id, renewed.startedAt], [before.id, before.startedAt]);
    assert.ok(renewed.lastSeenAt > before.lastSeenAt);
    assert.equal((await read(rae)).sessions, 2);

    refused(await endOne(olga, renewed.id), 404, "NOT_FOUND");
    refused(await endOne(rae, randomUUID()), 404, "NOT_FOUND");
    assert.equal((await phone.me()).status, 200);
    assert.equal((await endOne(rae, renewed.id)).status, 204);
    assert.equal((await desk.me()).status, 401, "the next request is refused");
    assert.equal((await desk.refresh()).status, 401);
    assert.equal((await phone.me()).status, 200);
    const seen = await count("select count(*) from user_security_events where user_id = $1", [rae.id]);
    assert.equal((await endOne(rae, renewed.id)).status, 204);
    assert.equal(await count("select count(*) from user_security_events where user_id = $1", [rae.id]), seen);
    const logged = await entries("action = 'user.end-session' and result = 'SUCCESS'");
    assert.deepEqual(logged.map((row) => [row.operator_name, row.resource_type, row.resource_id, row.resource_label, row.details]), [["Sam Support", "user", rae.id, "Rae Rep", { sessionId: renewed.id }]]);
    assert.equal((await entries("action = 'user.end-session' and result = 'FAILURE'")).length, 2);
    assert.ok(!(await kinds(rae)).includes("SESSION_REPLAYED"), "a session that was ended is not one that was copied");

    // All of them, and again with none.
    assert.equal((await act(rae, "end-sessions")).body.data.sessions, 0);
    assert.equal((await phone.me()).status, 401);
    assert.equal((await act(rae, "end-sessions")).status, 200);
    assert.deepEqual((await entries("action = 'user.end-sessions'")).map((row) => [row.result, row.reason, row.details]), [["SUCCESS", REASON, { sessionsEnded: 1 }]]);
    assert.equal((await (await device()).login(rae)).status, 200, "the password still works");
  });

  await t.test("BR-OPS-018 an open live stream ends too, within a minute", async () => {
    const hub = app.get(SignalHub);
    assert.ok(hub.timing.checkMs < 60_000);
    hub.timing.checkMs = 150;
    const browser = await signedIn(olga);
    const stream = await fetch(`${base}/api/v1/workspaces/${north.id}/signals`, { headers: { Cookie: [...browser.jar].map((pair) => pair.join("=")).join("; ") } });
    assert.equal(stream.status, 200);
    const ended = (async () => { for await (const _ of stream.body); return "ended"; })();
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms, "open"));
    assert.equal(await Promise.race([ended, wait(600)]), "open");
    assert.equal((await act(olga, "end-sessions")).status, 200);
    assert.equal(await Promise.race([ended, wait(5000)]), "ended");
  });

  await t.test("AC-OPS-034 the eighth failure locks, and only an administrator or a reset by email opens it", async () => {
    // A right password in between starts the count again.
    await fail(lone, 7);
    assert.equal((await read(lone)).status, "ACTIVE");
    const open = await signedIn(lone);
    await fail(lone, 7);
    assert.equal((await read(lone)).status, "ACTIVE", "seven do not lock");
    await fail(lone, 1);
    const locked = await read(lone);
    assert.deepEqual([locked.status, locked.lockedAt !== null], ["LOCKED", true]);
    const browser = await device();
    const answer = await browser.login(lone);
    const unknown = await browser.login({ email: "nobody@nowhere.test" });
    refused(answer, 401, "UNAUTHORIZED");
    assert.equal(answer.body.error.message, unknown.body.error.message, "the answer does not say that the account is locked");
    assert.equal((await open.me()).status, 200, "a stranger's failures sign nobody out");
    assert.equal((await open.refresh()).status, 200);
    assert.deepEqual((await kinds(lone)).slice(0, 3), ["SIGN_IN_REFUSED", "LOCKED", "SIGN_IN_FAILED"]);
    const since = locked.lockedAt;
    await fail(lone, 2);
    assert.equal((await read(lone)).lockedAt, since);

    refused(await act(rae, "unlock"), 409, "INVALID_TRANSITION");
    const unlocked = await act(lone, "unlock");
    assert.deepEqual([unlocked.status, unlocked.body.data.status, unlocked.body.data.lockedAt], [200, "ACTIVE", null]);
    assert.equal(await count("select failed_count as count from users where id = $1", [lone.id]), 0);
    assert.equal((await browser.login(lone)).status, 200);

    // Attempts at the same moment are counted one by one.
    const browsers = await Promise.all(Array.from({ length: 8 }, () => device()));
    await lift();
    const together = await Promise.all(browsers.map((each) => each.call("POST", "auth/login", { email: lone.email, password: "wrong password here" })));
    assert.deepEqual([...new Set(together.map((res) => res.status))], [401]);
    assert.equal((await read(lone)).status, "LOCKED");
    assert.equal((await kinds(lone)).filter((kind) => kind === "LOCKED").length, 2);
    // The mailbox opens it as well.
    assert.equal((await browser.call("POST", "auth/forgot-password", { email: lone.email })).status, 202);
    const link = await token(lone.email, "reset-password");
    assert.equal((await browser.call("POST", "auth/reset-password", { token: link, password: NEW_PASSWORD })).status, 204);
    assert.equal((await read(lone)).status, "ACTIVE");
    assert.equal((await browser.login(lone, NEW_PASSWORD)).status, 200);
    assert.deepEqual((await kinds(lone)).slice(0, 4), ["SIGNED_IN", "UNLOCKED", "PASSWORD_RESET", "PASSWORD_RESET_REQUESTED"]);
  });

  /** The secret of the newest link to `to`; waits for the worker to send it. */
  async function token(to, page, after = 0) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const links = (await mail.messages(to)).flatMap(({ Text }) => new RegExp(`/${page}#token=([A-Za-z0-9_-]{43})`).exec(Text)?.[1] ?? []);
      if (links.length > after) return links[0];
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`No ${page} link reached ${to}.`);
  }

  await t.test("AC-OPS-033 a disabled user is out everywhere, keeps the memberships, and comes back with the same password", async () => {
    const browser = await signedIn(rae);
    const recovering = await device();
    await lift();
    assert.equal((await recovering.call("POST", "auth/forgot-password", { email: rae.email })).status, 202);
    const link = await token(rae.email, "reset-password");
    for (const body of [{ reason: "too short" }, { reason: "x".repeat(501) }, { reason: null }, { password: "x" }, { email: "new@evil.test" }]) refused(await act(rae, "disable", body), 400, "INVALID_INPUT");
    refused(await act(rae, "enable"), 409, "INVALID_TRANSITION");
    const both = await Promise.all([act(rae, "disable"), act(rae, "disable", { by: sid })]);
    assert.deepEqual(both.map((res) => res.status).sort(), [200, 409], "one of two at once wins");
    const page = await read(rae);
    assert.deepEqual([page.status, page.disabled.reason, page.sessions, page.memberships], ["DISABLED", REASON, 0, 2]);
    assert.deepEqual([(await browser.me()).status, (await browser.refresh()).status], [401, 401]);
    const answer = await browser.login(rae);
    refused(answer, 401, "UNAUTHORIZED");
    assert.equal(answer.body.error.message, (await browser.login({ email: "nobody@nowhere.test" })).body.error.message);
    // An old link does nothing, and a new one is accepted without a word and never sent.
    refused(await recovering.call("POST", "auth/reset-password", { token: link, password: NEW_PASSWORD }), 400, "INVALID_RESET");
    const sent = (await mail.messages(rae.email)).length;
    assert.equal((await recovering.call("POST", "auth/forgot-password", { email: rae.email })).status, 202);
    assert.equal(await count("select count(*) from user_security_events where user_id = $1 and kind = 'PASSWORD_RESET_REQUESTED'", [rae.id]), 1);
    assert.equal((await mail.messages(rae.email)).length, sent);
    assert.equal(await count("select count(*) from workspace_memberships where user_id = $1 and status = 'ACTIVE'", [rae.id]), 1);
    assert.deepEqual((await list("?status=DISABLED")).data.map((row) => row.id), [rae.id]);

    // Failures on a closed account do not lock it.
    await fail(rae, 8);
    assert.equal((await act(rae, "enable")).body.data.status, "ACTIVE");
    assert.equal((await browser.login(rae)).status, 200);
    const log = (await get(rae, "/audit")).body.data;
    assert.deepEqual([log[0].action, log[0].result, log[0].reason], ["user.enable", "SUCCESS", REASON]);
    assert.deepEqual(log.filter((entry) => entry.action === "user.disable").map((entry) => entry.result).sort(), ["FAILURE", "SUCCESS"], "the refused attempt is there too");
    assert.deepEqual(Object.keys(log[0]).sort(), ["action", "id", "occurredAt", "operatorName", "reason", "result"]);
    const [done] = await entries("action = 'user.disable' and result = 'SUCCESS'");
    assert.deepEqual([done.after, done.details], [{ status: "DISABLED" }, { sessionsEnded: 2 }], "the browser here and the one left from before");
  });

  await t.test("BR-OPS-017 a session that is being renewed or started does not slip past the change", async () => {
    for (let round = 0; round < 4; round += 1) {
      const browser = await signedIn(olga);
      const other = await device();
      await lift();
      const [change] = await Promise.all([act(olga, "disable"), browser.refresh(), other.call("POST", "auth/login", { email: olga.email, password: PASSWORD })]);
      assert.equal(change.status, 200);
      assert.equal(await count("select count(*) from auth_sessions where user_id = $1 and revoked_at is null", [olga.id]), 0);
      assert.equal((await act(olga, "enable")).status, 200);
    }
    // Many requests of one user at once wait for each other and do not block each other.
    const browsers = await Promise.all(Array.from({ length: 6 }, () => signedIn(olga)));
    assert.deepEqual(new Set((await Promise.all(browsers.map((each) => each.refresh()))).map((res) => res.status)), new Set([200]));
  });

  await t.test("BR-OPS-017 the verification link is sent again only while it is needed", async () => {
    refused(await resend(rae), 409, "INVALID_TRANSITION");
    await lift();
    assert.equal((await resend(pending)).status, 204);
    const link = await token(pending.email, "verify");
    assert.equal((await act(pending, "disable")).body.data.status, "DISABLED");
    refused(await resend(pending), 409, "INVALID_TRANSITION");
    assert.equal((await act(pending, "enable")).body.data.status, "PENDING");
    const browser = await device();
    assert.equal((await browser.login(pending)).status, 401);
    assert.equal((await browser.call("POST", "auth/verify", { token: link })).status, 200);
    assert.deepEqual([(await read(pending)).status, (await kinds(pending))[0]], ["ACTIVE", "EMAIL_VERIFIED"]);
    refused(await resend(pending), 409, "INVALID_TRANSITION");
    await lift();
    for (let n = 0; n < 5; n += 1) refused(await resend(pending), 409, "INVALID_TRANSITION");
    refused(await resend(pending), 429, "RATE_LIMITED");
    await lift();
  });

  await t.test("BR-OPS-005 who may only look changes nothing, and the CRM knows none of this", async () => {
    const [session] = (await get(rae, "/sessions")).body.data;
    for (const by of [viewer, billing]) {
      for (const action of ["disable", "enable", "unlock", "end-sessions"]) refused(await act(rae, action, { by }), 403, "OPERATOR_FORBIDDEN");
      refused(await resend(rae, by), 403, "OPERATOR_FORBIDDEN");
      refused(await endOne(rae, session.id, by), 403, "OPERATOR_FORBIDDEN");
    }
    assert.deepEqual([(await read(rae)).status, (await get(rae, "/sessions")).body.total], ["ACTIVE", 1]);
    refused(await act(randomUUID(), "disable"), 404, "NOT_FOUND");
    assert.equal((await crm("GET", "/api/v1/operator/users", { as: olga, contract: false })).status, 404, "not on the CRM's port");
  });

  await t.test("AC-OPS-032 no answer carries a password, a hash or a token", async () => {
    const { rows } = await admin.query(`select password_hash as secret from users union select access_hash from auth_sessions where access_hash is not null union select refresh_hash from auth_sessions
      union select token_hash from password_reset_tokens union select token_hash from email_verification_tokens`);
    const answers = [JSON.stringify(await list()), ...(await Promise.all(["", "/memberships", "/sessions", "/security-events", "/audit"].map(async (part) => (await get(rae, part)).text)))].join("\n");
    assert.ok(rows.length > 10 && rows.every(({ secret }) => !answers.includes(secret)));
    assert.doesNotMatch(answers, /hash|token|argon2/i);
    const paths = Object.entries(bundle.paths).filter(([path]) => /operator\/users/.test(path));
    assert.equal(paths.length, 14);
    assert.doesNotMatch(JSON.stringify(paths.map(([, item]) => Object.values(item).map((op) => op.requestBody ?? null))), /password|email/i, "no operation takes a password or an email");

    const csv = await viewer.call("GET", "users/export", { path: "users/export?sort=name&businesses=several" });
    assert.deepEqual([csv.status, csv.headers.get("x-export-rows"), csv.headers.get("x-export-complete")], [200, "1", "true"]);
    assert.match(csv.text, /^\uFEFF?User,User ID,Email,Status,Email verified,Businesses,/);
    assert.match(csv.text, /Olga Owner,[0-9a-f-]{36},olga@northwind.test,ACTIVE,yes,2,/);
    const [exported] = await entries("action = 'user.export'");
    assert.deepEqual(exported.details, { rows: 1, complete: true, filters: { businesses: ["several"] } });
  });

  await t.test("AC-OPS-032 10,000 users are listed, searched, sorted and counted quickly", async () => {
    await admin.query("insert into users (normalized_email, name, password_hash, verified_at, last_active_at) select 'bulk' || n || '@bulk.test', 'Bulk ' || n, $1, now(), now() - n * interval '1 minute' from generate_series(1, 10000) n", [passwordHash]);
    await admin.query(`insert into auth_sessions (user_id, family_id, access_hash, refresh_hash, expires_at)
      select id, gen_random_uuid(), encode(sha256(convert_to('a' || id, 'UTF8')), 'hex'), encode(sha256(convert_to('r' || id, 'UTF8')), 'hex'), now() + interval '30 days' from users where name like 'Bulk %'`);
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role) select $1, id, 'REP' from users where name like 'Bulk %'", [north.id]);
    await admin.query("analyze users, auth_sessions, workspace_memberships");
    for (const query of ["", "?search=bulk%209999", "?sort=-businesses", "?businesses=one&status=ACTIVE&sort=name", "?page=400", "-summary"]) {
      const start = performance.now();
      const res = await viewer.call("GET", query === "-summary" ? "users-summary" : "users", { path: `users${query}` });
      const took = performance.now() - start;
      assert.equal(res.status, 200);
      t.diagnostic(`users${query}: ${Math.round(took)} ms`);
      assert.ok(took < 1500, `users${query} took ${Math.round(took)} ms`);
    }
    const all = await list();
    assert.deepEqual([all.total, all.more], [10000, true]);
  });
});
