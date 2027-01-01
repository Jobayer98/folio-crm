import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { T, startTickets } from "./ticket-stack.mjs";

const minutes = (from, count) => new Date(Date.parse(from) + count * 60_000).toISOString();
const later = "2999-01-01T00:00:00.000Z";

// The report and the queue's order over stored tickets. What each viewer should read was worked out by hand from the
// rows below; the workspace is in Berlin.
test("TC-SUP-003 TC-SUP-004 the support report's figures and the order by time left", async (t) => {
  const stack = await startTickets(t, "folio_ticket_report_test");
  const { admin, people, members, ws, other, teams, contact, ask, ok, refused, list, redisCommand } = stack;
  t.beforeEach(() => redisCommand("FLUSHALL"));
  await admin.query("update workspaces set timezone = 'Europe/Berlin'");
  const rita = await contact("Rita", members.Rae);
  const oscar = await contact("Oscar", members.Otto);
  const foreign = await contact("Fay", other.memberships[0], { workspaceId: other.id });
  let number = 0;
  /** Stores a ticket as it is described; its times are instants. */
  const store = async (createdAt, fields, workspaceId = ws.id) => {
    number += 1;
    const values = { workspace_id: workspaceId, number, subject: `Ticket ${number}`, requester_contact_id: rita, status: "OPEN", created_at: createdAt, ...fields };
    const names = Object.keys(values);
    return (await admin.query(`insert into tickets (${names.join(", ")}) values (${names.map((_, index) => `$${index + 1}`).join(", ")}) returning id`, Object.values(values))).rows[0].id;
  };
  const solved = (createdAt, after) => ({ status: "RESOLVED", resolved_at: minutes(createdAt, after) });
  const answered = (createdAt, after) => ({ first_responded_at: minutes(createdAt, after) });

  // March 2026 in Berlin: from 2026-02-28T23:00Z up to 2026-03-31T22:00Z.
  const at = { first: "2026-02-28T23:00:00.000Z", second: "2026-03-10T10:00:00.000Z", last: "2026-03-31T21:59:59.999Z", paused: "2026-03-15T12:00:00.000Z", unanswered: "2026-03-20T12:00:00.000Z", moved: "2026-03-22T12:00:00.000Z", running: "2026-03-25T12:00:00.000Z" };
  await store(at.first, { priority: "HIGH", assignee_membership_id: members.Rae, ...answered(at.first, 10), ...solved(at.first, 100), first_response_target_minutes: 60, resolution_target_minutes: 240 });
  // Its resolution target passed and nobody has recorded that yet.
  await store(at.second, { priority: "HIGH", assignee_membership_id: members.Rae, ...answered(at.second, 30), first_response_target_minutes: 20, first_response_breached_at: minutes(at.second, 20), resolution_target_minutes: 240, resolution_running_since: at.second, resolution_due_at: minutes(at.second, 240) });
  await store(at.last, { assignee_membership_id: members.Otto, requester_contact_id: oscar, ...answered(at.last, 50), ...solved(at.last, 300) });
  await store(at.paused, { status: "PENDING", requester_contact_id: oscar, team_id: teams.north, first_response_target_minutes: 60, first_response_breached_at: minutes(at.paused, 60), resolution_target_minutes: 240, resolution_used_seconds: 600 });
  // Solved without an answer: it owes none.
  await store(at.unanswered, { priority: "LOW", assignee_membership_id: members.Otto, requester_contact_id: oscar, ...solved(at.unanswered, 200), first_response_target_minutes: 60, resolution_target_minutes: 120, resolution_breached_at: minutes(at.unanswered, 120) });
  // Moved to a priority without targets after a miss.
  await store(at.moved, { priority: "URGENT", assignee_membership_id: members.Sol, requester_contact_id: oscar, ...answered(at.moved, 40), first_response_breached_at: minutes(at.moved, 30), resolution_running_since: at.moved });
  await store(at.running, { assignee_membership_id: members.Rae, first_response_target_minutes: 60, first_response_running_since: at.running, first_response_due_at: later });
  // One moment outside on either side, and another workspace's.
  for (const moment of ["2026-02-28T22:59:59.999Z", "2026-03-31T22:00:00.000Z"]) await store(moment, { priority: "HIGH", assignee_membership_id: members.Rae, ...answered(moment, 1), ...solved(moment, 2), resolution_target_minutes: 5 });
  await store(at.second, { requester_contact_id: foreign, ...answered(at.second, 1) }, other.id);

  const march = { from: "2026-03-01", to: "2026-03-31" };
  const report = (as, query = march, options) => ask(as, "GET", T.report, { query: `?${new URLSearchParams(query)}`, ...options });
  const target = (count, medianMinutes, met, missed, metRate) => ({ count, medianMinutes, met, missed, metRate });
  const none = target(0, null, 0, 0, null);

  await t.test("AC-SUP-010 an Owner's figures match the rows, in total, by priority and by assignee", async () => {
    const found = ok(await report(people.Olive));
    assert.equal(found.period.timezone, "Europe/Berlin");
    assert.deepEqual(found.totals, { tickets: 7, firstResponse: target(4, 35, 1, 3, 0.25), resolution: target(3, 200, 1, 2, 0.3333), slaMetRate: 0.2857 });
    assert.deepEqual(found.byPriority, [
      { priority: "URGENT", tickets: 1, firstResponse: target(1, 40, 0, 1, 0), resolution: none, slaMetRate: 0 },
      { priority: "HIGH", tickets: 2, firstResponse: target(2, 20, 1, 1, 0.5), resolution: target(1, 100, 1, 1, 0.5), slaMetRate: 0.5 },
      { priority: "NORMAL", tickets: 3, firstResponse: target(1, 50, 0, 1, 0), resolution: target(1, 300, 0, 0, null), slaMetRate: 0 },
      { priority: "LOW", tickets: 1, firstResponse: none, resolution: target(1, 200, 0, 1, 0), slaMetRate: 0 },
    ]);
    assert.deepEqual(
      found.byAssignee.map(({ name, tickets, slaMetRate }) => [name, tickets, slaMetRate]),
      [["Rae", 3, 0.5], ["Otto", 2, 0], ["Sol", 1, 0], [null, 1, 0]],
    );
    assert.deepEqual(ok(await report(people.Ada)), found);
  });

  await t.test("AC-SUP-008 AC-SUP-010 everybody else's report counts only the tickets they see", async () => {
    const figures = { tickets: 4, firstResponse: target(2, 20, 1, 2, 0.3333), resolution: target(1, 100, 1, 1, 0.5), slaMetRate: 0.4 };
    for (const name of ["Rae", "Mina"]) {
      const found = ok(await report(people[name]));
      assert.deepEqual(found.totals, figures, name);
      assert.deepEqual(found.byAssignee.map(({ name: assignee, tickets }) => [assignee, tickets]), [["Rae", 3], [null, 1]], "no name of a hidden ticket's assignee");
    }
    for (const name of ["Otto", "Max"]) assert.deepEqual(ok(await report(people[name])).totals, { tickets: 4, firstResponse: target(2, 45, 0, 2, 0), resolution: target(2, 250, 0, 1, 0), slaMetRate: 0 }, name);
    assert.equal(ok(await report(people.Sol)).totals.tickets, 1);
    const strangers = ok(await report(people.Otis, march, { values: { workspaceId: other.id } }));
    assert.deepEqual([strangers.totals.tickets, strangers.totals.firstResponse.medianMinutes], [1, 1]);
  });

  await t.test("AC-SUP-010 a day ends at midnight in the workspace, also on the 23 hours of the clock change", async () => {
    for (const moment of ["2025-03-29T22:59:59.999Z", "2025-03-29T23:00:00Z", "2025-03-30T21:59:59.999Z", "2025-03-30T22:00:00Z"]) await store(moment, { assignee_membership_id: members.Gus });
    const on = async (day) => ok(await report(people.Olive, { from: day, to: day }));
    assert.deepEqual([(await on("2025-03-29")).totals.tickets, (await on("2025-03-30")).totals.tickets, (await on("2025-03-31")).totals.tickets], [1, 2, 1]);
    assert.deepEqual((await on("2025-03-30")).byAssignee.map(({ name }) => name), ["Gus"], "a member who left keeps the name");
    const empty = await on("2020-01-01");
    assert.deepEqual([empty.totals, empty.byPriority.length, empty.byAssignee], [{ tickets: 0, firstResponse: none, resolution: none, slaMetRate: null }, 4, []]);
  });

  await t.test("AC-SUP-010 wrong periods, strangers and a closed Reports module are refused", async () => {
    for (const query of [{}, { from: "2026-03-01" }, { from: "2026-03-31", to: "2026-03-01" }, { from: "2026-02-30", to: "2026-03-01" }, { ...march, assignee: members.Rae }]) assert.equal((await report(people.Olive, query)).status, 400, JSON.stringify(query));
    assert.equal((await report(undefined)).status, 401);
    refused(await report(people.Otis), 404, "NOT_FOUND");
    for (const module of ["reports", "support"]) {
      await admin.query("insert into platform_modules (key, availability, version) values ($1, 'PLANNED', 1)", [module]);
      try {
        assert.notEqual((await report(people.Olive)).status, 200, module);
      } finally {
        await admin.query("delete from platform_modules where key = $1", [module]);
      }
    }
    assert.equal((await report(people.Olive)).status, 200);
  });

  await t.test("AC-SUP-009 by time left: pages meet without a gap, also at equal times and a millionth of a second", async () => {
    await admin.query("update tickets set status = 'CLOSED', resolved_at = now(), closed_at = now(), first_response_running_since = null, resolution_running_since = null, first_response_due_at = null, resolution_due_at = null");
    const made = "2026-05-01T10:00:00Z";
    const since = { first_response_target_minutes: 60, first_response_running_since: made, resolution_target_minutes: 60, resolution_running_since: made };
    const dueAt = (first, resolution, createdAt = made, fields = {}) => store(createdAt, { ...since, first_response_due_at: first, resolution_due_at: resolution, ...fields });
    const newestFirst = (ids) => [...ids].sort().reverse();
    // The same due time and the same creation: only the ID decides, the higher first.
    const twins = newestFirst([await dueAt(later, later), await dueAt(later, later), await dueAt(later, later)]);
    const passed = await dueAt("2026-05-01T11:00:00.000002Z", later);
    const justBefore = await dueAt(later, "2026-05-01T11:00:00.000001Z");
    const sameDueNewer = await dueAt(later, later, "2026-05-02T10:00:00Z");
    const without = newestFirst([await store(made, {}), await store(made, {})]);
    const resting = await store("2026-05-03T10:00:00Z", { status: "PENDING", resolution_target_minutes: 60, resolution_used_seconds: 60, ...answered(made, 1) });
    const order = [justBefore, passed, sameDueNewer, ...twins, resting, ...without];
    for (const limit of [1, 2, 3, 4, 100]) {
      const seen = [];
      let cursor = null;
      do {
        const page = await list(people.Olive, `?sort=timeLeft&limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`);
        assert.equal(page.total, order.length);
        seen.push(...page.data.map(({ id }) => id));
        cursor = page.nextCursor;
      } while (cursor);
      assert.deepEqual(seen, order, `pages of ${limit}`);
    }
    // The other orders page through the same tickets, each once.
    await admin.query("update tickets set priority = 'URGENT' where id = $1", [without[0]]);
    for (const [sort, first] of [["newest", resting], ["oldest", newestFirst(order.filter((id) => ![resting, sameDueNewer].includes(id))).at(-1)], ["priority", without[0]]]) {
      const seen = [];
      let cursor = null;
      do {
        const page = await list(people.Olive, `?sort=${sort}&limit=2${cursor ? `&cursor=${cursor}` : ""}`);
        seen.push(...page.data.map(({ id }) => id));
        cursor = page.nextCursor;
      } while (cursor);
      assert.deepEqual([seen[0], [...seen].sort()], [first, [...order].sort()], sort);
    }
  });

  await t.test("AC-SUP-009 filters narrow the queue together, and a cursor fits only its own list", async () => {
    const total = async (query, as = people.Olive) => (await list(as, query)).total;
    await store("2026-05-04T10:00:00Z", { priority: "HIGH", assignee_membership_id: members.Rae, team_id: teams.north });
    await store("2026-05-04T10:00:00Z", { priority: "HIGH", assignee_membership_id: members.Otto, team_id: teams.south, requester_contact_id: oscar });
    assert.deepEqual(
      [await total("?priority=HIGH"), await total(`?priority=HIGH&assignee=${members.Rae}`), await total(`?priority=HIGH&teamId=${teams.south}`), await total(`?priority=HIGH&teamId=${teams.south}&assignee=${members.Rae}`), await total("?status=PENDING"), await total("?status=NEW")],
      [2, 1, 1, 0, 1, 0],
    );
    assert.deepEqual([await total("?assignee=me&priority=HIGH", people.Rae), await total("?teamId=mine&priority=HIGH", people.Rae), await total("?teamId=mine", people.Otto)], [1, 1, 1]);
    assert.equal(await total("?assignee=mine-or-unassigned"), 9, "the Owner has none, so the unassigned");
    const { nextCursor } = await list(people.Olive, "?sort=timeLeft&limit=1");
    for (const query of [`?sort=newest&cursor=${nextCursor}`, `?sort=timeLeft&priority=HIGH&cursor=${nextCursor}`, "?cursor=abc", "?sort=due", "?status=DONE", "?limit=0", "?limit=101", "?assignee=nobody"]) refused(await ask(people.Olive, "GET", T.tickets, { query }), 400, "INVALID_INPUT");
    refused(await ask(people.Otis, "GET", T.tickets, { values: { workspaceId: other.id }, query: `?sort=timeLeft&cursor=${nextCursor}` }), 400, "INVALID_INPUT");
  });
});
