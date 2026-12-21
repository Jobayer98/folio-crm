import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { LeadQueries, leadConditionTarget } from "../dist/leads/public.js";
import { ConditionInvalid, Database, conditionMatches, conditionSelect } from "../dist/platform/public.js";
import { memberPrincipal } from "../dist/tenancy/public.js";
import { startStack } from "./stack.mjs";

const leaf = (field, operator, value) => ({ field, operator, value });
const group = (op, ...children) => ({ op, children });

// TC-PLT-020 AC-PLT-051: the condition engine agrees with the list filter for every principal, never shows more than
// the principal's visibility allows, and refuses a stored tree that no longer validates.
test("TC-PLT-020 condition engine over leads", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_conditions_test");
  const app = await createApp();
  await app.init();
  cleanup.push(() => app.close());
  const database = app.get(Database);
  const queries = app.get(LeadQueries);

  const owner = await user("Olga Owner");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const other = await user("Otto Rep");
  const ws = await workspace("Conditions Co", [
    { user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }, { user: other, role: "REP" },
  ]);
  const [ownerId, managerId, repId, otherId] = ws.memberships;
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }
  const foreign = await workspace("Elsewhere Ltd", [{ user: owner, role: "OWNER" }]);

  const seed = async (workspaceId, lastName, status, ownerMembershipId, archived = false) => {
    const { rows: [row] } = await admin.query(
      `insert into leads (workspace_id, last_name, status, source, owner_membership_id, phone, archived_at)
       values ($1, $2, $3, 'WEBSITE', $4, '+4930901820', ${archived ? "now()" : "null"}) returning id`,
      [workspaceId, lastName, status, ownerMembershipId],
    );
    return row.id;
  };
  const leads = [];
  for (let index = 0; index < 12; index += 1) {
    const owners = [ownerId, managerId, repId, otherId, null];
    leads.push(await seed(ws.id, `Clark ${index}`, ["NEW", "CONTACTED", "QUALIFIED"][index % 3], owners[index % owners.length]));
  }
  const archived = await seed(ws.id, "Clark archived", "NEW", ownerId, true);
  const outsider = await seed(foreign.id, "Clark abroad", "NEW", foreign.memberships[0]);

  const actorOf = (membershipId, userId, role) => ({ workspaceId: ws.id, membershipId, userId, role });
  const members = {
    OWNER: actorOf(ownerId, owner.id, "OWNER"),
    MANAGER: actorOf(managerId, manager.id, "MANAGER"),
    REP: actorOf(repId, rep.id, "REP"),
  };
  const run = (principal, work) => database.run({ workspaceId: principal.workspaceId }, async (tx) => work(tx, await leadConditionTarget(tx, principal)));
  const selectAll = (principal, filter, limit = 2) =>
    run(principal, async (tx, target) => {
      const ids = [];
      let cursor;
      do {
        const batch = await conditionSelect(tx, target, filter, cursor, limit);
        assert.ok(batch.ids.length <= limit);
        ids.push(...batch.ids);
        cursor = batch.next;
      } while (cursor);
      return ids;
    });
  const listed = async (actor, filter) => (await queries.query(actor, { filter, limit: 100 })).data.map((lead) => lead.id).sort();

  const filters = [
    group("and", leaf("status", "in", ["NEW", "QUALIFIED"])),
    group("or", leaf("lastName", "contains", "clark 1"), leaf("status", "eq", "CONTACTED")),
    group("and", leaf("owner", "isNull", true)),
    group("and", leaf("createdAt", "gte", "2020-01-01"), group("or", leaf("status", "eq", "NEW"), leaf("lastName", "eq", "Clark 4"))),
  ];

  await t.test("AC-PLT-051 matches and select agree with the list filter for each member", async () => {
    for (const [role, actor] of Object.entries(members)) {
      const principal = memberPrincipal(actor);
      for (const filter of filters) {
        const expected = await listed(actor, filter);
        assert.deepEqual([...(await selectAll(principal, filter))].sort(), expected, `${role} select ${JSON.stringify(filter)}`);
        for (const id of [...leads, archived, outsider]) {
          const matched = await run(principal, (tx, target) => conditionMatches(tx, target, id, filter));
          assert.equal(matched, expected.includes(id), `${role} matches ${id}`);
        }
      }
    }
    // The visibility really narrows: a Rep sees fewer than the Owner for the same condition.
    const everyone = group("and", leaf("lastName", "contains", "clark"));
    assert.equal((await selectAll(memberPrincipal(members.OWNER), everyone)).length, 12);
    // Rae owns leads 2 and 7; Max manages Rae, so also sees his own 1, 6 and 11.
    assert.equal((await selectAll(memberPrincipal(members.REP), everyone)).length, 2);
    assert.equal((await selectAll(memberPrincipal(members.MANAGER), everyone)).length, 5);
  });

  await t.test("delegated principals: NONE sees nothing, WORKSPACE sees every active lead in its workspace only", async () => {
    const delegated = (visibility) => ({
      kind: "AUTOMATION", workspaceId: ws.id, id: randomUUID(), ceiling: new Set(["leads.read"]), visibility, label: "Rule",
    });
    const filter = group("and", leaf("status", "in", ["NEW", "CONTACTED", "QUALIFIED"]));
    assert.deepEqual(await selectAll(delegated("NONE"), filter), []);
    assert.equal(await run(delegated("NONE"), (tx, target) => conditionMatches(tx, target, leads[0], filter)), false);
    const all = await selectAll(delegated("WORKSPACE"), filter, 500);
    assert.deepEqual([...all].sort(), [...leads].sort());
    assert.equal(await run(delegated("WORKSPACE"), (tx, target) => conditionMatches(tx, target, outsider, filter)), false);
    assert.equal(await run(delegated("WORKSPACE"), (tx, target) => conditionMatches(tx, target, archived, filter)), false);
  });

  await t.test("a stored tree that no longer validates is refused with CONDITION_INVALID and its path", async () => {
    const principal = memberPrincipal(members.OWNER);
    const cases = [
      [group("and", leaf("status", "eq", "NEW"), leaf("retiredField", "eq", "x")), "filter.children[1]"],
      [group("and", leaf("status", "in", ["NEW", "WITHDRAWN"])), "filter.children[0]"],
      [group("and", leaf("phone", "contains", "49")), "filter.children[0]"],
      [group("xor", leaf("status", "eq", "NEW")), "filter.op"],
      [{ op: "and", children: [] }, "filter.children"],
      ["not a tree", "filter"],
    ];
    for (const [filter, path] of cases) {
      for (const work of [(tx, target) => conditionMatches(tx, target, leads[0], filter), (tx, target) => conditionSelect(tx, target, filter, undefined, 10)]) {
        await assert.rejects(run(principal, work), (error) => {
          assert.ok(error instanceof ConditionInvalid, String(error));
          assert.equal(error.code, "CONDITION_INVALID");
          assert.ok(error.path.startsWith(path), `${error.path} starts with ${path}`);
          return true;
        });
      }
    }
  });

  await t.test("batch limits and cursors", async () => {
    const principal = memberPrincipal(members.OWNER);
    const filter = filters[0];
    for (const limit of [0, 501, 1.5]) {
      await assert.rejects(run(principal, (tx, target) => conditionSelect(tx, target, filter, undefined, limit)), (error) => error instanceof ConditionInvalid && error.path === "limit");
    }
    const first = await run(principal, (tx, target) => conditionSelect(tx, target, filter, undefined, 1));
    assert.equal(first.ids.length, 1);
    assert.ok(first.next);
    // A cursor belongs to its condition: another condition refuses it rather than skipping records.
    await assert.rejects(
      run(principal, (tx, target) => conditionSelect(tx, target, filters[1], first.next, 1)),
      (error) => error.getResponse?.().error?.code === "INVALID_CURSOR",
    );
    // The last batch has no `next`.
    const whole = await run(principal, (tx, target) => conditionSelect(tx, target, filter, undefined, 500));
    assert.equal(whole.next, undefined);
    // A record ID that does not exist never matches.
    assert.equal(await run(principal, (tx, target) => conditionMatches(tx, target, randomUUID(), filter)), false);
  });
});
