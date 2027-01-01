import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";
import { readApiHost, readDatabaseEnv, readErasureLedgerFile, readOperatorConsole, readOperatorEnv, readRuntimeEnv, readTrustedProxies, readWorkerEnv, readWorkerHealth } from "@folio/config/env";
import { sql } from "drizzle-orm";
import pg from "pg";
import { DockerComposeEnvironment, Wait } from "testcontainers";
import { createDatabase } from "../dist/pool.js";
import { checkAuthSchema } from "./auth-schema.mjs";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const env = {
  PGHOST: "127.0.0.1", PGDATABASE: "folio_test", PGPORT: "5432",
  POSTGRES_PASSWORD: randomUUID(), APP_DB_PASSWORD: randomUUID(), RELAY_DB_PASSWORD: randomUUID(), ERASURE_DB_PASSWORD: randomUUID(), MIGRATION_PASSWORD: randomUUID(),
  REDIS_HOST: "127.0.0.1", REDIS_PORT: "6379", REDIS_PASSWORD: randomUUID(),
};

test("runtime validates required settings, role and pool bounds", () => {
  const { MIGRATION_PASSWORD, POSTGRES_PASSWORD, RELAY_DB_PASSWORD, ERASURE_DB_PASSWORD, ...runtime } = env;
  assert.equal(readRuntimeEnv(runtime).postgres.user, "folio_app");
  assert.equal(readRuntimeEnv(runtime).postgres.max, 5);
  for (const key of Object.keys(runtime)) {
    assert.throws(() => readRuntimeEnv({ ...runtime, [key]: "" }), new RegExp(key));
  }
  for (const [key, value] of [["DB_POOL_MAX", "21"], ["PGPORT", "0"], ["REDIS_PORT", "65536"], ["DB_POOL_MAX", "1.5"]]) {
    assert.throws(() => readRuntimeEnv({ ...runtime, [key]: value }), new RegExp(key));
  }
  assert.throws(() => readDatabaseEnv(runtime, "migration"), /MIGRATION_PASSWORD/);
  // The worker needs the relay's and the erasure runner's credentials as well; the API starts without them.
  assert.throws(() => readWorkerEnv(runtime), /RELAY_DB_PASSWORD/);
  assert.throws(() => readWorkerEnv({ ...runtime, RELAY_DB_PASSWORD }), /ERASURE_DB_PASSWORD/);
  const worker = readWorkerEnv({ ...runtime, RELAY_DB_PASSWORD, ERASURE_DB_PASSWORD });
  assert.deepEqual([worker.erasure.user, worker.erasure.max, worker.erasureLedgerFile], ["folio_erasure", 2, null]);
  assert.throws(() => readErasureLedgerFile({ NODE_ENV: "production" }), /ERASURE_LEDGER_FILE is required/);
  assert.throws(() => readErasureLedgerFile({ ERASURE_LEDGER_FILE: "erasures.jsonl" }), /absolute path/);
  assert.deepEqual([worker.relay.user, worker.relay.max, worker.postgres.user], ["folio_relay", 2, "folio_app"]);
  assert.deepEqual(readWorkerHealth({}), { host: "127.0.0.1", port: 3002 });
  for (const [key, value] of [["WORKER_HEALTH_HOST", "10.0.0.5"], ["WORKER_HEALTH_PORT", "65536"], ["WORKER_HEALTH_PORT", "x"]]) {
    assert.throws(() => readWorkerHealth({ [key]: value }), new RegExp(key));
  }
});

test("the operator console is on only with its database password, at an address of its own", () => {
  const on = { ...env, OPERATOR_DB_PASSWORD: "x" };
  assert.equal(readOperatorConsole(env), null);
  assert.deepEqual(readOperatorConsole(on), { origin: "http://127.0.0.1:3003", port: 3004 });
  assert.deepEqual([readOperatorEnv(on).user, readOperatorEnv(on).max], ["folio_operator", 5]);
  const production = { ...on, NODE_ENV: "production", WEB_ORIGIN: "https://folio.example" };
  assert.throws(() => readOperatorConsole(production), /Missing ADMIN_ORIGIN/);
  assert.equal(readOperatorConsole({ ...production, ADMIN_ORIGIN: "https://admin.folio.example" }).origin, "https://admin.folio.example");
  for (const ADMIN_ORIGIN of ["http://127.0.0.1:3003", "http://admin.folio.example", "https://admin.folio.example/x", "admin.folio.example"]) {
    assert.throws(() => readOperatorConsole({ ...production, ADMIN_ORIGIN }), /ADMIN_ORIGIN must be an https origin/, ADMIN_ORIGIN);
  }
  assert.throws(() => readOperatorConsole({ ...production, ADMIN_ORIGIN: "https://folio.example" }), /must not be the CRM/);
  assert.throws(() => readOperatorConsole({ ...on, ADMIN_ORIGIN: "http://127.0.0.1:3000" }), /must not be the CRM/);
});

