import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { operatorPermissions } from "@folio/contracts/operator-console";
import { startConsole } from "./operator-stack.mjs";

const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
const read = (path) => JSON.parse(readFileSync(new URL(`../../../docs/${path}`, import.meta.url), "utf8"));
const contract = read("openapi/generated/openapi.json");
const PREFIX = "/api/v1/operator/";

// The table "Operator permissions and roles" of the specification, written out here once more on purpose.
const views = operatorPermissions.filter((p) => p.endsWith(".view"));
const area = (...names) => operatorPermissions.filter((p) => names.includes(p.split(".")[0]));
const roles = {
  "Super Admin": [...operatorPermissions],
  "Support Admin": ["businesses.view", ...area("users"), "plans.view", "subscriptions.view", "coupons.view", "features.view", "integrations.view", "content.view", "operations.view", ...area("support"), "audit.view"],
  "Billing Admin": ["businesses.view", "users.view", ...area("plans", "subscriptions", "billing", "coupons"), "support.view", "support.manage", "audit.view"],
  "Operations Admin": ["businesses.view", "users.view", ...area("features", "integrations", "content", "operations"), "audit.view"],
  "Security Admin": ["businesses.view", "businesses.suspend", ...area("users"), "operations.view", ...area("admins"), "audit.view", "settings.view", "settings.security"],
  "Read-only Admin": views,
};

/** Every right the console's database role has. A chore that needs another one adds it here. */
const rights = {
  operator_audit_logs: ["INSERT", "SELECT"],
  operator_roles: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  operator_sessions: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  operator_tokens: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  operators: ["INSERT", "SELECT", "UPDATE"],
  outbox_events: ["INSERT"],
  // Of these only the columns that a grant names, and never a customer's record: checked below.
  inbound_deliveries: ["SELECT"],
  workspaces: ["SELECT"],
  workspace_memberships: ["SELECT"],
  users: ["SELECT"],
  subscriptions: ["SELECT"],
  platform_modules: ["INSERT", "SELECT", "UPDATE"],
  platform_providers: ["INSERT", "SELECT", "UPDATE"],
  platform_settings: ["INSERT", "SELECT", "UPDATE"],
  announcements: ["INSERT", "SELECT", "UPDATE"],
  support_requests: ["SELECT", "UPDATE"],
  support_messages: ["INSERT", "SELECT"],
  support_access_requests: ["INSERT", "SELECT", "UPDATE"],
  support_access_views: ["INSERT", "SELECT"],
  system_email_templates: ["INSERT", "SELECT", "UPDATE"],
  system_email_versions: ["INSERT", "SELECT"],
  feature_flags: ["INSERT", "SELECT", "UPDATE"],
  feature_flag_targets: ["DELETE", "INSERT", "SELECT"],
  billing_plans: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  billing_plan_versions: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  billing_addons: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  billing_coupons: ["INSERT", "SELECT", "UPDATE"],
  billing_coupon_plans: ["DELETE", "INSERT", "SELECT"],
  billing_redemptions: ["SELECT"],
  subscription_addons: ["SELECT"],
  subscription_events: ["SELECT"],
  operator_subscription_events: ["SELECT"],
  operator_subscription_list: ["SELECT"],
  billing_invoices: ["SELECT"],
  billing_payments: ["SELECT"],
  billing_refunds: ["SELECT"],
  billing_disputes: ["SELECT"],
  billing_erased_revenue: ["SELECT"],
  usage_meters: ["SELECT"],
  integration_connections: ["SELECT"],
  workspace_statistics: ["DELETE", "SELECT"],
  operator_businesses: ["SELECT"],
  operator_business_members: ["SELECT"],
  operator_business_connections: ["SELECT"],
  operator_business_meters: ["SELECT"],
  auth_sessions: ["SELECT"],
  user_security_events: ["SELECT"],
  operator_users: ["SELECT"],
  operator_user_sessions: ["SELECT"],
  operator_user_security_events: ["SELECT"],
  erasure_ledger: ["SELECT"],
  operator_business_lives: ["SELECT"],
  operator_plans: ["SELECT"],
  operator_subscriptions: ["SELECT"],
  operator_coupons: ["SELECT"],
  operator_coupon_redemptions: ["SELECT"],
  operator_business_addons: ["SELECT"],
  operator_invoices: ["SELECT"],
  operator_payments: ["SELECT"],
  operator_refunds: ["SELECT"],
  operator_disputes: ["SELECT"],
  operator_revenue_days: ["SELECT"],
  operator_notifications: ["DELETE", "INSERT", "SELECT", "UPDATE"],
  subscription_statistics: ["INSERT", "SELECT", "UPDATE"],
  health_samples: ["DELETE", "INSERT", "SELECT"],
  health_traffic: ["DELETE", "INSERT", "SELECT"],
  incidents: ["INSERT", "SELECT", "UPDATE"],
  incident_updates: ["INSERT", "SELECT"],
};

