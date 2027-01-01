import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { segmentMembers } from "../dist/marketing/public.js";
import { Database, WorkspaceErasure } from "../dist/platform/public.js";
import { startTickets } from "./ticket-stack.mjs";

const S = "/api/v1/workspaces/{workspaceId}/segments";
const [ONE, COUNT, COUNTS] = [`${S}/{segmentId}`, `${S}/count`, `${S}/counts`];
const leaf = (field, operator, value) => ({ field, operator, value });
const all = (...children) => ({ op: "and", children });
const any = (...children) => ({ op: "or", children });
const clients = all(leaf("email", "contains", "@client.test"));

// Segments on a real database as the app's role. Who is expected in each is worked out by hand from who owns what:
// Mina manages North (with Rae), Max manages South (with Otto), and Sol is in no team.
test("TC-MKT-001 TC-MKT-002 segments and their counts", async (t) => {
  const stack = await startTickets(t, "folio_segments_test");
  const { admin, appRole, app, people, members, ws, other, one, contact, ask, ok, refused, count, waiting, adminSession } = stack;
  const { Olive, Ada, Mina, Max, Rae, Gus, Otis } = people;
  const company = async (name, owner, workspaceId = ws.id) =>
    (await one("insert into companies (workspace_id, name, owner_membership_id) values ($1, $2, $3) returning id", [workspaceId, name, owner])).id;
  const acme = await company("Acme", members.Rae);
  const bolt = await company("Bolt", members.Otto);
  const ids = {
    mina: await contact("Mona Mina", members.Mina),
    rae: await contact("Rita Rae", members.Rae, { companyId: acme }),
    // Rae's contact works at a company only South can see.
    rae2: await contact("Rolf Rae", members.Rae, { companyId: bolt }),
    otto: await contact("Oscar Otto", members.Otto, { companyId: bolt }),
    sol: await contact("Sven Sol", members.Sol),
  };
  const gone = await contact("Archie Archived", members.Rae);
  await admin.query("update contacts set archived_at = now() where id = $1", [gone]);
  await contact("Fay Foreign", other.memberships[0], { workspaceId: other.id });
  for (const owner of [members.Rae, members.Otto]) {
    await admin.query("insert into leads (workspace_id, last_name, email, owner_membership_id) values ($1, 'Lead', $2, $3)", [ws.id, `${owner}@client.test`, owner]);
  }

  const make = (as, body = {}, options = {}) => ask(as, "POST", S, { body: { name: "Clients", entity: "CONTACT", filter: clients, ...body }, ...options });
  const made = async (as, body) => ok(await make(as, body), 201);
  const change = (as, segmentId, body, options = {}) => ask(as, "PATCH", ONE, { values: { segmentId, ...options }, body });
  const remove = (as, segmentId, version, values = {}) => ask(as, "DELETE", ONE, { values: { segmentId, ...values }, query: `?expectedVersion=${version}` });
  const matching = async (as, filter, entity = "CONTACT") => ok(await ask(as, "POST", COUNT, { body: { entity, filter } })).count;
  const sizes = async (as, options) => new Map(ok(await ask(as, "GET", COUNTS, options)).map(({ segmentId, count }) => [segmentId, count]));
  const listed = async (as, options) => ok(await ask(as, "GET", S, options));
  const stored = () => count("select count(*) from segments where workspace_id = $1", [ws.id]);
  t.beforeEach(() => admin.query("delete from segments"));
  const actor = (name, role) => ({ userId: people[name].id, workspaceId: ws.id, membershipId: members[name], role, closed: new Map() });
  const membersOf = async (who, segmentId, limit = 100) => {
    const found = [];
    let cursor;
    do {
      const page = await app.get(Database).run({ workspaceId: ws.id }, (tx) => segmentMembers(tx, who, segmentId, { cursor, limit }));
      assert.ok(page.ids.length <= limit);
      found.push(...page.ids);
      cursor = page.next;
    } while (cursor);
    return found;
  };

  await t.test("AC-MKT-002 a manager's counts and members hold only the people of their team; an owner's hold everyone active", async () => {
    const people = await made(Mina);
    const leads = await made(Mina, { name: "Open leads", entity: "LEAD" });
    const expected = { Olive: [Object.values(ids), 2], Mina: [[ids.mina, ids.rae, ids.rae2], 1], Max: [[ids.otto], 1] };
    for (const [name, [contacts, leadCount]] of Object.entries(expected)) {
      const who = stack.people[name];
      assert.equal(await matching(who, clients), contacts.length, `${name} while building`);
      assert.deepEqual(await sizes(who), new Map([[people.id, contacts.length], [leads.id, leadCount]]), `${name}'s page`);
      // Two at a time, so that the scope holds on every page.
      assert.deepEqual((await membersOf(actor(name, name === "Olive" ? "OWNER" : "MANAGER"), people.id, 2)).sort(), [...contacts].sort(), `${name}'s members`);
    }
  });

  await t.test("AC-MKT-002 a condition cannot reach round the scope, nor confirm a company the asker cannot see", async () => {
    // "or" with something that is true of every contact is still only within the team.
    assert.equal(await matching(Mina, any(leaf("lastName", "eq", "Oscar Otto"), leaf("phone", "isNull", true))), 3);
    assert.equal(await matching(Mina, all(leaf("owner", "eq", members.Otto))), 0);
    assert.equal(await matching(Olive, all(leaf("company", "eq", bolt))), 2);
    assert.equal(await matching(Mina, all(leaf("company", "eq", bolt))), 0, "Rolf works there, but the company is not Mina's to see");
    assert.equal(await matching(Mina, all(leaf("company", "in", [acme, bolt]))), 1);
    const shared = await made(Olive, { name: "At Bolt", filter: any(all(leaf("company", "eq", bolt)), leaf("lastName", "eq", "Nobody")) });
    assert.deepEqual([(await sizes(Olive)).get(shared.id), (await sizes(Mina)).get(shared.id)], [2, 0]);
    assert.deepEqual(await membersOf(actor("Mina", "MANAGER"), shared.id), []);
  });

  await t.test("AC-MKT-001 tags, own fields and groups in groups count; a count follows the records", async () => {
    const { id: vip } = await one("insert into tags (workspace_id, name, color, created_by_membership_id) values ($1, 'VIP', 'GRAY', $2) returning id", [ws.id, members.Olive]);
    const { id: field } = await one(
      "insert into custom_field_definitions (workspace_id, entity, key, label, type, position, created_by_membership_id) values ($1, 'CONTACT', 'region', 'Region', 'TEXT', 0, $2) returning id",
      [ws.id, members.Olive],
    );
    await admin.query("update contacts set tag_ids = $2, custom_values = $3 where id = any($1)", [[ids.rae, ids.otto], [vip], { [field]: "North" }]);
    const nested = all(leaf("tags", "in", [vip]), any(leaf("custom.region", "eq", "south"), all(leaf("custom.region", "contains", "nor"), leaf("owner", "eq", members.Rae))));
    assert.equal(await matching(Olive, nested), 1);
    assert.equal(await matching(Olive, all(leaf("tags", "in", [vip]))), 2);
    const segment = await made(Olive, { name: "North VIPs", filter: nested });
    assert.equal((await sizes(Olive)).get(segment.id), 1);
    await admin.query("update contacts set owner_membership_id = $2 where id = $1", [ids.otto, members.Rae]);
    assert.equal((await sizes(Olive)).get(segment.id), 2, "worked out again each time");
    await admin.query("update contacts set owner_membership_id = $2 where id = $1", [ids.otto, members.Otto]);

    // The field goes: the segment stays, says why, and holds nobody; the others are still counted.
    const healthy = await made(Olive, { name: "Everyone" });
    await admin.query("update custom_field_definitions set archived_at = now() where id = $1", [field]);
    const broken = (await listed(Olive)).find(({ id }) => id === segment.id);
    assert.ok(broken.problem);
    assert.deepEqual(await sizes(Olive), new Map([[healthy.id, 5], [segment.id, null]]));
    await assert.rejects(membersOf(actor("Olive", "OWNER"), segment.id), { code: "CONDITION_INVALID" });
    const renamed = ok(await change(Olive, segment.id, { expectedVersion: 1, name: "Was North" }));
    assert.ok(renamed.problem, "a new name does not hide the problem");
    assert.equal(ok(await change(Olive, segment.id, { expectedVersion: 2, filter: clients })).problem, null);
  });

  await t.test("AC-MKT-001 an invalid condition is 400 naming the part, and nothing is saved", async () => {
    for (const [filter, part] of [
      [{}, "filter.op"],
      [all(), "filter.children"],
      [all(leaf("lastName", "eq", "Clark"), leaf("salary", "eq", "1")), "filter.children[1].field"],
      [all(leaf("lastName", "gte", "a")), "filter.children[0].operator"],
      [all(leaf("owner", "eq", "' or 1=1 --")), "filter.children[0].value"],
      [all(...Array(21).fill(leaf("lastName", "eq", "Clark"))), "filter.children[20]"],
      [all(all(all(all(leaf("lastName", "eq", "Clark"))))), "filter.children[0].children[0].children[0]"],
    ]) {
      for (const answer of [await make(Mina, { filter }), await ask(Mina, "POST", COUNT, { body: { entity: "CONTACT", filter } })]) {
        refused(answer, 400, "INVALID_FILTER");
        assert.deepEqual(Object.keys(answer.body.error.fields ?? answer.body.error.details ?? {}), [part]);
      }
    }
    // Plain text that looks like SQL is only text.
    assert.equal(await matching(Mina, all(leaf("lastName", "contains", "%' or 1=1 --"))), 0);
    for (const body of [{ name: " " }, { name: "x".repeat(81) }, { entity: "DEAL" }, { filter: undefined }, { workspaceId: other.id }]) refused(await make(Mina, body, { contract: false }), 400, "INVALID_INPUT");
    assert.equal(await stored(), 0);
  });

  await t.test("BR-MKT-001 a name of any visible text is saved, and one the database would refuse is a 400", async () => {
    for (const name of ["x".repeat(80), "\u{1F33D}".repeat(80), "Zoë's \"best\" <clients>"]) assert.equal((await made(Mina, { name })).name, name);
    for (const name of ["two\nlines", "line\u2028separator", "paragraph\u2029separator"]) refused(await make(Mina, { name }), 400, "INVALID_INPUT");
  });

  await t.test("AC-MKT-001 the 101st segment is 400 SEGMENT_LIMIT, also when two ask for the last place at once", async () => {
    await admin.query("insert into segments (workspace_id, name, entity, filter, created_by_membership_id) select $1, 'Filler ' || g, 'CONTACT', $2, $3 from generate_series(1, 99) g", [ws.id, clients, members.Olive]);
    const answers = await Promise.all([make(Olive), make(Mina)]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [201, 400]);
    refused(answers.find(({ status }) => status === 400), 400, "SEGMENT_LIMIT");
    refused(await make(Ada, { entity: "LEAD" }), 400, "SEGMENT_LIMIT");
    assert.equal(await stored(), 100);
    assert.deepEqual([...new Set((await sizes(Mina)).values())], [3], "all hundred are counted");
    assert.equal(ok(await make(Otis, {}, { values: { workspaceId: other.id } }), 201).name, "Clients", "another workspace has a limit of its own");
  });

  await t.test("AC-MKT-001 segments that together name more companies than one query can carry are still counted", async () => {
    // 20 conditions of 100 companies is the most one segment may hold; 34 of them name 68,000 companies.
    await admin.query(
      `insert into segments (workspace_id, name, entity, filter, created_by_membership_id)
       select $1, 'Wide ' || g, 'CONTACT', jsonb_build_object('op', 'or', 'children',
         jsonb_build_array(jsonb_build_object('field', 'company', 'operator', 'eq', 'value', $3::text)) ||
         (select jsonb_agg(jsonb_build_object('field', 'company', 'operator', 'in', 'value', (select jsonb_agg(gen_random_uuid()) from generate_series(1, 100) v where l > 0 and g > 0))) from generate_series(1, 19) l)), $2
       from generate_series(1, 36) g`,
      [ws.id, members.Olive, acme],
    );
    assert.deepEqual([...(await sizes(Mina)).values()], Array(36).fill(1));
  });

  await t.test("BR-MKT-001 a stale version is refused, a change of nothing writes nothing, and the audit log keeps no condition", async () => {
    const segment = await made(Mina);
    assert.deepEqual([segment.version, segment.createdBy.membershipId, segment.problem], [1, members.Mina, null]);
    const same = ok(await change(Max, segment.id, { expectedVersion: 1, name: "Clients", filter: clients }));
    assert.equal(same.version, 1, "nothing changed");
    assert.equal(ok(await change(Max, segment.id, { expectedVersion: 1, name: "Shared" })).version, 2, "segments are everybody's who manages them");
    refused(await change(Mina, segment.id, { expectedVersion: 1, name: "Late" }), 409, "VERSION_CONFLICT");
    refused(await remove(Mina, segment.id, 1), 409, "VERSION_CONFLICT");
    // Two changes of the same version at once: the second waits for the first and is told.
    const other = await adminSession();
    await other.query("begin");
    await other.query("select 1 from segments where id = $1 for update", [segment.id]);
    const both = [change(Mina, segment.id, { expectedVersion: 2, name: "Mina's" }), change(Max, segment.id, { expectedVersion: 2, name: "Max's" })];
    await waiting(2);
    await other.query("commit");
    assert.deepEqual((await Promise.all(both)).map(({ status }) => status).sort(), [200, 409]);

    const { rows } = await admin.query("select action, changes from audit_logs where workspace_id = $1 and entity_id = $2 order by occurred_at, id", [ws.id, segment.id]);
    assert.equal(rows.length, 3, "one entry for each change that was one");
    assert.ok(rows.every(({ action }) => action === "segment.saved"));
    ok(await change(Mina, segment.id, { expectedVersion: 3, filter: all(leaf("email", "eq", "secret@client.test")) }));
    assert.equal((await remove(Ada, segment.id, 4)).status, 204);
    refused(await remove(Ada, segment.id, 4), 404, "NOT_FOUND");
    const entries = (await admin.query("select changes from audit_logs where entity_id = $1", [segment.id])).rows;
    assert.equal(entries.length, 5);
    assert.equal(JSON.stringify(entries).includes("secret@"), false, "a condition's values are not in the audit log");
  });

  await t.test("BR-MKT-010 representatives, strangers, members who left and another workspace get nothing", async () => {
    const segment = await made(Olive);
    const routes = (as, values = {}) => [
      ask(as, "GET", S, { values }),
      ask(as, "GET", COUNTS, { values }),
      ask(as, "POST", COUNT, { values, body: { entity: "CONTACT", filter: clients } }),
      make(as, {}, { values }),
      change(as, segment.id, { expectedVersion: 1, name: "Mine" }, values),
      remove(as, segment.id, 1, values),
    ];
    for (const [as, status, code] of [[Rae, 403, "FORBIDDEN"], [Gus, 404, "NOT_FOUND"], [Otis, 404, "NOT_FOUND"], [undefined, 401, "UNAUTHORIZED"]]) {
      for (const answer of await Promise.all(routes(as))) refused(answer, status, code);
    }
    // The segment's ID in a workspace of the caller's own.
    const own = { workspaceId: other.id };
    await admin.query("delete from segments where workspace_id = $1", [other.id]);
    refused(await change(Otis, segment.id, { expectedVersion: 1, name: "Mine" }, own), 404, "NOT_FOUND");
    refused(await remove(Otis, segment.id, 1, own), 404, "NOT_FOUND");
    assert.deepEqual(await listed(Otis, { values: own }), []);
    assert.deepEqual(await listed(Olive), [segment]);
    // The database itself keeps the workspaces apart.
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [other.id]);
    assert.equal((await appRole.query("select 1 from segments")).rowCount, 0);
    await assert.rejects(
      appRole.query("insert into segments (workspace_id, name, entity, filter, created_by_membership_id) values ($1, 'x', 'LEAD', '{}', $2)", [ws.id, members.Olive]),
      { code: "42501" },
    );
    await appRole.query("rollback");
    await assert.rejects(
      admin.query("insert into segments (workspace_id, name, entity, filter, created_by_membership_id) values ($1, 'x', 'LEAD', '{}', $2)", [ws.id, other.memberships[0]]),
      { code: "23503" },
    );
    for (const contractless of [`${randomUUID()}`, "not-an-id"]) {
      const answer = await change(Olive, contractless, { expectedVersion: 1, name: "x" });
      assert.ok([400, 404].includes(answer.status));
    }
  });

  await t.test("BR-MKT-010 a custom role that may only look sees segments and their counts within its own scope, and changes nothing", async () => {
    const { Sol } = people;
    const grant = (permission, scope = null) => ({ permission, scope });
    const role = ok(await ask(Olive, "POST", "/api/v1/workspaces/{workspaceId}/roles", { body: { name: "Looks at segments", grants: [grant("segments.read"), grant("contacts.read", "OWN"), grant("members.read")] } }), 201);
    await admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where id = $1", [members.Sol, role.roleId]);
    try {
      const contacts = await made(Olive);
      await made(Olive, { name: "Open leads", entity: "LEAD" });
      assert.deepEqual(await listed(Sol), [contacts], "no segments of leads without the right to read leads");
      assert.deepEqual(await sizes(Sol), new Map([[contacts.id, 1]]), "only Sol's own contact");
      for (const answer of [
        await make(Sol),
        await change(Sol, contacts.id, { expectedVersion: 1, name: "Mine" }),
        await remove(Sol, contacts.id, 1),
        await ask(Sol, "POST", COUNT, { body: { entity: "CONTACT", filter: clients } }),
      ]) refused(answer, 403, "FORBIDDEN");
      assert.equal(await stored(), 2);
      refused(await ask(Olive, "POST", "/api/v1/workspaces/{workspaceId}/roles", { body: { name: "Builds", grants: [grant("segments.manage")] }, contract: false }), 400, "GRANT_NOT_ALLOWED");
    } finally {
      await admin.query("update workspace_memberships set role = 'REP', custom_role_id = null where id = $1", [members.Sol]);
    }
  });

  await t.test("AC-MKT-001 the largest condition allowed is saved and counted, one step more is refused, and text the database cannot hold is a 400", async () => {
    const clark = leaf("lastName", "contains", "o");
    const ids = (count) => Array.from({ length: count }, () => randomUUID());
    for (const filter of [all(...Array(20).fill(clark)), all(all(all(clark))), all(leaf("owner", "in", ids(100))), all(leaf("lastName", "contains", "x".repeat(100))), all(leaf("lastName", "eq", "x".repeat(254))), all(leaf("lastName", "eq", "a\u2028b"))]) {
      const segment = await made(Olive, { filter });
      assert.equal((await sizes(Olive)).get(segment.id), await matching(Olive, filter));
    }
    const kept = await stored();
    for (const filter of [all(leaf("owner", "in", ids(101))), all(leaf("owner", "in", [])), all(leaf("lastName", "contains", "x".repeat(101))), all(leaf("lastName", "eq", "x".repeat(255))), all(leaf("lastName", "eq", "a\u0000b")), all(leaf("lastName", "eq", "a\ud800b")), all({ ...clark, extra: 1 }), all(leaf("phone", "isNull", "true"))]) {
      refused(await make(Olive, { filter }), 400, "INVALID_FILTER");
    }
    assert.equal(await stored(), kept);
  });

  await t.test("BR-MKT-001 archived leads and contacts are in no segment, and come back when they are restored", async () => {
    assert.equal(await matching(Max, clients, "LEAD"), 1);
    await admin.query("update leads set archived_at = now() where owner_membership_id = $1", [members.Otto]);
    assert.equal(await matching(Max, clients, "LEAD"), 0);
    assert.equal(await matching(Olive, clients, "LEAD"), 1);
    await admin.query("update leads set archived_at = null where owner_membership_id = $1", [members.Otto]);
    assert.equal(await matching(Max, clients, "LEAD"), 1);
    assert.equal(await matching(Olive, all(leaf("lastName", "eq", "Archie Archived"))), 0);
  });

  await t.test("BR-MKT-001 the same request twice makes two segments; a change and a delete at once end in one of them", async () => {
    const [first, second] = await Promise.all([made(Mina), made(Mina)]);
    assert.notEqual(first.id, second.id);
    assert.equal(await stored(), 2);
    for (let round = 0; round < 5; round += 1) {
      const { id } = await made(Mina, { name: `Round ${round}` });
      const [changed, removed] = await Promise.all([change(Max, id, { expectedVersion: 1, name: "Changed" }), remove(Ada, id, 1)]);
      assert.ok((changed.status === 200 && removed.status === 409) || (changed.status === 404 && removed.status === 204), `${changed.status} ${removed.status}`);
    }
  });

  await t.test("BR-MKT-010 without the Leads module its segments are hidden and refused, and are there when it is back", async () => {
    const leads = await made(Olive, { name: "Open leads", entity: "LEAD" });
    const people = await made(Olive);
    await admin.query("insert into platform_modules (key, availability) values ('leads', 'PLANNED')");
    try {
      assert.deepEqual((await listed(Olive)).map(({ id }) => id), [people.id]);
      assert.deepEqual([...(await sizes(Olive)).keys()], [people.id]);
      refused(await make(Olive, { entity: "LEAD" }), 403, "FORBIDDEN");
      refused(await ask(Olive, "POST", COUNT, { body: { entity: "LEAD", filter: clients } }), 403, "FORBIDDEN");
      refused(await change(Olive, leads.id, { expectedVersion: 1, name: "x" }), 404, "NOT_FOUND");
      refused(await remove(Olive, leads.id, 1), 404, "NOT_FOUND");
    } finally {
      await admin.query("delete from platform_modules where key = 'leads'");
    }
    assert.deepEqual((await listed(Olive)).map(({ id }) => id), [people.id, leads.id]);
    await admin.query("insert into platform_modules (key, availability) values ('marketing', 'PLANNED')");
    try {
      refused(await ask(Olive, "GET", S), 404, "NOT_FOUND");
      refused(await make(Olive), 404, "NOT_FOUND");
    } finally {
      await admin.query("delete from platform_modules where key = 'marketing'");
    }
    assert.equal((await listed(Olive)).length, 2);
  });

  await t.test("BR-MKT-001 erasing a workspace removes its segments and no other's", async () => {
    const leaver = await stack.user("Lena Leaver");
    const going = await stack.workspace("Going Co", [{ user: leaver, role: "OWNER" }]);
    const kept = await made(Olive);
    for (const entity of ["CONTACT", "LEAD"]) ok(await make(leaver, { entity }, { values: { workspaceId: going.id } }), 201);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now() - interval '31 days', erasure_due_at = now(), erasure_requested_by = $2 where id = $1", [going.id, going.memberships[0]]);
    await app.get(WorkspaceErasure).erase(going.id);
    assert.equal(await count("select count(*) from workspaces where id = $1", [going.id]), 0);
    assert.equal(await count("select count(*) from segments where workspace_id = $1", [going.id]), 0);
    assert.deepEqual(await listed(Olive), [kept]);
  });
});