// D23 (D48): the API believes forwarding headers only from explicitly listed proxies; production needs the list.
test("trusted proxies accept explicit addresses and ranges only, and are required in production", () => {
  assert.deepEqual(readTrustedProxies({}), []);
  assert.deepEqual(readTrustedProxies({ TRUSTED_PROXIES: " 172.30.0.10 , 10.0.0.0/8,fd00::1, fd00::/64 " }), [
    "172.30.0.10", "10.0.0.0/8", "fd00::1", "fd00::/64",
  ]);
  for (const entry of ["loopback", "0.0.0.0/0", "10.0.0.0/7", "10.0.0.1/33", "1.2.3", "256.1.1.1", "a.b.c.d", "1.2.3.4/8/1", "::/0", "10.0.0.0/x"]) {
    assert.throws(() => readTrustedProxies({ TRUSTED_PROXIES: entry }), /TRUSTED_PROXIES entry/, entry);
  }
  assert.throws(() => readTrustedProxies({ NODE_ENV: "production" }), /TRUSTED_PROXIES must list/);
  assert.throws(() => readTrustedProxies({ NODE_ENV: "production", TRUSTED_PROXIES: " , " }), /TRUSTED_PROXIES must list/);
  assert.deepEqual(readTrustedProxies({ NODE_ENV: "production", TRUSTED_PROXIES: "172.30.0.10" }), ["172.30.0.10"]);
  assert.equal(readApiHost({}), "127.0.0.1");
  assert.equal(readApiHost({ API_HOST: "0.0.0.0" }), "0.0.0.0");
  assert.throws(() => readApiHost({ API_HOST: "10.0.0.5" }), /API_HOST/);
});