test("operator permissions and the console's database role", async (t) => {
  const { admin, appRole, count, operator, entries, user, workspace, cleanup, liftLimits } = await startConsole(t, "folio_operator_access_test");
  const operations = Object.entries(contract.paths)
    .filter(([path]) => path.startsWith(PREFIX))
    .flatMap(([path, item]) => Object.entries(item).map(([method, op]) => ({ method: method.toUpperCase(), template: path.slice(PREFIX.length), id: op.operationId, needs: op["x-operator-permission"] })));

  await t.test("TC-OPS-002: every operation says what it needs, and the running API says the same", () => {
    const running = read("openapi.json");
    assert.ok(operations.length >= 11);
    for (const { method, template, id, needs } of operations) {
      assert.ok(needs === "none" || needs === "signed-in" || operatorPermissions.includes(needs), `${id} names a known permission`);
      assert.equal(running.paths[PREFIX + template][method.toLowerCase()]["x-operator-permission"], needs, id);
    }
    // What works without a session is a closed list.
    assert.deepEqual(operations.filter((o) => o.needs === "none").map((o) => o.id).sort(), [
      "getOperatorCsrf", "operatorAcceptInvitation", "operatorEnrolCode", "operatorForgotPassword", "operatorLogin", "operatorLogout", "operatorResetPassword", "operatorVerifyCode",
    ]);
  });

  await t.test("AC-OPS-007: the built-in roles hold what the table says, and the server follows it for each operation", async () => {
    const { rows } = await admin.query("select name, permissions from operator_roles where built_in order by name");
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.name, [...r.permissions].sort()])), Object.fromEntries(Object.entries(roles).map(([name, list]) => [name, [...list].sort()])));
    await admin.query("insert into operator_roles (name, description, permissions) values ('Nothing much', 'For this test', '{coupons.view}')");
    for (const [role, held] of Object.entries({ ...roles, "Nothing much": ["coupons.view"] })) {
      const someone = await operator(role);
      assert.deepEqual(someone.me.permissions, operatorPermissions.filter((p) => held.includes(p)), role);
      for (const [index, { method, template, id, needs }] of operations.filter((o) => o.needs !== "none").entries()) {
        // More changes than one operator may make in a minute; the limit has a test of its own.
        if (index % 50 === 49) await liftLimits();
        const path = template.replace(/\{\w+\}/g, randomUUID());
        const { status, code } = await someone.call(method, template, { path, body: method === "GET" ? undefined : {} });
        if (needs === "signed-in" || held.includes(needs)) assert.ok(![401, 403].includes(status), `${role} may ${id}: ${status}`);
        else assert.deepEqual([status, code], [403, "OPERATOR_FORBIDDEN"], `${role} may not ${id}`);
      }
    }
  });

  await t.test("AC-OPS-011: a refusal is logged with who, what and from where", async () => {
    const denied = await entries("result = 'DENIED'");
    // The case before tried every operation once with every role: each role has exactly its own refusals.
    for (const [role, held] of Object.entries({ ...roles, "Nothing much": ["coupons.view"] })) {
      const expected = operations.filter((o) => !["none", "signed-in", ...held].includes(o.needs)).map((o) => o.needs).sort();
      assert.deepEqual(denied.filter((e) => e.operator_role === role).map((e) => e.details.permission).sort(), expected, role);
    }
    assert.ok(denied.length > 0 && denied.every((e) => e.action === "access.deny" && (e.operator_role === "Nothing much" || e.operator_role in roles) && e.ip && e.request_id && e.details.permission && e.details.operation));
  });

  await t.test("the log is listed newest first, in pages, with filters that combine", async () => {
    const sam = await operator("Security Admin");
    const list = async (query) => {
      const res = await sam.call("GET", "audit", { path: `audit?${new URLSearchParams(query)}` });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body;
    };
    const total = await count("select count(*) from operator_audit_logs");
    const all = async (sort) => {
      const seen = [];
      for (let page = 1; seen.length < total; page += 1) {
        const answer = await list({ limit: "50", page: String(page), sort });
        assert.deepEqual([answer.total, answer.more], [total, false]);
        assert.equal(answer.data.length, Math.min(50, total - seen.length));
        seen.push(...answer.data);
      }
      return seen;
    };
    const seen = await all("-time");
    assert.equal(new Set(seen.map((e) => e.id)).size, total);
    assert.deepEqual(seen.map((e) => e.occurredAt), seen.map((e) => e.occurredAt).sort().reverse());
    assert.deepEqual((await all("time")).map((e) => e.id), seen.map((e) => e.id).reverse());
    assert.deepEqual((await list({ page: "10000" })).data, [], "past the end is empty, not an error");
    assert.ok((await list({ operatorId: sam.id, action: "session.start" })).data.every((e) => e.operator.id === sam.id && e.action === "session.start"));
    assert.equal((await list({ operatorId: sam.id, result: "DENIED" })).data.length, 0);
    // Several values of one filter widen it; different filters narrow each other.
    const either = await list({ operatorId: sam.id, action: "session.start,operator.enrol" });
    assert.deepEqual([...new Set(either.data.map((e) => e.action))].sort(), ["operator.enrol", "session.start"]);
    assert.ok((await list({ search: "SECURITY admin pers" })).data.every((e) => e.operator.name === sam.name || e.resource?.label === sam.name));
    assert.ok((await list({ search: "SECURITY admin pers" })).total > 0);
    for (const nothing of ["%", "_", "no such name"]) assert.equal((await list({ search: nothing })).total, 0, `"${nothing}" is text, not a pattern`);
    assert.ok((await list({ search: sam.id })).data.every((e) => e.resource.id === sam.id));
    assert.equal((await list({ search: "127.0.0.1" })).total, await count("select count(*) from operator_audit_logs where ip = '127.0.0.1'"));
    const today = new Date().toISOString().slice(0, 10);
    assert.ok((await list({ from: today, to: today, limit: "100" })).data.length > 0);
    assert.equal((await list({ to: "2020-01-01" })).data.length, 0);
    for (const query of ["limit=0", "limit=101", "limit=x", "page=0", "page=10001", "page=1.5", "cursor=nonsense", "search=", `search=${"x".repeat(101)}`, "result=SUCCESS,", "result=MAYBE", "from=2026-02-30", "from=2026-02-02&to=2026-02-01", "operatorId=me", "sort=ip", "action=DROP"]) {
      assert.equal((await sam.call("GET", "audit", { path: `audit?${query}` })).status, 400, query);
    }
    const [enrolled] = (await list({ operatorId: sam.id, action: "operator.enrol" })).data;
    const { body: { data } } = await sam.call("GET", "audit/{entryId}", { path: `audit/${enrolled.id}` });
    assert.deepEqual([data.after, data.resource.id, data.ip], [{ totp: "changed" }, sam.id, "127.0.0.1"]);
    assert.equal((await sam.call("GET", "audit/{entryId}", { path: `audit/${randomUUID()}` })).status, 404);
    assert.equal((await sam.call("GET", "audit/{entryId}", { path: "audit/1" })).status, 400);
    assert.equal((await list({ search: data.requestId })).data.every((e) => e.occurredAt === enrolled.occurredAt || e.operator.id === sam.id), true);
    const { data: offered } = (await sam.call("GET", "audit-filters")).body;
    assert.ok(offered.operators.some((o) => o.id === sam.id) && offered.resourceTypes.includes("session"));
    const used = await admin.query("select distinct action from operator_audit_logs");
    assert.deepEqual(used.rows.map((r) => r.action).filter((a) => !offered.actions.includes(a)), [], "every action in the log can be filtered by");
  });

  const connect = async (role, password) => {
    const client = new pg.Client({ host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE, user: role, password });
    client.on("error", () => {});
    await client.connect();
    cleanup.push(() => client.end());
    return client;
  };
  const refused = (client, statement) => assert.rejects(client.query(statement), (error) => ["42501", "23000"].includes(error.code), statement);

  await t.test("AC-OPS-008 and AC-OPS-009: the console's database role has the listed rights and no other", async () => {
    const granted = async () => {
      // Rights on single columns count as well.
      const { rows } = await admin.query(`select c.relname as name, array_agg(p.kind order by p.kind) as rights
        from pg_class c cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) p(kind)
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
          and case when p.kind in ('DELETE', 'TRUNCATE', 'TRIGGER') then has_table_privilege('folio_operator', c.oid, p.kind) else has_any_column_privilege('folio_operator', c.oid, p.kind) end
        group by c.relname`);
      return Object.fromEntries(rows.map((r) => [r.name, r.rights]));
    };
    assert.deepEqual(await granted(), rights);
    await admin.query("create table public.new_table (id integer, secret text)");
    assert.deepEqual(await granted(), rights, "a new table is closed until a migration opens it");
    await admin.query("drop table public.new_table");
    const flags = await admin.query("select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = 'folio_operator'");
    assert.deepEqual(flags.rows, [{ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false }]);
    assert.equal(await count("select count(*) from pg_auth_members where member = 'folio_operator'::regrole or roleid = 'folio_operator'::regrole"), 0);

    const console = await connect("folio_operator", process.env.OPERATOR_DB_PASSWORD);
    const pat = await user("Pat Member");
    await workspace("Pat Co", [{ user: pat, role: "OWNER" }]);
    for (const table of ["contacts", "companies", "leads", "deals", "activities", "tasks", "messages", "conversations", "files", "quotes", "users", "auth_sessions", "api_keys", "integration_credentials", "password_reset_tokens", "audit_logs", "workspaces"]) {
      await refused(console, `select * from ${table}`);
    }
    await refused(console, "update workspaces set name = 'x'");
    for (const column of ["payload", "external_id", "*"]) await refused(console, `select ${column} from inbound_deliveries`);
    for (const column of ["created_by_user_id", "timezone", "currency"]) await refused(console, `select ${column} from workspaces`);
    for (const [table, column] of [
      ["platform_providers", "ciphertext"], ["platform_providers", "wrapped_key"], ["platform_providers", "nonce"], ["platform_providers", "key_version"], ["users", "password_hash"], ["users", "failed_count"], ["auth_sessions", "id"], ["auth_sessions", "access_hash"], ["auth_sessions", "refresh_hash"], ["workspace_memberships", "custom_role_id"], ["subscriptions", "provider_customer_id"], ["subscriptions", "provider_subscription_id"], ["billing_plans", "provider_price_id"], ["billing_plan_versions", "monthly_price_id"], ["billing_plan_versions", "yearly_price_id"], ["billing_addons", "monthly_price_id"], ["billing_addons", "yearly_price_id"],
      ["billing_invoices", "provider_invoice_id"], ["billing_invoices", "retry_id"], ["billing_payments", "provider_charge_id"], ["billing_refunds", "provider_refund_id"], ["billing_disputes", "provider_dispute_id"], ["subscription_events", "provider_ref"], ["subscription_events", "plan_version_id"],
      ["integration_connections", "external_account_name"], ["integration_connections", "external_account_id"], ["integration_connections", "display_name"], ["integration_connections", "intake_public_id"], ["integration_connections", "status_reason"], ["erasure_ledger", "requested_by_user_id"],
    ]) await refused(console, `select ${column} from ${table}`);
    for (const statement of ["update workspaces set suspended_at = null", "update subscriptions set state = 'ACTIVE'", "update subscription_events set state = 'DONE'", "delete from subscription_events", "update feature_flags set key = 'other_key'", "delete from feature_flags", "update feature_flag_targets set included = false", "update platform_modules set key = 'leads'", "update billing_plans set is_default = true", "update billing_plans set currency = 'USD'", "update billing_plan_versions set number = 2", "update billing_addons set amount = 2", "update billing_coupons set erased_uses = 0", "update billing_coupons set currency = null, id = gen_random_uuid()", "delete from billing_coupons", "delete from billing_redemptions", "update billing_redemptions set state = 'REDEEMED'", "delete from subscription_addons", "update billing_invoices set status = 'PAID'", "delete from billing_payments", "update billing_refunds set state = 'FAILED'", "update billing_disputes set state = 'WON'", "delete from billing_erased_revenue", "delete from workspace_memberships", "update users set disabled_at = null", "update auth_sessions set revoked_at = now()", "delete from user_security_events", "insert into workspace_statistics (workspace_id, day) select id, current_date from workspaces", "delete from erasure_ledger", "update operator_notifications set subject = 'x'", "delete from subscription_statistics"]) await refused(console, statement);
    // The CRM's role reads no view of the console, in or out of a workspace's context.
    for (const view of ["operator_businesses", "operator_business_members", "operator_business_connections", "operator_business_meters", "operator_users", "operator_user_sessions", "operator_user_security_events", "operator_business_lives", "operator_plans", "operator_subscriptions", "operator_subscription_list", "operator_subscription_events", "operator_coupons", "operator_coupon_redemptions", "operator_business_addons", "operator_invoices", "operator_payments", "operator_refunds", "operator_disputes", "operator_revenue_days", "billing_erased_revenue", "operator_notifications", "subscription_statistics"]) await refused(appRole, `select * from ${view}`);
    // Only an erasure takes a copy of an invoice, a payment, a refund or a dispute away.
    for (const table of ["billing_invoices", "billing_payments", "billing_refunds", "billing_disputes"]) await refused(appRole, `delete from ${table}`);
    // The CRM adds security events and can neither change nor remove one.
    for (const statement of ["update user_security_events set kind = 'ENABLED'", "delete from user_security_events", "truncate user_security_events"]) await refused(appRole, statement);
    // The CRM reads the settings in use. What waits for a test and who saved what stay with the console, and only the console changes them.
    await appRole.query("select section, values, version from platform_settings");
    for (const statement of ["select candidate from platform_settings", "select updated_by from platform_settings", "insert into platform_settings (section) values ('general')", "update platform_settings set version = 1", "delete from platform_settings", "select choose_default_plan('starter')"]) await refused(appRole, statement);
    await refused(console, "delete from platform_settings");
    assert.deepEqual((await console.query("select name from workspaces")).rows, [{ name: "Pat Co" }]);
    await refused(console, "update incidents set title = 'x'");
    await refused(console, "delete from incidents");
    await refused(console, "update users set password_hash = null");
    await refused(console, "create table public.mine (id integer)");
    await refused(console, "set role folio_app");
    // It may ask for its own emails and nobody else's.
    const event = (type) => `insert into outbox_events (type, version, actor_kind, payload) values ('${type}', 1, 'SYSTEM', '{}')`;
    await refused(console, event("identity.password-reset-requested"));
    await console.query(event("operator-console.test"));
    // Built-in roles are fixed, also against the console itself.
    await refused(console, "update operator_roles set permissions = '{audit.view}' where name = 'Read-only Admin'");
    await refused(console, "delete from operator_roles where built_in");
    await refused(console, "update operator_roles set built_in = true where name = 'Nothing much'");
  });

  await t.test("AC-OPS-011: no role of the application can change or remove a log entry, and the CRM's role cannot read one", async () => {
    const clients = [
      ["folio_operator", process.env.OPERATOR_DB_PASSWORD], ["folio_relay", process.env.RELAY_DB_PASSWORD], ["folio_erasure", process.env.ERASURE_DB_PASSWORD],
    ];
    const all = [appRole];
    for (const [role, password] of clients) all.push(await connect(role, password));
    for (const client of all) {
      for (const statement of ["update operator_audit_logs set result = 'SUCCESS'", "delete from operator_audit_logs", "truncate operator_audit_logs"]) await refused(client, statement);
    }
    for (const client of all.filter((c) => c !== all[1])) {
      for (const table of ["operator_audit_logs", "operators", "operator_sessions", "operator_tokens", "operator_roles"]) await refused(client, `select * from ${table}`);
      await refused(client, "insert into operators (email, name, role_id) values ('x@y.z', 'X', gen_random_uuid())");
    }
    // The CRM's role adds entries, for changes that other modules make.
    await appRole.query("insert into operator_audit_logs (operator_name, action, result) values ('Test', 'business.suspend', 'SUCCESS')");
  });
});
