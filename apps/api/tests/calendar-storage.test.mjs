import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { WorkspaceErasure } from "../dist/platform/public.js";
import { HOUR, W, at, startCalendar } from "./calendar-stack.mjs";

const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
/** In an order in which they can be deleted. */
const TABLES = ["busy_blocks", "calendar_events", "calendar_links", "booking_links", "meeting_attendees", "meetings", "booking_pages", "booking_addresses", "availability"];
/** What `read` answers for each table, by table. */
async function each(read) {
  const found = {};
  for (const table of TABLES) found[table] = await read(table);
  return found;
}
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// Calendar's tables in a real database: what each role may do, which rows it sees, and that an erasure leaves nothing.
test("TC-CAL-002 TC-CAL-003 TC-CAL-004 the calendar's tables", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "folio-calendar-"));
  Object.assign(process.env, { BLOB_DIR: folder, ERASURE_LEDGER_FILE: join(folder, "erasures.jsonl") });
  t.after(() => {
    delete process.env.BLOB_DIR;
    delete process.env.ERASURE_LEDGER_FILE;
    rmSync(folder, { recursive: true, force: true });
  });
  const calendar = await startCalendar(t, "folio_calendar_storage_test");
  const { app, admin, appRole, user, workspace, cleanup, send, ok, one, setHours, savePage, team, form, book } = calendar;

  /** A workspace with at least one row in every table of Calendar, made through the product where it can be. */
  const fill = async (name) => {
    const [owner, rep] = [await user(`${name} Owner`), await user(`${name} Rep`)];
    const { id, memberships } = await workspace(name, [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
    const [ownerId, repId] = memberships;
    await setHours(id, owner);
    await setHours(id, rep);
    const page = await savePage(id, owner, { slug: "owner" });
    const teamPage = await savePage(id, owner, { slug: "sales", teamId: await team(id, "Sales", [[ownerId, true], [repId]]) });
    ok(await book(page, form(page, at(3, 9))), 201);
    // The worker makes the visitor's link with the email that carries it.
    await admin.query("insert into booking_links (workspace_id, meeting_id, token_hash) select workspace_id, id, sha256(id::text::bytea) from meetings where workspace_id = $1", [id]);
    ok(await book(teamPage, form(teamPage, at(3, 11))), 201);
    const meeting = ok(await send("POST", `${W}/meetings`, { ids: { workspaceId: id }, as: owner, body: { title: "Plan", startsAt: at(4, 9).toISOString(), endsAt: at(4, 10).toISOString(), timeZone: "UTC", attendeeMembershipIds: [ownerId, repId] } }), 201);
    const connection = randomUUID();
    await admin.query(
      `insert into integration_connections (id, workspace_id, provider, display_name, external_account_id, granted_scopes, ceiling, created_by_membership_id, scope, owner_membership_id)
       values ($1, $2, 'google-calendar', 'Calendar', $3, '{}', '{}', $4, 'PERSONAL', $4)`,
      [connection, id, randomUUID(), ownerId],
    );
    const link = (await one("insert into calendar_links (workspace_id, membership_id, connection_id, provider, address) values ($1, $2, $3, 'google-calendar', 'owner@calendar.test') returning id", [id, ownerId, connection])).id;
    await admin.query("insert into calendar_events (workspace_id, link_id, meeting_id, external_id, meeting_version) values ($1, $2, $3, 'event-1', 1)", [id, link, meeting.id]);
    await admin.query("insert into busy_blocks (workspace_id, link_id, membership_id, starts_at, ends_at) values ($1, $2, $3, now() - interval '2 hours', now() - interval '1 hour'), ($1, $2, $3, now() + interval '1 hour', now() + interval '2 hours')", [id, link, ownerId]);
    return { id, owner, ownerId, repId, page, teamPage, meeting, link };
  };
  const ours = await fill("Fernhill");
  const theirs = await fill("Harbour");
  const contents = (id) => each(async (table) => (await admin.query(`select to_jsonb(x) as row from ${table} x where workspace_id = $1 order by to_jsonb(x)::text`, [id])).rows);
  const connect = async (role, password) => {
    const connection = new pg.Client({ host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE, user: role, password });
    await connection.connect();
    cleanup.push(() => connection.end());
    return connection;
  };
  /** One transaction of a role with these settings, rolled back. */
  const as = async (role, settings, work) => {
    await role.query("begin");
    try {
      for (const [key, value] of Object.entries(settings)) await role.query("select set_config($1, $2, true)", [`app.${key}`, value]);
      return await work(role);
    } finally {
      await role.query("rollback");
    }
  };
  const seen = async (role, settings) => as(role, settings, () => each(async (table) => (await role.query(`select workspace_id from ${table}`)).rows.map(({ workspace_id }) => workspace_id)));
  const nothing = Object.fromEntries(TABLES.map((table) => [table, []]));

  await t.test("AC-CAL-002 the app role sees a workspace's rows only under its setting, and nothing without one", async () => {
    for (const { id } of [ours, theirs]) {
      const rows = await seen(appRole, { workspace_id: id });
      for (const table of TABLES) {
        assert.ok(rows[table].length > 0, table);
        assert.ok(rows[table].every((one) => one === id), table);
      }
    }
    for (const settings of [{}, { workspace_id: "" }, { workspace_id: randomUUID() }, { system_job: "something-else" }]) assert.deepEqual(await seen(appRole, settings), nothing, JSON.stringify(settings));
  });

  await t.test("AC-CAL-002 the app role changes no other workspace's rows and can move none there", async () => {
    const before = await contents(theirs.id);
    await as(appRole, { workspace_id: ours.id }, async () => {
      for (const [table, column] of [["meetings", "title"], ["meeting_attendees", "name"], ["availability", "time_zone"], ["calendar_links", "provider"], ["calendar_events", "external_id"], ["booking_pages", "slug"]]) {
        assert.equal((await appRole.query(`update ${table} set ${column} = ${column} where workspace_id = $1`, [theirs.id])).rowCount, 0, table);
      }
      for (const table of ["meeting_attendees", "availability", "calendar_events", "busy_blocks", "calendar_links"]) assert.equal((await appRole.query(`delete from ${table} where workspace_id = $1`, [theirs.id])).rowCount, 0, table);
    });
    const refused = (query, params) => assert.rejects(as(appRole, { workspace_id: ours.id }, () => appRole.query(query, params)), { code: "42501" }, query);
    await refused("update meetings set workspace_id = $1", [theirs.id]);
    await refused("insert into availability (workspace_id, membership_id, weekday, start_minute, end_minute, time_zone) values ($1, $2, 7, 0, 60, 'UTC')", [theirs.id, theirs.repId]);
    await refused("insert into busy_blocks (workspace_id, link_id, membership_id, starts_at, ends_at) values ($1, $2, $3, now(), now() + interval '1 hour')", [theirs.id, theirs.link, theirs.ownerId]);
    await refused("insert into booking_addresses (workspace_id, slug) values ($1, 'mine')", [theirs.id]);
    assert.deepEqual(await contents(theirs.id), before);
  });

  await t.test("AC-CAL-002 a row cannot join two workspaces, whoever writes it", async () => {
    for (const [query, params] of [
      ["insert into meeting_attendees (workspace_id, meeting_id, membership_id) values ($1, $2, $3)", [ours.id, ours.meeting.id, theirs.repId]],
      ["insert into meeting_attendees (workspace_id, meeting_id, membership_id) values ($1, $2, $3)", [ours.id, theirs.meeting.id, ours.repId]],
      ["insert into booking_links (workspace_id, meeting_id, token_hash) values ($1, $2, sha256('x'))", [ours.id, theirs.meeting.id]],
      ["insert into busy_blocks (workspace_id, link_id, membership_id, starts_at, ends_at) values ($1, $2, $3, now(), now() + interval '1 hour')", [ours.id, theirs.link, ours.ownerId]],
      ["update meetings set booking_page_id = $2 where workspace_id = $1", [ours.id, theirs.page.id]],
      ["update meetings set organizer_membership_id = $2 where workspace_id = $1", [ours.id, theirs.ownerId]],
      ["update booking_pages set owner_membership_id = $2 where workspace_id = $1 and owner_membership_id is not null", [ours.id, theirs.ownerId]],
    ]) await assert.rejects(admin.query(query, params), { code: "23503" }, query);
  });

  await t.test("TC-CAL-004 BR-CAL-003 the app role deletes no meeting and no page, and changes no address and no visitor's link", async () => {
    const rights = (role) => each(async (table) => (await admin.query("select r from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) r where has_table_privilege($1, $2, r)", [role, table])).rows.map(({ r }) => r).join(" "));
    const all = "SELECT INSERT UPDATE DELETE";
    assert.deepEqual(await rights("folio_app"), {
      busy_blocks: all, calendar_events: all, calendar_links: all, booking_links: "SELECT INSERT", meeting_attendees: all,
      meetings: "SELECT INSERT UPDATE", booking_pages: "SELECT INSERT UPDATE", booking_addresses: "SELECT INSERT", availability: all,
    });
    assert.deepEqual(await rights("folio_erasure"), Object.fromEntries(TABLES.map((table) => [table, "SELECT DELETE"])));
    for (const role of ["folio_relay", "folio_operator"]) assert.deepEqual(await rights(role), Object.fromEntries(TABLES.map((table) => [table, ""])), role);
    for (const query of ["delete from meetings", "delete from booking_pages", "delete from booking_addresses", "update booking_addresses set slug = 'new'", "delete from booking_links", "update booking_links set token_hash = sha256('x')", "truncate busy_blocks"]) {
      await assert.rejects(as(appRole, { workspace_id: ours.id }, () => appRole.query(query)), { code: "42501" }, query);
    }
  });

  await t.test("AC-CAL-005 AC-CAL-006 the jobs of every workspace see only what they need, and change nothing else", async () => {
    // Due for one workspace, not yet due for the other.
    await admin.query("update meetings set remind_at = now() - interval '1 minute' where id = $1", [ours.meeting.id]);
    const due = await as(appRole, { system_job: "meeting-reminders" }, async () => {
      assert.equal((await appRole.query("update meetings set title = 'x'")).rowCount, 0);
      return (await appRole.query("select id from meetings")).rows.map(({ id }) => id);
    });
    assert.deepEqual(due, [ours.meeting.id]);
    for (const change of ["status = 'CANCELED'", "reminder_done_at = now()"]) {
      await admin.query(`update meetings set ${change} where id = $1`, [ours.meeting.id]);
      assert.deepEqual((await seen(appRole, { system_job: "meeting-reminders" })).meetings, [], change);
      await admin.query("update meetings set status = 'SCHEDULED', reminder_done_at = null where id = $1", [ours.meeting.id]);
    }
    assert.deepEqual({ ...(await seen(appRole, { system_job: "meeting-reminders" })), meetings: [] }, nothing);

    await admin.query("update calendar_links set status = 'DISCONNECTED' where id = $1", [theirs.link]);
    assert.deepEqual(await seen(appRole, { system_job: "calendar-sync" }), { ...nothing, calendar_links: [ours.id] });
    await admin.query("update calendar_links set status = 'ACTIVE' where id = $1", [theirs.link]);

    await as(appRole, { system_job: "purge-expired" }, async () => {
      const blocks = (await appRole.query("select ends_at < now() as over from busy_blocks")).rows;
      assert.deepEqual(blocks, [{ over: true }, { over: true }]);
      assert.equal((await appRole.query("delete from busy_blocks")).rowCount, 2);
    });
  });

  await t.test("TC-CAL-004 BR-CAL-008 the public views give the one row whose hash was asked for, and none of a closed workspace", async () => {
    const page = { page_id: ours.page.id, workspace_id: ours.id, active: true };
    const hash = sha256(`${ours.page.ids.workspaceSlug}/${ours.page.ids.pageSlug}`);
    const ask = (view, settings) => as(appRole, settings, async () => (await appRole.query(`select * from ${view}`)).rows);
    assert.deepEqual(await ask("booking_page_targets", { public_target_hash: hash }), [page]);
    for (const settings of [{}, { public_target_hash: "" }, { public_target_hash: sha256("x") }, { workspace_id: ours.id }]) {
      for (const view of ["booking_page_targets", "booking_link_targets"]) assert.deepEqual(await ask(view, settings), [], view);
    }
    assert.deepEqual((await seen(appRole, { public_target_hash: hash })), nothing, "the hash opens the view and no table");

    const link = await one("select l.meeting_id, encode(l.token_hash, 'hex') as hash from booking_links l where workspace_id = $1 order by created_at limit 1", [ours.id]);
    const target = { meeting_id: link.meeting_id, workspace_id: ours.id };
    assert.deepEqual(await ask("booking_link_targets", { public_target_hash: link.hash }), [target]);
    assert.deepEqual(await ask("booking_page_targets", { public_target_hash: link.hash }), []);
    const { starts_at: startsAt, ends_at: endsAt } = await one("select starts_at, ends_at from meetings where id = $1", [link.meeting_id]);
    await admin.query("update meetings set starts_at = now() - interval '1 second', ends_at = now() + interval '1 hour' where id = $1", [link.meeting_id]);
    assert.deepEqual(await ask("booking_link_targets", { public_target_hash: link.hash }), [], "it began");
    await admin.query("update meetings set starts_at = $2, ends_at = $3, status = 'CANCELED' where id = $1", [link.meeting_id, startsAt, endsAt]);
    assert.deepEqual(await ask("booking_link_targets", { public_target_hash: link.hash }), [], "it was canceled");
    await admin.query("update meetings set status = 'SCHEDULED' where id = $1", [link.meeting_id]);

    for (const role of ["folio_relay", "folio_operator", "folio_erasure"]) {
      for (const view of ["booking_page_targets", "booking_link_targets"]) assert.equal((await one("select has_table_privilege($1, $2, 'SELECT') as may", [role, view])).may, false, `${role} ${view}`);
    }
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days' where id = $1", [ours.id]);
    assert.deepEqual(await ask("booking_page_targets", { public_target_hash: hash }), []);
    assert.deepEqual(await ask("booking_link_targets", { public_target_hash: link.hash }), []);
  });

  await t.test("TC-CAL-004 TC-PLT-012 an erasure takes meetings, visitors, pages and linked calendars, and nothing of a neighbour", async () => {
    const eraser = await connect("folio_erasure", process.env.ERASURE_DB_PASSWORD);
    // Without an entry in the ledger it reaches neither workspace.
    for (const { id } of [ours, theirs]) assert.deepEqual(await seen(eraser, { workspace_id: id }), nothing);
    const neighbour = await contents(theirs.id);
    for (const table of TABLES) assert.ok(neighbour[table].length > 0, table);
    const erasure = app.get(WorkspaceErasure);
    const before = await contents(ours.id);
    await erasure.erase(ours.id);
    assert.deepEqual(await contents(ours.id), before, "its day has not come");

    await admin.query("update workspaces set erasure_due_at = now() - interval '1 second' where id = $1", [ours.id]);
    await erasure.erase(ours.id);
    assert.deepEqual(await contents(ours.id), Object.fromEntries(TABLES.map((table) => [table, []])));
    assert.equal(await one("select id from workspaces where id = $1", [ours.id]), undefined);
    assert.deepEqual(await contents(theirs.id), neighbour);
    // The finished entry opens nothing any more, and the neighbour goes on taking bookings.
    assert.deepEqual(await seen(eraser, { workspace_id: theirs.id }), nothing);
    assert.equal((await book(ours.page, form(ours.page, at(5, 9)))).status, 404);
    ok(await book(theirs.page, form(theirs.page, new Date(at(5, 9).getTime() + HOUR))), 201);
  });
});