test("Compose roles, migration journal, seed and Redis configuration", async (t) => {
  const stack = await new DockerComposeEnvironment(root, ["docker-compose.yml", "docker-compose.test.yml"])
    // Compose also reads a local .env, which may have the console switched on.
    .withEnvironment({ ...env, PGPORT: "0", REDIS_PORT: "0", OPERATOR_DB_PASSWORD: "" })
    .withDefaultWaitStrategy(Wait.forHealthCheck())
    .up();
  t.after(() => stack.down({ removeVolumes: true }));
  const postgres = stack.getContainer("postgres-1");
  const redis = stack.getContainer("redis-1");
  const settings = { ...env, PGPORT: String(postgres.getMappedPort(5432)), DB_POOL_MAX: "1" };
  const tool = (name) => exec(process.execPath, [fileURLToPath(new URL(`../dist/${name}.js`, import.meta.url))], {
    env: { ...process.env, ...settings }, timeout: 30000,
  });
  await Promise.all([tool("migrate"), tool("migrate")]);
  for (let i = 0; i < 2; i++) assert.match((await tool("seed")).stdout, /No seed fixtures/);

  const owner = new pg.Client(readDatabaseEnv(settings, "migration"));
  await owner.connect();
  try {
    assert.equal((await owner.query("SELECT id FROM drizzle.__drizzle_migrations")).rowCount, 116);
    const tables = await owner.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
    assert.deepEqual(tables.rows.map((row) => row.tablename), [
      "activities", "announcement_dismissals", "announcements", "api_keys", "audit_logs", "auth_sessions", "automation_rule_versions", "automation_rules", "automation_run_steps", "automation_runs", "automation_schedule_marks", "availability", "billing_addons", "billing_coupon_plans", "billing_coupons", "billing_disputes", "billing_erased_revenue", "billing_events", "billing_invoices", "billing_payments", "billing_plan_versions", "billing_plans", "billing_redemptions", "billing_refunds", "booking_addresses", "booking_links", "booking_pages", "business_hours",
      "busy_blocks", "calendar_events", "calendar_links", "capture_field_mappings", "capture_form_versions", "capture_forms", "capture_sources", "channel_accounts", "channel_consent_events", "channel_consents", "channel_sync_states", "companies", "contacts", "conversation_assignments", "conversation_links", "conversation_participants", "conversations", "custom_field_definitions", "custom_role_grants", "custom_roles", "deal_contacts", "deal_history", "deals", "departments", "email_verification_tokens", "erasure_ledger",
      "event_handler_failures", "export_jobs", "feature_flag_targets", "feature_flags", "files", "health_samples", "health_traffic", "idempotency_keys", "import_jobs", "import_rows", "inbound_deliveries", "inbox_channels", "inbox_members", "inboxes", "incident_updates", "incidents", "integration_account_routes", "integration_connections", "integration_credentials", "integration_oauth_states", "integration_sync_runs", "invitations", "lead_assignments", "lead_submissions",
      "leads", "meeting_attendees", "meetings", "member_view_defaults", "merge_jobs", "merge_moves", "message_attachments", "message_delivery_events", "message_templates", "messages", "mfa_challenges", "mfa_recovery_codes", "notification_preferences", "notifications", "operator_audit_logs", "operator_notifications", "operator_roles", "operator_sessions", "operator_tokens", "operators", "option_set_options", "option_sets", "outbox_events", "password_reset_tokens",
      "pipeline_stages", "pipelines", "platform_modules", "platform_providers", "platform_settings", "processed_events", "products", "quote_lines", "quote_number_sequences", "quote_share_links", "quotes", "reassignment_jobs", "record_shares", "reminders", "routing_rules", "routing_settings", "routing_states", "sales_targets", "saved_views", "scoring_models", "segments", "sla_policies", "subscription_addons", "subscription_events", "subscription_statistics", "subscriptions", "support_access_requests",
      "support_access_views", "support_messages", "support_requests", "system_email_templates", "system_email_versions", "tags", "tasks", "team_members", "teams", "ticket_events", "ticket_inboxes", "ticket_number_sequences", "tickets", "usage_meters", "user_mfa", "user_security_events", "users", "webhook_deliveries", "webhook_subscriptions", "workspace_memberships", "workspace_statistics", "workspaces",
    ]);
    // A table with a workspace that the erasure role cannot read and delete would stop every erasure.
    const missing = await owner.query(`select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attname = 'workspace_id' and not a.attisdropped
        and c.relname <> 'erasure_ledger' and not (
          has_table_privilege('folio_erasure', c.oid, 'SELECT') and has_table_privilege('folio_erasure', c.oid, 'DELETE')
          and not has_table_privilege('folio_erasure', c.oid, 'UPDATE')
          and exists (select from pg_policy p where p.polrelid = c.oid and p.polcmd = '*' and p.polroles = array['folio_erasure'::regrole::oid]
            and pg_get_expr(p.polqual, p.polrelid) like '%app.workspace_id%erasure_ledger%completed_at IS NULL%'
            and pg_get_expr(p.polwithcheck, p.polrelid) = 'false'))`);
    assert.deepEqual(missing.rows, [], "every table with a workspace has the erasure policy and rights");
    // This stack sets no OPERATOR_DB_PASSWORD: the role exists for the migrations and cannot sign in.
    assert.deepEqual((await owner.query("select rolcanlogin from pg_roles where rolname = 'folio_operator'")).rows, [{ rolcanlogin: false }]);
    await owner.query("CREATE TABLE public.fixture (id integer PRIMARY KEY)");
  } finally {
    await owner.end();
  }
  await t.test("global authentication storage constraints", () => checkAuthSchema(settings));
  const runtime = createDatabase(settings);
  try {
    await runtime.db.execute(sql`INSERT INTO public.fixture VALUES (1)`);
    const flags = await runtime.db.execute(sql`SELECT rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolname = current_user`);
    assert.deepEqual(flags.rows, [{ rolsuper: false, rolbypassrls: false, rolcreaterole: false }]);
    const { rows: [{ jit }] } = await runtime.db.execute(sql`SELECT current_setting('jit') AS jit`);
    assert.equal(jit, "off", "short queries are not compiled first");
    await assert.rejects(runtime.db.execute(sql`CREATE TABLE public.denied (id integer)`), (e) => e.cause?.code === "42501");
    await assert.rejects(runtime.db.execute(sql`SELECT * FROM drizzle.__drizzle_migrations`), (e) => e.cause?.code === "42501");
    const invalid = new pg.Client(readDatabaseEnv({ ...settings, APP_DB_PASSWORD: "incorrect" }, "runtime"));
    await assert.rejects(invalid.connect(), { code: "28P01" });
    await invalid.end();
  } finally {
    await runtime.close();
  }
  for (const [args, expected] of [
    [["redis-cli", "PING"], "PONG"],
    [["redis-cli", "--raw", "CONFIG", "GET", "appendonly"], "appendonly\nyes"],
    [["redis-cli", "--raw", "CONFIG", "GET", "maxmemory-policy"], "maxmemory-policy\nnoeviction"],
    [["env", "-u", "REDISCLI_AUTH", "redis-cli", "PING"], "NOAUTH Authentication required."],
  ]) {
    assert.equal((await redis.exec(args)).output.trim(), expected);
  }
});
