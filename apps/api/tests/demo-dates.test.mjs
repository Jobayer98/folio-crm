import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startStack } from "./stack.mjs";

const command = fileURLToPath(new URL("../../../packages/database/dist/demo-dates.js", import.meta.url));
const DAY = 86_400_000;

test("the demo's dates are spread over the past weeks, and nobody else's", async (t) => {
  const { admin, user, workspace, exec } = await startStack(t, "folio_demo_dates_test");
  const sam = await user("Sam Lee");
  const riya = await user("Riya Patel");
  const demo = await workspace("Fernhill & Wren", [{ user: sam, role: "OWNER" }]);
  const other = await workspace("Harbor Supply", [{ user: riya, role: "OWNER" }]);
  const one = async (text, params) => (await admin.query(`${text} returning id`, params)).rows[0].id;
  const run = (email = sam.email) =>
    exec(process.execPath, [command], { env: { ...process.env, DEMO_EMAIL: email } }).then(({ stdout }) => ({ code: 0, text: stdout }), (error) => ({ code: error.code, text: error.stderr }));

  /** A workspace as the loader leaves it: everything made now, activities dated in the past. */
  async function fill({ id, memberships: [member] }) {
    const pipeline = await one("insert into pipelines (workspace_id, name) values ($1, 'New business')", [id]);
    const stage = {};
    for (const [i, [name, category, probability]] of [["New", "OPEN", 10], ["Won", "WON", 100], ["Lost", "LOST", 0]].entries()) {
      stage[name] = await one("insert into pipeline_stages (workspace_id, pipeline_id, name, category, probability, position) values ($1, $2, $3, $4, $5, $6)", [id, pipeline, name, category, probability, i + 1]);
    }
    for (const [i, name] of ["Won", "New", "Lost", "Won", "New"].entries()) {
      const closed = name !== "New";
      const company = await one("insert into companies (workspace_id, name) values ($1, $2)", [id, `Company ${i}`]);
      const contact = await one("insert into contacts (workspace_id, first_name, company_id) values ($1, $2, $3)", [id, `Person ${i}`, company]);
      const deal = await one(
        `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, company_id, sort_order, closed_at, closing_amount, lost_reason)
         values ($1, $2, $3, $4, 100, $5, $6, ${closed ? "now(), 100" : "null, null"}, $7)`,
        [id, pipeline, stage[name], `Deal ${i}`, company, i + 1, name === "Lost" ? "Too slow." : null],
      );
      await admin.query("insert into deal_contacts (workspace_id, deal_id, contact_id) values ($1, $2, $3)", [id, deal, contact]);
      await admin.query("insert into deal_history (workspace_id, deal_id, sequence, kind, pipeline_id, to_stage_id, to_category, to_probability, amount) values ($1, $2, 1, 'CREATED', $3, $4, 'OPEN', 10, 100)", [id, deal, pipeline, stage.New]);
      for (const days of [50 - i * 7, 5]) await admin.query("insert into activities (workspace_id, type, subject, occurred_at, deal_id, author_membership_id) values ($1, 'CALL', 'Call', now() - $2 * interval '1 day', $3, $4)", [id, days, deal, member]);
      if (i === 4) await admin.query("insert into leads (workspace_id, first_name, status, converted_at, converted_contact_id, converted_company_id, converted_deal_id) values ($1, 'Converted', 'CONVERTED', now(), $2, $3, $4)", [id, contact, company, deal]);
    }
    for (let i = 0; i < 4; i += 1) await admin.query("insert into leads (workspace_id, first_name) values ($1, $2)", [id, `Lead ${i}`]);
  }
  await fill(demo);
  await fill(other);
  const read = async (text, id = demo.id) => (await admin.query(text, [id])).rows;
  const dealsOf = (id) => read("select title, created_at, closed_at, updated_at from deals where workspace_id = $1 order by title", id);
  const historyOf = () => read("select id, changed_at from deal_history where workspace_id = $1 order by id");
  const [history, untouched] = [await historyOf(), await dealsOf(other.id)];

  await t.test("it refuses without an account that owns exactly one workspace", async () => {
    assert.match((await run("")).text, /Set DEMO_EMAIL/);
    const none = await run("nobody@example.test");
    assert.equal(none.code, 1);
    assert.match(none.text, /no account/);
    const second = await workspace("Second", [{ user: sam, role: "OWNER" }]);
    const two = await run();
    assert.equal(two.code, 1);
    assert.match(two.text, /owns 2/);
    await admin.query("update workspace_memberships set role = 'ADMIN' where id = $1", [second.memberships[0]]);
  });

  await t.test("deals begin before their first activity and close later, within the past", async () => {
    const { code, text } = await run();
    assert.equal(code, 0, text);
    const deals = await dealsOf(demo.id);
    const age = (at) => (Date.now() - at.getTime()) / DAY;
    assert.deepEqual(deals.map(({ created_at }) => Math.round(age(created_at))), [51, 44, 37, 30, 23]);
    assert.deepEqual(deals.map(({ closed_at }) => closed_at !== null), [true, false, true, true, false]);
    for (const { closed_at, created_at, updated_at } of deals) {
      assert.ok(updated_at > created_at && updated_at < new Date());
      if (closed_at) assert.ok(closed_at > created_at && closed_at < new Date());
    }
    const closings = deals.filter(({ closed_at }) => closed_at).map(({ closed_at }) => Math.round(age(closed_at)));
    assert.equal(new Set(closings).size, 3, `${closings}`);
  });

  await t.test("nothing is younger than a deal it belongs to", async () => {
    const younger = await read(`select d.title from deals d join companies c on c.id = d.company_id join deal_contacts dc on dc.deal_id = d.id join contacts p on p.id = dc.contact_id
      left join leads l on l.converted_deal_id = d.id
      where d.workspace_id = $1 and (c.created_at > d.created_at or p.created_at > d.created_at or l.created_at >= d.created_at or l.converted_at <> d.created_at)`);
    assert.deepEqual(younger, []);
    const leads = await read("select created_at from leads where workspace_id = $1");
    assert.equal(new Set(leads.map(({ created_at }) => created_at.toISOString().slice(0, 10))).size, 5);
  });

  await t.test("history keeps its moments, other workspaces theirs, and a second run changes nothing", async () => {
    assert.deepEqual(await historyOf(), history);
    assert.deepEqual(await dealsOf(other.id), untouched);
    const before = await dealsOf(demo.id);
    assert.match((await run()).text, /up to date/);
    assert.deepEqual(await dealsOf(demo.id), before);
  });

  await t.test("the deal won last is won today, so the current month is never empty", async () => {
    const [{ closed_at, today }] = await read(`select max(d.closed_at) as closed_at, date_trunc('day', now(), w.timezone) as today
      from deals d join workspaces w on w.id = d.workspace_id where d.workspace_id = $1 group by w.timezone`);
    assert.deepEqual(closed_at, today);
  });

  await t.test("days later the demo looks as it did, and a new record stays in the past", async () => {
    const [lead] = await read("select id from leads where workspace_id = $1 and status = 'NEW' limit 1");
    const task = await one("insert into tasks (workspace_id, title, due_at, lead_id, assignee_membership_id) values ($1, 'Call back', now() + interval '2 days', $2, $3)", [demo.id, lead.id, demo.memberships[0]]);
    await admin.query("insert into reminders (workspace_id, task_id, generation, remind_at) values ($1, $2, 1, now() + interval '1 day')", [demo.id, task]);
    await admin.query("update deals set expected_close_date = current_date + 10 where workspace_id = $1 and closed_at is null", [demo.id]);
    const dates = {
      deals: ["created_at", "updated_at", "closed_at", "expected_close_date"],
      leads: ["created_at", "updated_at", "converted_at"],
      companies: ["created_at", "updated_at"],
      contacts: ["created_at", "updated_at"],
      deal_contacts: ["created_at"],
      activities: ["created_at", "updated_at", "occurred_at"],
      tasks: ["created_at", "updated_at", "due_at"],
      reminders: ["remind_at"],
    };
    let late = "00000000-0000-0000-0000-000000000000";
    const everything = async () => {
      const found = {};
      for (const [table, columns] of Object.entries(dates)) {
        const order = table === "deal_contacts" ? "deal_id, contact_id" : "id";
        found[table] = (await read(`select ${order}, ${columns.map((column) => `${column}::text`).join(", ")} from ${table} where workspace_id = $1 order by ${order}`)).filter(({ id }) => id !== late);
        assert.ok(found[table].length > 0, table);
      }
      return found;
    };
    const before = await everything();
    // Three days pass: everything is three days older.
    for (const [table, columns] of Object.entries(dates)) {
      await admin.query(`update ${table} set ${columns.map((column) => `${column} = ${column} - ${column === "expected_close_date" ? "3" : "interval '3 days'"}`).join(", ")} where workspace_id = $1`, [demo.id]);
    }
    const deal = before.deals[0].id;
    late = await one("insert into activities (workspace_id, type, subject, occurred_at, deal_id, author_membership_id) values ($1, 'CALL', 'Today', now(), $2, $3)", [demo.id, deal, demo.memberships[0]]);

    const { code, text } = await run();
    assert.equal(code, 0, text);
    assert.match(text, /moved forward by 3 days/);
    assert.deepEqual(await everything(), before);
    assert.equal((await read("select 1 from activities where workspace_id = $1 and (occurred_at > now() or created_at > now())")).length, 0);
    assert.match((await run()).text, /up to date/);
    assert.deepEqual(await everything(), before);
    assert.deepEqual(await historyOf(), history);
    assert.deepEqual(await dealsOf(other.id), untouched);
  });

  await t.test("meetings come back on the same weekday and hour; tickets move, but never one with a missed target", async () => {
    const [member] = demo.memberships;
    const meeting = (title, days, status = "SCHEDULED") =>
      one(
        `insert into meetings (workspace_id, title, starts_at, ends_at, time_zone, status, organizer_membership_id, remind_at)
         values ($1, $2, date_trunc('hour', now()) + $3 * interval '1 day', date_trunc('hour', now()) + $3 * interval '1 day' + interval '45 minutes', 'UTC', $4, $5, date_trunc('hour', now()) + $3 * interval '1 day')`,
        [demo.id, title, days, status, member],
      );
    for (const args of [["Long past", -17, "COMPLETED"], ["Very long past", -75, "NO_SHOW"], ["Just over", -2], ["Coming", 4], ["Called off", -30, "CANCELED"]]) await meeting(...args);
    const [{ id: person }] = await read("select id from contacts where workspace_id = $1 limit 1");
    const ticket = (number, missed) =>
      one(
        `insert into tickets (workspace_id, number, subject, requester_contact_id, status, created_at, first_response_target_minutes, first_response_running_since, first_response_due_at, first_response_breached_at)
         values ($1, $2, 'Help', $3, 'NEW', now() - interval '5 days', 60, now() - interval '5 days', now() + interval '1 day', $4)`,
        [demo.id, number, person, missed ? new Date(Date.now() - DAY) : null],
      );
    await ticket(1, false);
    await ticket(2, true);
    const meetings = async () => new Map((await read("select title, starts_at, ends_at, status, remind_at, reminder_done_at from meetings where workspace_id = $1")).map((row) => [row.title, row]));
    const tickets = () => read("select created_at, first_response_due_at, first_response_breached_at from tickets where workspace_id = $1 order by number");
    const [before, [moving, missed]] = [await meetings(), await tickets()];
    await admin.query("update activities set created_at = created_at - interval '2 days' where workspace_id = $1", [demo.id]);

    const { code, text } = await run();
    assert.equal(code, 0, text);
    assert.match(text, /moved forward by 2 days/);
    const after = await meetings();
    for (const title of ["Long past", "Very long past"]) {
      const [then, now] = [before.get(title), after.get(title)];
      const moved = (now.starts_at - then.starts_at) / DAY;
      // A clock change in between moves the instant by an hour, not the hour people see.
      assert.equal(Math.round(moved) % 28, 0, title);
      assert.ok(now.ends_at > Date.now() - 14 * DAY && now.ends_at < Date.now() + 15 * DAY, title);
      assert.equal(now.ends_at - now.starts_at, 45 * 60_000);
      assert.equal(now.status, now.ends_at < Date.now() - DAY / 2 ? "COMPLETED" : "SCHEDULED");
      assert.ok(now.reminder_done_at && !now.remind_at, "nobody is reminded of it");
    }
    assert.equal(after.get("Just over").status, "COMPLETED");
    for (const title of ["Coming", "Called off"]) assert.deepEqual(after.get(title), before.get(title));
    const [moved, kept] = await tickets();
    assert.equal(moved.created_at - moving.created_at, 2 * DAY);
    assert.equal(moved.first_response_due_at - moving.first_response_due_at, 2 * DAY);
    assert.deepEqual(kept, missed);
  });
});
