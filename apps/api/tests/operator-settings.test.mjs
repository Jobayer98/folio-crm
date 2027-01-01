import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { hashPassword } from "../dist/auth/password.js";
import { Subscriptions } from "../dist/billing/subscriptions.js";
import { Notices } from "../dist/operator-console/notices.js";
import { Database, OutboxRelay } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { freePort } from "./free-port.mjs";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";
import { client, startStack } from "./stack.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const HOUR = 3_600_000;
const REASON = "Agreed with the security team.";
const LONG = "correct horse battery";
const SHORT = "twelve chars";

// TC-OPS-018: what staff set for the whole platform, through the API and a worker that runs beside it.
test("TC-OPS-018 platform settings", async (t) => {
  const visitor = "visitor@demo.example.test";
  Object.assign(process.env, { WORKER_HEALTH_PORT: "0", BILLING_ENABLED: "true", TRUSTED_PROXIES: "127.0.0.1", DEMO_VISITOR_EMAIL: visitor });
  const stack = await startConsole(t, "folio_operator_settings_test", {
    mail: true,
    beforeApp: async ({ admin }) => {
      await sellPlan(admin, { code: "basic", name: "Basic", price: 1900, isDefault: true, entitlements: { seats: 5 } });
      await sellPlan(admin, { code: "growth", name: "Growth", price: 4900 });
    },
  });
  const { admin, app, mail, operator, user, workspace, cleanup, entries, superAdmin, browser, count } = stack;
  const worker = await startWorker({ relayIntervalMs: HOUR, reconcileIntervalMs: HOUR, retryBaseMs: 30 });
  cleanup.push(() => worker.close());
  const relay = worker.get(OutboxRelay);
  const call = await client(await app.getUrl());
  const mina = await operator("Super Admin", "Mina Hart");
  const sam = await operator("Security Admin", "Sam Safe");

  const get = async (who = mina) => {
    const answer = await who.call("GET", "settings");
    assert.equal(answer.status, 200, answer.text);
    return answer.body.data;
  };
  const put = (who, section, body, headers) => who.call("PUT", "settings/{section}", { path: `settings/${section}`, body, headers });
  /** Saves a change on top of what holds now. */
  const save = async (section, change, { who = mina, reason = ["security", "registration", "email"].includes(section) ? REASON : undefined, headers } = {}) => {
    const { version, values } = (await get(mina))[section];
    return put(who, section, { version, values: { ...values, ...change }, ...(reason && { reason }) }, headers);
  };
  const saved = async (...args) => {
    const answer = await save(...args);
    assert.equal(answer.status, 200, answer.text);
    return answer.body.data;
  };
  const until = async (what, check) => {
    const end = Date.now() + 20_000;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > end) assert.fail(`Never happened: ${what}`);
      await delay(50);
    }
  };
  let visits = 0;
  /** From another address each time, so that the limits of one address do not count here. */
  const from = () => {
    visits += 1;
    return { "X-Forwarded-For": `198.51.100.${visits}` };
  };
  const login = (email, password) => call("POST", "/api/v1/auth/login", { body: { email, password }, headers: from() });
  const register = (email, password = LONG) => call("POST", "/api/v1/auth/register", { body: { name: "New Person", email, password }, headers: from() });
  const createWorkspace = (as, name) => call("POST", "/api/v1/workspaces", { as, body: { name, currency: "EUR", timezone: "UTC" }, headers: { "Idempotency-Key": randomUUID() } });
  const person = async (name) => {
    const made = await user(name);
    await admin.query("update users set password_hash = $1 where id = $2", [await hashPassword(LONG), made.id]);
    return made;
  };
  const daysLeft = async (id) => Number((await admin.query("select round(extract(epoch from expires_at - now()) / 86400) as days from auth_sessions where user_id = $1 order by created_at desc limit 1", [id])).rows[0].days);
  const standard = { name: "Folio CRM", productName: "Folio CRM", accentColor: null, poweredBy: true, statusPageUrl: null, defaultTimezone: "UTC", registration: "OPEN", passwordMinLength: 12, workspacesPerUser: 10 };
  const platform = async () => (await call("GET", "/api/v1/platform")).body.data;

  await t.test("nothing is stored at first, and everything is as it was before there were settings", async () => {
    const settings = await get();
    for (const section of ["general", "branding", "subscriptions", "notifications", "security", "registration", "email"]) assert.deepEqual([settings[section].version, settings[section].updatedBy], [0, null], section);
    assert.deepEqual(settings.subscriptions.values, { defaultPlan: "basic", trialDays: 14, graceDays: 14 });
    assert.deepEqual(await platform(), standard);
    const olga = await person("Olga Before");
    assert.equal((await login(olga.email, LONG)).status, 200);
    assert.equal(await daysLeft(olga.id), 30);
    assert.equal((await createWorkspace(olga, "Before Co")).status, 201);
    const { rows: [first] } = await admin.query("select grace_days, round(extract(epoch from trial_ends_at - now()) / 86400)::int as trial from subscriptions");
    assert.deepEqual(first, { grace_days: null, trial: 14 });
  });

  await t.test("AC-OPS-096, AC-OPS-110 a wrong field is named, and nothing of the section is saved", async () => {
    for (const [section, change, field] of [
      ["general", { platformName: "Acme", supportEmail: "nobody" }, "supportEmail"],
      ["general", { platformName: "Acme", statusPageUrl: "javascript:alert(1)" }, "statusPageUrl"],
      ["branding", { productName: "Acme", accentColor: "#ffff00" }, "accentColor"],
      ["subscriptions", { trialDays: 91 }, "trialDays"],
      ["subscriptions", { graceDays: 3, defaultPlan: "nothing" }, "defaultPlan"],
      ["security", { userSessionDays: 5, userPasswordLength: 11 }, "userPasswordLength"],
      ["security", { userSessionDays: 5, administratorCode: false }, "administratorCode"],
      ["registration", { mode: "CLOSED", workspacesPerUser: 0 }, "workspacesPerUser"],
      ["email", { senderName: "Acme\r\nBcc: x@example.test" }, "senderName"],
    ]) {
      const answer = await save(section, change);
      assert.deepEqual([answer.status, Object.keys(answer.body.error.details)], [400, [field]], `${section} ${field}`);
    }
    assert.equal(await count("select count(*) from platform_settings"), 0);
    assert.equal((await admin.query("select code from billing_plans where is_default")).rows[0].code, "basic");
  });

  await t.test("AC-OPS-097 each section asks for its own right, and a sensitive one for a reason", async () => {
    const { rows: [role] } = await admin.query("insert into operator_roles (name, description, permissions) values ('Settings', 'Ordinary settings', '{settings.view,settings.manage}') returning id");
    const olly = await operator("Read-only Admin", "Olly Ordinary");
    assert.equal((await save("general", { platformName: "Acme" }, { who: olly })).status, 403, "seeing is not changing");
    await admin.query("update operators set role_id = $1 where id = $2", [role.id, olly.id]);
    for (const section of ["security", "registration", "email"]) {
      assert.equal((await save(section, {}, { who: olly })).status, 403, section);
      for (const reason of [undefined, "Too short", "x".repeat(501)]) {
        const { version, values } = (await get())[section];
        const answer = await put(mina, section, { version, values, ...(reason && { reason }) });
        assert.deepEqual([answer.status, Object.keys(answer.body.error.details)], [400, ["reason"]], section);
      }
    }
    assert.equal((await save("general", { platformName: "Acme" }, { who: sam })).status, 403, "the right for security alone");
    assert.equal((await save("general", { platformName: "Acme CRM" }, { who: olly })).status, 200);
    const denied = await entries("result = 'DENIED' and resource_type = 'settings'");
    assert.equal(denied.length, 5);
    const support = await operator("Support Admin");
    assert.equal((await support.call("GET", "settings")).status, 403);
  });

  await t.test("AC-OPS-096 a request that is none of a section changes nothing, and nobody else gets in", async () => {
    const { version, values } = (await get()).general;
    const stored = () => count("select count(*) from platform_settings");
    const before = await stored();
    assert.equal((await mina.call("PUT", "settings/{section}", { path: "settings/retention", body: { version: 0, values: {} } })).status, 404);
    const { platformName: _, ...incomplete } = values;
    for (const [body, field] of [
      [{ values }, "version"],
      [{ version: -1, values }, "version"],
      [{ version: String(version), values }, "version"],
      [{ version, values: { ...values, maintenance: true } }, undefined],
      [{ version, values: incomplete }, "platformName"],
      [{ version, values: [] }, undefined],
      [{ version, values: null }, undefined],
      [{ version, values, mode: "x" }, undefined],
    ]) {
      const answer = await put(mina, "general", body);
      assert.equal(answer.status, 400, JSON.stringify(body));
      if (field) assert.deepEqual(Object.keys(answer.body.error.details), [field]);
    }
    const many = (size) => Array.from({ length: size }, (_, n) => `d${n}.example`);
    assert.deepEqual(Object.keys((await save("registration", { blockedDomains: many(501) })).body.error.details), ["blockedDomains"]);
    const networks = Array.from({ length: 51 }, (_, n) => `10.0.${n}.0/24`);
    assert.deepEqual(Object.keys((await save("security", { allowedNetworks: networks })).body.error.details), ["allowedNetworks"]);
    assert.equal(await stored(), before);

    const nobody = await browser();
    assert.equal((await nobody.call("GET", "settings")).status, 401);
    assert.equal((await put(nobody, "general", { version, values })).status, 401);
    const member = await person("Cora Customer");
    assert.equal((await nobody.call("GET", "settings", { headers: { Cookie: member.cookie } })).status, 401, "an account of the CRM");
    assert.equal((await put(mina, "general", { version, values: { ...values, platformName: "Forged" } }, { "X-CSRF-Token": "forged" })).status, 403);
    assert.equal((await put(mina, "general", { version, values: { ...values, platformName: "Forged" } }, { Origin: "https://elsewhere.example" })).status, 403);
    assert.equal((await get()).general.values.platformName, "Acme CRM");
  });

  await t.test("AC-OPS-108 the same save again changes nothing and adds nothing to the log", async () => {
    const { version, values } = (await get()).general;
    const logged = async () => (await entries("action = 'settings.update' and result = 'SUCCESS'")).length;
    const before = await logged();
    const body = { version, values: { ...values, supportEmail: "Help@Acme.Example" } };
    assert.equal((await put(mina, "general", body)).body.data.general.values.supportEmail, "help@acme.example");
    assert.deepEqual([(await put(mina, "general", body)).code, (await put(mina, "general", { ...body, version: version + 1 })).code], ["VERSION_CONFLICT", "NOTHING_CHANGED"]);
    assert.deepEqual([(await get()).general.version, await logged()], [version + 1, before + 1]);
  });

  await t.test("a name, look and status page count at the next request", async () => {
    await saved("branding", { productName: "Acme", accentColor: "#1A7F37", poweredBy: false, emailFooter: "Acme <b>Ltd</b>" });
    await saved("general", { statusPageUrl: "https://status.example.test", defaultTimezone: "Europe/Paris" });
    assert.deepEqual(await platform(), { ...standard, name: "Acme CRM", productName: "Acme", accentColor: "#1a7f37", poweredBy: false, statusPageUrl: "https://status.example.test", defaultTimezone: "Europe/Paris" });
  });

  await t.test("AC-OPS-108 of two who save on the same version one is told, also at the same moment", async () => {
    const { version, values } = (await get()).general;
    const answers = await Promise.all(["One", "Two", "Three"].map((platformName) => put(mina, "general", { version, values: { ...values, platformName } })));
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409, 409]);
    assert.ok(answers.filter(({ status }) => status === 409).every(({ code }) => code === "VERSION_CONFLICT"));
    assert.equal((await get()).general.version, version + 1);
    const security = (await get()).security;
    const first = await Promise.all([20, 21].map((adminSessionHours) => put(mina, "security", { version: 0, values: { ...security.values, adminSessionHours }, reason: REASON })));
    assert.deepEqual(first.map(({ status }) => status).sort(), [200, 409], "the very first save of a section");
  });

  await t.test("AC-OPS-098 a list without the author is refused, and from outside a list nobody even signs in", async () => {
    const inside = { "X-Forwarded-For": "203.0.113.7" };
    const refused = await save("security", { allowedNetworks: ["198.51.100.0/24"] }, { headers: inside });
    assert.deepEqual([refused.status, Object.keys(refused.body.error.details)], [400, ["allowedNetworks"]]);
    assert.match(refused.body.error.details.allowedNetworks, /203\.0\.113\.7/);
    for (const wide of ["0.0.0.0/0", "::/0", "::ffff:0:0/96"]) assert.equal((await save("security", { allowedNetworks: [wide] }, { headers: inside })).status, 400, wide);
    assert.equal((await save("security", { allowedNetworks: ["203.0.113.0/24"] }, { headers: inside })).status, 200);
    const signIn = (client, headers) => client.call("POST", "login", { body: { email: mina.email, password: "wrong password 1" }, headers });
    for (const outside of ["198.51.100.9", "2001:db8::1"]) {
      const headers = { "X-Forwarded-For": outside };
      const answer = await mina.call("GET", "me", { headers });
      assert.deepEqual([answer.status, answer.code], [403, "NETWORK_NOT_ALLOWED"]);
    }
    const stranger = await browser().catch(() => null);
    assert.equal(stranger, null, "not even the proof for a form is given out");
    assert.deepEqual([(await signIn(sam, { "X-Forwarded-For": "198.51.100.9" })).code, (await signIn(sam, inside)).status], ["NETWORK_NOT_ALLOWED", 401]);
    assert.equal((await mina.call("GET", "me", { headers: inside })).status, 200);
    assert.equal((await call("GET", "/api/v1/platform")).status, 200, "the CRM has no such list");
  });

  await t.test("the command on the server opens the console again and says why in the log", async () => {
    assert.equal((await superAdmin("reset-security", { OPERATOR_REASON: "short" })).code, 1);
    assert.equal((await mina.call("GET", "me")).status, 403);
    assert.equal((await superAdmin("reset-security", { OPERATOR_REASON: "The office has another address." })).code, 0);
    assert.equal((await mina.call("GET", "me")).status, 200, "the session goes on");
    const [entry] = await entries("action = 'settings.reset'");
    assert.deepEqual([entry.reason, entry.before.allowedNetworks, entry.after.allowedNetworks], ["The office has another address.", ["203.0.113.0/24"], []]);
    assert.match((await superAdmin("reset-security", { OPERATOR_REASON: "The office has another address." })).stdout, /already/);
  });

  await t.test("AC-OPS-099 new sessions, passwords and wrong attempts follow the new values, and nobody is locked out by them", async () => {
    const olga = await person("Olga Session");
    const first = await login(olga.email, LONG);
    for (let n = 0; n < 5; n += 1) assert.equal((await login(olga.email, "wrong password 1")).status, 401);
    await saved("security", { userSessionDays: 7, userPasswordLength: 20, userLockAfter: 3, adminSessionHours: 2, adminIdleMinutes: 5 });
    const locked = async () => (await admin.query("select locked_at is not null as locked from users where id = $1", [olga.id])).rows[0].locked;
    assert.equal(await locked(), false);
    assert.equal(await daysLeft(olga.id), 30, "a session from before");
    assert.equal((await call("GET", "/api/v1/auth/me", { as: { cookie: first.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ") } })).status, 200);
    assert.equal((await login(olga.email, LONG)).status, 200, "a password of 21 characters, and five wrong ones before");
    assert.equal(await daysLeft(olga.id), 7);
    for (const expected of [false, false, true]) {
      await login(olga.email, "wrong password 1");
      assert.equal(await locked(), expected);
    }
    const short = await register("short@example.test", SHORT);
    assert.deepEqual([short.status, Object.keys(short.body.error.details)], [400, ["password"]]);
    assert.equal((await register("long@example.test")).status, 201);
    assert.equal((await mina.call("GET", "me")).status, 200);
    const late = await operator("Support Admin", "Lena Late");
    const { rows: [session] } = await admin.query("select idle_minutes, round(extract(epoch from expires_at - now()) / 3600)::int as hours from operator_sessions where operator_id = $1 and confirmed_at is not null", [late.id]);
    assert.deepEqual(session, { idle_minutes: 5, hours: 2 });
    const rest = (who, minutes) => admin.query("update operator_sessions set last_seen_at = now() - make_interval(mins => $2) where operator_id = $1", [who.id, minutes]);
    await rest(late, 6);
    await rest(mina, 29);
    assert.deepEqual([(await late.call("GET", "me")).status, (await mina.call("GET", "me")).status], [401, 200], "the older session rests as long as it could");
  });

  await t.test("AC-OPS-100 without open registration nobody registers or opens a workspace, and invited people and the demo go on", async () => {
    await saved("security", { userPasswordLength: 12 });
    await admin.query("insert into users (normalized_email, name, password_hash, verified_at) values ($1, 'Demo', $2, now())", [visitor, await hashPassword(LONG)]);
    const olga = await person("Olga Closed");
    const own = (await createWorkspace(olga, "Closed Co")).body.data;
    for (const mode of ["INVITATION", "CLOSED"]) {
      await saved("registration", { mode, blockedDomains: ["example.org"] });
      assert.equal((await platform()).registration, mode);
      const answer = await register("else@example.test");
      assert.deepEqual([answer.status, answer.body.error.code], [403, "REGISTRATION_CLOSED"]);
      const more = await createWorkspace(olga, "Second Co");
      assert.deepEqual([more.status, more.body.error.code], [403, "REGISTRATION_CLOSED"]);
      const email = `invited.${mode.toLowerCase()}@example.org`;
      const invited = await call("POST", "/api/v1/workspaces/{workspaceId}/invitations", { path: `/api/v1/workspaces/${own.id}/invitations`, as: olga, body: { email, role: "REP" } });
      assert.equal(invited.status, 201, JSON.stringify(invited.body));
      await relay.relayOnce();
      const token = await mail.latestToken(email);
      assert.equal((await call("POST", "/api/v1/invitations/join", { body: { token, name: "Ivy Invited", password: LONG }, headers: from() })).status, 200);
      assert.equal((await login(email, LONG)).status, 200);
      const demo = await call("POST", "/api/v1/auth/demo", { body: {}, headers: from() });
      assert.deepEqual([demo.status, demo.body.data.demo], [200, true]);
    }
    assert.equal(await count("select count(*) from users where normalized_email = 'else@example.test'"), 0);
  });

  await t.test("AC-OPS-101 a blocked domain is refused in capitals and below it, and a lower number of workspaces takes none away", async () => {
    await saved("registration", { mode: "OPEN", blockedDomains: ["@Blocked.Example", "blocked.example"], workspacesPerUser: 1 });
    assert.deepEqual((await get()).registration.values.blockedDomains, ["blocked.example"]);
    for (const email of ["a@blocked.example", "A@BLOCKED.EXAMPLE", "a@mail.Blocked.example"]) {
      const answer = await register(email);
      assert.deepEqual([answer.status, Object.keys(answer.body.error.details)], [400, ["email"]], email);
    }
    assert.equal((await register("a@notblocked.example")).status, 201);
    const olga = await person("Olga Many");
    await workspace("Many One", [{ user: olga, role: "OWNER" }]);
    const many = await workspace("Many Two", [{ user: olga, role: "OWNER" }]);
    assert.equal((await createWorkspace(olga, "Many Three")).body.error.code, "WORKSPACE_LIMIT");
    assert.equal((await call("GET", "/api/v1/workspaces/{workspaceId}", { path: `/api/v1/workspaces/${many.id}`, as: olga })).status, 200);
    await saved("registration", { workspacesPerUser: 10 });
  });

  await t.test("AC-OPS-107 new subscription defaults count for new subscriptions only", async () => {
    const before = (await admin.query("select workspace_id, plan_code, trial_ends_at, grace_days from subscriptions order by 1")).rows;
    const data = await saved("subscriptions", { defaultPlan: "growth", trialDays: 30, graceDays: 5 });
    assert.equal(data.subscriptions.values.defaultPlan, "growth");
    assert.deepEqual((await admin.query("select code from billing_plans where is_default")).rows, [{ code: "growth" }]);
    assert.deepEqual((await admin.query("select workspace_id, plan_code, trial_ends_at, grace_days from subscriptions order by 1")).rows, before);
    const olga = await person("Olga New");
    const made = await createWorkspace(olga, "New Co");
    assert.equal(made.status, 201);
    const { rows: [fresh] } = await admin.query("select plan_code, grace_days, round(extract(epoch from trial_ends_at - now()) / 86400)::int as trial from subscriptions where workspace_id = $1", [made.body.data.id]);
    assert.deepEqual(fresh, { plan_code: "growth", grace_days: 5, trial: 30 });
  });

  await t.test("AC-OPS-107 a failed payment gives the days of grace the subscription began with", async () => {
    const change = (id, event) => app.get(Database).run({ workspaceId: id }, (tx) => app.get(Subscriptions).change(tx, id, event));
    const graceOf = async (name) => {
      const { rows: [{ id }] } = await admin.query("select id from workspaces where name = $1", [name]);
      await change(id, { type: "PAID", periodEndsAt: new Date(Date.now() + 30 * 24 * HOUR) });
      assert.equal(await change(id, { type: "PAYMENT_FAILED" }), "PAST_DUE");
      return Number((await admin.query("select round(extract(epoch from grace_ends_at - now()) / 86400) as days from subscriptions where workspace_id = $1", [id])).rows[0].days);
    };
    await saved("subscriptions", { graceDays: 9 });
    assert.deepEqual([await graceOf("Before Co"), await graceOf("New Co")], [14, 5], "from before the settings, and from before this change");
  });

  await t.test("AC-OPS-102, AC-OPS-108 new email settings count once the test was accepted, and not when it fails", async () => {
    const sender = async () => (await get()).email;
    const wanted = { senderName: "Acme Mail", senderAddress: "mail@acme.example", replyTo: "help@acme.example" };
    const asked = await saved("email", wanted);
    assert.deepEqual([asked.email.version, asked.email.values.senderName, asked.email.test.state], [0, null, "TESTING"]);
    const second = await save("email", { senderName: "Somebody else" }, { who: sam });
    assert.deepEqual([second.status, second.code], [409, "VERSION_CONFLICT"]);
    const good = process.env.MAILPIT_PORT;
    process.env.MAILPIT_PORT = String(await freePort());
    await relay.relayOnce();
    const failed = await until("the failure", async () => { const now = await sender(); return now.test?.state === "FAILED" && now; });
    process.env.MAILPIT_PORT = good;
    assert.deepEqual([failed.version, failed.values], [0, { senderName: null, senderAddress: null, replyTo: null }]);
    assert.ok(failed.test.message);

    await saved("email", wanted);
    await relay.relayOnce();
    const used = await until("the new sender", async () => { const now = await sender(); return now.version === 1 && now; });
    assert.deepEqual([used.values, used.test, used.updatedBy], [wanted, null, "Mina Hart"]);
    const [letter] = await mail.messages(mina.email);
    assert.deepEqual([letter.From, letter.ReplyTo[0].Address], [{ Name: "Acme Mail", Address: "mail@acme.example" }, "help@acme.example"]);
    assert.match(letter.Text, /Acme <b>Ltd<\/b>$/m);
    assert.match(letter.HTML, /Acme &lt;b&gt;Ltd&lt;\/b&gt;/);
    await until("the reset email from the new sender", async () => {
      if ((await mail.messages("long@example.test")).some(({ From }) => From.Address === "mail@acme.example")) return true;
      await relay.relayOnce();
      await register("long@example.test");
      return false;
    });

    // A test that nobody answers is over after ten minutes, and its late answer changes nothing.
    await saved("email", { senderName: "Too late" });
    await admin.query("update platform_settings set candidate_at = now() - interval '11 minutes' where section = 'email'");
    assert.equal((await sender()).test.state, "FAILED");
    await relay.relayOnce();
    await until("the late test", async () => (await count("select count(*) from platform_settings where candidate_state = 'FAILED'")) === 1);
    assert.equal((await sender()).values.senderName, "Acme Mail");
  });

  await t.test("AC-OPS-109 a kind that is switched off reaches nobody", async () => {
    const notices = worker.get(Notices);
    await saved("notifications", { newBusiness: false });
    const told = () => count("select count(*) from operator_notifications where kind = 'NEW_BUSINESS'");
    const before = await told();
    await notices.round();
    assert.equal(await told(), before);
    assert.ok((await count("select count(*) from operator_notifications where kind = 'WEEKLY_SUMMARY'")) > 0, "the other kinds go on");
  });

  await t.test("AC-OPS-109 of a kind that exists, each operator's own choice decides about the email", async () => {
    const notices = worker.get(Notices);
    const choose = async (who, weeklySummary) => assert.equal((await who.call("PUT", "me/preferences", { body: { incidents: false, disputes: false, accessDecisions: false, weeklySummary } })).status, 200);
    const quiet = await operator("Support Admin", "Quinn Quiet");
    await choose(mina, true);
    await choose(quiet, false);
    const week = async (weeks) => {
      await notices.round(new Date(Date.now() + weeks * 7 * 24 * HOUR));
      await relay.relayOnce();
    };
    const told = async (who) => Number((await admin.query("select count(*) from operator_notifications where kind = 'WEEKLY_SUMMARY' and operator_id = $1", [who.id])).rows[0].count);
    const summaries = async (who) => (await mail.messages(who.email)).filter(({ Subject }) => / in the week from /.test(Subject)).length;
    const before = await told(mina);
    await week(1);
    await until("the summary by email", async () => (await summaries(mina)) === 1);
    assert.deepEqual([await told(mina), await told(quiet), await summaries(quiet)], [before + 1, 1, 0]);
    await saved("notifications", { weeklySummary: false });
    await week(2);
    assert.deepEqual([await told(mina), await told(quiet)], [before + 1, 1]);
    assert.equal(await count("select count(*) from outbox_events o where type = 'operator-console.notice-email-due' and not exists (select 1 from processed_events p where p.event_id = o.id)"), 0, "no email is asked for either");
  });

  await t.test("settings that are broken or cannot be read count as not set, and lock nobody out", async () => {
    await admin.query("update platform_settings set values = values || '{\"userSessionDays\": \"many\", \"allowedNetworks\": [\"nonsense\"]}' where section = 'security'");
    const olga = await person("Olga Broken");
    assert.equal((await login(olga.email, LONG)).status, 200);
    assert.equal(await daysLeft(olga.id), 30);
    assert.equal((await mina.call("GET", "me")).status, 200);
    await admin.query("alter table platform_settings rename to gone_settings");
    try {
      assert.deepEqual(await platform(), standard);
      assert.equal((await login(olga.email, LONG)).status, 200);
      assert.equal((await createWorkspace(olga, "Unread Co")).status, 201);
      assert.equal((await mina.call("GET", "me")).status, 200);
      await operator("Support Admin", "Una Unread");
    } finally {
      await admin.query("alter table gone_settings rename to platform_settings");
    }
  });

  await t.test("the log tells each change with its reason, and the CRM's role can neither write nor see who", async () => {
    const changes = await entries("action in ('settings.update', 'settings.test-email') and result = 'SUCCESS'");
    assert.ok(changes.length >= 10);
    const [network] = changes.filter(({ after }) => after?.allowedNetworks?.length);
    assert.deepEqual([network.reason, network.before, network.after], [REASON, { allowedNetworks: [] }, { allowedNetworks: ["203.0.113.0/24"] }]);
    const { appRole } = stack;
    await appRole.query("select section, values, version from platform_settings");
    for (const query of ["select candidate from platform_settings", "select updated_by from platform_settings", "update platform_settings set version = 9", "delete from platform_settings", "select choose_default_plan('basic')"]) {
      await assert.rejects(appRole.query(query), /permission denied/, query);
    }
  });
});

// The settings arrive on a server that has businesses and administrators already.
test("TC-OPS-018 AC-OPS-107 the migration leaves subscriptions and sessions from before as they were", async (t) => {
  const { admin, user, workspace, exec, cleanup } = await startStack(t, "folio_settings_migration_test", { migrate: false });
  const folder = mkdtempSync(join(tmpdir(), "folio-migrations-"));
  cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(join(root, "packages/database/migrations"), folder, { recursive: true });
  const journalPath = join(folder, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const cut = journal.entries.findIndex(({ tag }) => tag.endsWith("_platform_settings"));
  assert.ok(cut > 0);
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut) }));
  const requireDb = createRequire(join(root, "packages/database/package.json"));
  await requireDb("drizzle-orm/node-postgres/migrator").migrate(requireDb("drizzle-orm/node-postgres").drizzle(admin), { migrationsFolder: folder });
  await sellPlan(admin, { code: "basic", name: "Basic", price: 1900, isDefault: true });
  const old = await workspace("Old Co", [{ user: await user("Olive"), role: "OWNER" }]);
  await subscribeTo(admin, old.id, "basic", "ACTIVE", { period: new Date(Date.now() + 9 * 24 * HOUR) });
  await admin.query("insert into operators (email, name, role_id) select 'old@folio.test', 'Old', id from operator_roles where name = 'Super Admin'");
  await admin.query("insert into operator_sessions (operator_id, token_hash, expires_at, confirmed_at, last_seen_at) select id, repeat('d', 64), now() + interval '1 hour', now(), now() from operators");
  const rows = async () => [(await admin.query("select to_jsonb(s) - 'grace_days' as row from subscriptions s")).rows, (await admin.query("select to_jsonb(s) - 'idle_minutes' as row from operator_sessions s")).rows, (await admin.query("select code, is_default from billing_plans")).rows];
  const before = await rows();
  await exec(process.execPath, ["packages/database/dist/migrate.js"], { cwd: root });
  assert.deepEqual(await rows(), before);
  const { rows: [added] } = await admin.query("select (select grace_days from subscriptions) as grace, (select idle_minutes from operator_sessions) as idle, (select count(*)::int from platform_settings) as stored");
  assert.deepEqual(added, { grace: null, idle: null, stored: 0 });
});
