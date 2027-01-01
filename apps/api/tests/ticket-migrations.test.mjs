import "reflect-metadata";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/app.js";
import { freePort } from "./free-port.mjs";
import { client, startStack } from "./stack.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const requireDb = createRequire(join(root, "packages/database/package.json"));
const W = "/api/v1/workspaces/{workspaceId}";

// The migrations of tickets, targets and the report on a database that has a workspace already, one step at a time.
test("TC-SUP-002 TC-SUP-003 the support migrations on a database in use", async (t) => {
  const { admin, user, workspace, count, exec, cleanup } = await startStack(t, "folio_ticket_migrations_test", { migrate: false });
  const folder = mkdtempSync(join(tmpdir(), "folio-migrations-"));
  cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(join(root, "packages/database/migrations"), folder, { recursive: true });
  const journalPath = join(folder, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const { drizzle } = requireDb("drizzle-orm/node-postgres");
  const { migrate } = requireDb("drizzle-orm/node-postgres/migrator");
  /** Applies what comes before the named migration. */
  const upTo = async (tag) => {
    const cut = journal.entries.findIndex((entry) => entry.tag === tag);
    assert.ok(cut > 0, tag);
    writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut) }));
    await migrate(drizzle(admin), { migrationsFolder: folder });
  };

  await upTo("0109_support_tickets");
  const olive = await user("Olive");
  const { id: workspaceId, memberships } = await workspace("Old Co", [{ user: olive, role: "OWNER" }]);
  const contact = (await admin.query("insert into contacts (workspace_id, last_name, email) values ($1, 'Rita', 'rita@client.test') returning id", [workspaceId])).rows[0].id;
  await admin.query("insert into notifications (workspace_id, recipient_membership_id, event_id, kind, subject_type, subject_id, actor_kind) values ($1, $2, gen_random_uuid(), 'TASK_ASSIGNED', 'task', gen_random_uuid(), 'SYSTEM')", [workspaceId, memberships[0]]);
  const leadSources = async () => count("select count(*) from option_set_options o join option_sets s on s.id = o.option_set_id where s.purpose = 'LEAD_SOURCE' and s.workspace_id = $1", [workspaceId]);
  const sources = await leadSources();

  await upTo("0111_support_sla");
  const ticket = (await admin.query("insert into tickets (workspace_id, number, subject, requester_contact_id) values ($1, 1, 'From before targets', $2) returning id", [workspaceId, contact])).rows[0].id;
  await admin.query("insert into ticket_events (workspace_id, ticket_id, position, type, \"to\", actor_kind) values ($1, $2, 1, 'CREATED', 'NEW', 'SYSTEM')", [workspaceId, ticket]);
  await admin.query("insert into ticket_number_sequences (workspace_id, next_value) values ($1, 2)", [workspaceId]);

  await exec(process.execPath, ["packages/database/dist/migrate.js"], { cwd: root });
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const ask = (method, template, { values = {}, body, query = "" } = {}) =>
    call(method, template, { path: Object.entries({ workspaceId, ...values }).reduce((text, [key, value]) => text.replace(`{${key}}`, value), template) + query, as: olive, ...(body ? { body } : {}) });

  await t.test("TC-SUP-002 every table has row security, and each role only the rights it needs", async () => {
    const wanted = {
      tickets: ["SELECT INSERT UPDATE", "SELECT DELETE"],
      ticket_events: ["SELECT INSERT", "SELECT DELETE"],
      ticket_number_sequences: ["SELECT INSERT UPDATE", "SELECT DELETE"],
      ticket_inboxes: ["SELECT INSERT UPDATE DELETE", "SELECT DELETE"],
      sla_policies: ["SELECT INSERT UPDATE", "SELECT DELETE"],
      business_hours: ["SELECT INSERT UPDATE", "SELECT DELETE"],
    };
    const { rows } = await admin.query(
      `select c.relname as name, c.relrowsecurity as secured, array(
           select (select coalesce(string_agg(p, ' ' order by i), '') from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) with ordinality as x(p, i) where has_table_privilege(r, c.oid, p))
           from unnest(array['folio_app', 'folio_erasure', 'folio_operator', 'folio_relay']) with ordinality as y(r, n) order by n) as rights,
         array(select polname::text from pg_policy where polrelid = c.oid order by polname) as policies
       from pg_class c where c.relname = any($1) and c.relkind = 'r'`,
      [Object.keys(wanted)],
    );
    assert.deepEqual(Object.fromEntries(rows.map(({ name, rights }) => [name, rights])), Object.fromEntries(Object.entries(wanted).map(([name, rights]) => [name, [...rights, "", ""]])));
    assert.ok(rows.every(({ secured }) => secured));
    const policies = Object.fromEntries(rows.map((row) => [row.name, row.policies]));
    assert.deepEqual(policies.tickets, ["tickets_close_job", "tickets_erasure", "tickets_sla_job", "tickets_tenant"]);
    for (const name of Object.keys(wanted).slice(1)) assert.deepEqual(policies[name], [`${name}_erasure`, `${name}_tenant`]);
    assert.equal(await count("select count(*) from pg_indexes where indexname in ('tickets_created', 'tickets_next_alert', 'tickets_open_conversation')"), 3);
  });

  await t.test("TC-SUP-002 a workspace from before has the category General, and its other lists and notifications as they were", async () => {
    const category = () => ask("GET", `${W}/option-sets`, { query: "?purpose=TICKET_CATEGORY" });
    const answers = await Promise.all([category(), category(), category()]);
    for (const { status, body } of answers) {
      assert.equal(status, 200, JSON.stringify(body));
      assert.deepEqual(body.data[0].options.map(({ key, label }) => [key, label]), [["GENERAL", "General"]]);
    }
    assert.equal(await count("select count(*) from option_sets where workspace_id = $1 and purpose = 'TICKET_CATEGORY'", [workspaceId]), 1, "opened at once, made once");
    assert.equal(await leadSources(), sources);
    assert.equal(await count("select count(*) from notifications where workspace_id = $1 and kind = 'TASK_ASSIGNED'", [workspaceId]), 1);
    const made = await ask("POST", `${W}/tickets`, { body: { subject: "With a category", requesterContactId: contact, category: "GENERAL" } });
    assert.deepEqual([made.status, made.body.data.category, made.body.data.number], [201, "GENERAL", "T-2"]);
  });

  await t.test("TC-SUP-003 a ticket from before the targets is read, changed and given targets with its next priority", async () => {
    const values = { ticketId: ticket };
    const before = (await ask("GET", `${W}/tickets/{ticketId}`, { values })).body.data.ticket;
    assert.deepEqual([before.status, before.firstResponse, before.resolution], ["NEW", null, null]);
    const targets = ["LOW", "NORMAL", "HIGH", "URGENT"].map((priority) => ({ priority, firstResponseMinutes: null, resolutionMinutes: 60 }));
    assert.equal((await ask("PUT", `${W}/support/settings/targets`, { body: { expectedVersion: 0, targets } })).status, 200);
    const days = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMinute: 0, endMinute: 1440 }));
    assert.equal((await ask("PUT", `${W}/support/settings/business-hours`, { body: { expectedVersion: 0, days, holidays: [] } })).status, 200);
    const changed = await ask("PATCH", `${W}/tickets/{ticketId}`, { values, body: { expectedVersion: 1, priority: "HIGH", assigneeMembershipId: memberships[0] } });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.deepEqual([changed.body.data.status, changed.body.data.resolution.state, changed.body.data.resolution.targetMinutes], ["OPEN", "RUNNING", 60]);
  });

  await t.test("TC-SUP-003 the database refuses clocks and states that contradict each other", async () => {
    for (const change of [
      "status = 'RESOLVED'",
      "status = 'CLOSED', resolved_at = now()",
      "resolved_at = now()",
      "first_response_target_minutes = 0",
      "first_response_due_at = now(), first_response_target_minutes = null",
      "first_responded_at = now(), first_response_running_since = now()",
      "status = 'PENDING', resolution_running_since = now()",
      "resolution_used_seconds = -1",
      "subject = ''",
      "subject = E'two\\nlines'",
      "priority = 'HUGE'",
      "previous_ticket_id = id",
      "number = 0",
    ]) await assert.rejects(admin.query(`update tickets set ${change} where id = $1`, [ticket]), (error) => error.code === "23514", change);
    for (const values of ["'LOW', 0, null", "'LOW', null, 60001", "'HUGE', null, null"]) await assert.rejects(admin.query(`insert into sla_policies (workspace_id, priority, first_response_minutes, resolution_minutes) values (gen_random_uuid(), ${values})`), (error) => error.code === "23514", values);
  });
});
