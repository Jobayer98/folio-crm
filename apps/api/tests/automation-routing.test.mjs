import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { AUTOMATION_ERASURE } from "../dist/automation/participants.js";
import { turns } from "../dist/automation/routing-policy.js";
import { ErasurePurgers, EventConsumer, Participants } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const R = `${W}/routing-rules`;
const S = `${W}/capture-sources`;
const all = (...children) => ({ op: "and", children });
const leaf = (field, operator, value) => ({ field, operator, value });
const from = (source) => all(leaf("source", "eq", source));

test("TC-AUT-006 turns go round, also past someone who left", () => {
  assert.deepEqual(turns(["a", "b", "c"], null, false), ["a", "b", "c"]);
  assert.deepEqual(turns(["a", "b", "c"], "a", false), ["b", "c", "a"]);
  assert.deepEqual(turns(["a", "b", "c"], "c", false), ["a", "b", "c"]);
  assert.deepEqual(turns(["c", "a"], "gone", false), ["c", "a"], "a chosen order starts again");
  assert.deepEqual(turns(["a", "c"], "b", true), ["c", "a"], "a sorted one goes on");
  assert.deepEqual(turns(["a", "b"], "z", true), ["a", "b"]);
  assert.deepEqual(turns([], "a", true), []);
});

// TC-AUT-006 (AC-AUT-013 to 015, the routing part of 017, TM-154): rules, strategies, who is available, fallbacks,
// concurrency, and the capture, form and public API paths.
test("TC-AUT-006 lead routing", async (t) => {
  const { admin, appRole, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_routing_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.PUBLIC_API_RATE_LIMIT_PER_MINUTE = "50000";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const consumer = app.get(EventConsumer);
  const [owner, ada, manager, rae, ravi, rosa, gone, rival] = await Promise.all(["Olga Owner", "Ada Admin", "Max Manager", "Rae Rep", "Ravi Rep", "Rosa Rep", "Gus Gone", "Ray Rival"].map((name) => user(name)));
  const ws = await workspace("Route Co", [
    { user: owner, role: "OWNER" }, { user: ada, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rae, role: "REP" }, { user: ravi, role: "REP" }, { user: rosa, role: "REP" },
    { user: gone, role: "REP", status: "DEACTIVATED" },
  ]);
  const other = await workspace("Other Co", [{ user: rival, role: "OWNER" }]);
  const [ownerId, , , raeId, raviId, rosaId, goneId] = ws.memberships;

  const send = async (method, template, { as = owner, id = ws.id, ids = {}, ...rest } = {}) => {
    await redisCommand("FLUSHALL");
    return call(method, template, { path: template.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: id, ...ids })[key]), as, ...rest });
  };
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code, path) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body.error.code, code);
    if (path) assert.ok(path in (res.body.error.details ?? {}), `${path} in ${JSON.stringify(res.body.error.details)}`);
  };
  const idempotent = () => ({ headers: { "Idempotency-Key": randomUUID() } });
  const rule = (change = {}) => ({ name: "Everyone", condition: null, strategy: "ROUND_ROBIN", memberIds: [raeId, raviId], teamId: null, fallbackMembershipId: null, active: true, ...change });
  const read = async (options) => ok(await send("GET", R, options));
  const put = async (rules, { fallback = null, version, ...options } = {}) =>
    send("PUT", R, { body: { expectedVersion: version ?? (await read()).version, fallbackMembershipId: fallback, rules }, ...options });
  const save = async (rules, options) => ok(await put(rules, options));
  /** A saved rule as it is sent back. */
  const back = ({ id, name, condition, strategy, members, team, fallback, active }) => ({
    id, name, condition, strategy, memberIds: members.map((one) => one.membershipId), teamId: team?.teamId ?? null, fallbackMembershipId: fallback?.membershipId ?? null, active,
  });
  const audits = async () => (await admin.query("select action, entity_id, changes from audit_logs where entity_type = 'routing-rule' and workspace_id = $1 order by occurred_at, id", [ws.id])).rows;

  const newKey = async (ceiling) => ok(await send("POST", `${W}/api-keys`, { ...idempotent(), body: { name: "Booking system", ceiling, visibility: "WORKSPACE", expiresInDays: 30 } }), 201).secret;
  const key = await newKey(["leads.create", "leads.read", "leads.assign"]);
  const post = (body, { secret = key, idem = randomUUID() } = {}) =>
    fetch(`${base}/public/api/v1/leads`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", "Idempotency-Key": idem },
      body: JSON.stringify({ lastName: "Routed", email: `${randomUUID()}@example.com`, owner: "route", ...body }),
    }).then(async (res) => ({ status: res.status, body: await res.json() }));
  const routed = async (body) => ok(await post(body), 201);
  const ownerOf = async (body) => (await routed(body)).ownerMembershipId;
  const setStatus = (id, status) => admin.query("update workspace_memberships set status = $2, deactivated_at = case when $2 = 'DEACTIVATED' then now() end where id = $1", [id, status]);

  await t.test("nothing set up: no rules, version 1, and a routed lead has no owner", async () => {
    assert.deepEqual(await read(), { version: 1, fallback: null, rules: [] });
    const lead = await routed({});
    assert.equal(lead.ownerMembershipId, null);
    assert.equal((await admin.query("select 1 from outbox_events where type = 'leads.lead-assigned'")).rowCount, 0);
  });

  await t.test("BR-AUT-014 a Manager reads; only an Owner or Admin saves or tests; another workspace sees nothing", async () => {
    const lead = await routed({});
    assert.equal((await read({ as: manager })).version, 1);
    refused(await send("GET", R, { as: rae }), 403, "FORBIDDEN");
    refused(await send("GET", R, { as: rival }), 404, "NOT_FOUND");
    for (const as of [manager, rae]) {
      refused(await put([rule()], { as }), 403, "FORBIDDEN");
      refused(await send("POST", `${R}/test`, { as, body: { leadId: lead.id } }), 403, "FORBIDDEN");
    }
    refused(await put([rule()], { as: rival, version: 1 }), 404, "NOT_FOUND");
    refused(await send("POST", `${R}/test`, { as: rival, id: other.id, body: { leadId: lead.id } }), 404, "NOT_FOUND");
    refused(await send("POST", `${R}/test`, { body: { leadId: "x" } }), 400, "INVALID_INPUT", "leadId");
    assert.equal((await audits()).length, 0);
  });

  await t.test("a wrong list is refused, names the rule and stores nothing", async () => {
    const cases = [
      [rule({ name: " " }), "name"],
      [rule({ name: "x".repeat(81) }), "name"],
      [rule({ strategy: "RANDOM" }), "strategy"],
      [rule({ memberIds: [] }), "memberIds"],
      [rule({ memberIds: [raeId, raeId] }), "memberIds"],
      [rule({ strategy: "FIXED" }), "memberIds"],
      [rule({ strategy: "FIXED", memberIds: [], teamId: randomUUID() }), "teamId"],
      [rule({ teamId: randomUUID() }), "teamId"],
      [rule({ memberIds: [], teamId: randomUUID() }), "teamId"],
      [rule({ memberIds: [raeId, goneId] }), "memberIds"],
      [rule({ memberIds: [other.memberships[0]] }), "memberIds"],
      [rule({ memberIds: Array.from({ length: 101 }, () => randomUUID()) }), "memberIds"],
      [rule({ fallbackMembershipId: goneId }), "fallbackMembershipId"],
      [rule({ condition: all(leaf("nothing", "eq", "x")) }), "condition"],
      [rule({ condition: from("NOWHERE") }), "condition"],
      [rule({ id: randomUUID() }), "id"],
      [{ ...rule(), extra: 1 }, null],
    ];
    for (const [wrong, path] of cases) refused(await put([rule(), wrong]), 400, "ROUTING_INVALID", path ? `rules[1].${path}` : "rules[1]");
    refused(await put([], { fallback: goneId }), 400, "ROUTING_INVALID", "fallbackMembershipId");
    refused(await put(Array.from({ length: 51 }, () => rule())), 400, "ROUTING_INVALID", "rules");
    assert.deepEqual(await read(), { version: 1, fallback: null, rules: [] });
    assert.equal((await save(Array.from({ length: 50 }, () => rule()))).rules.length, 50);
    await save([]);
  });

  await t.test("saving: order, identity, versions and audit", async () => {
    await admin.query("delete from audit_logs where entity_type = 'routing-rule'");
    const first = await save([rule({ name: "Web", condition: from("WEBSITE") }), rule({ name: "Rest", strategy: "FIXED", memberIds: [rosaId] })], { fallback: ownerId });
    assert.deepEqual(first.rules.map((one) => [one.name, one.conditionProblem, one.members.map((member) => member.name)]), [["Web", null, ["Rae Rep", "Ravi Rep"]], ["Rest", null, ["Rosa Rep"]]]);
    assert.deepEqual(first.fallback, { membershipId: ownerId, name: "Olga Owner", available: true });
    refused(await put([], { version: first.version - 1 }), 409, "VERSION_CONFLICT");
    const same = await save(first.rules.map(back), { fallback: ownerId });
    assert.deepEqual(same, first, "nothing changed, so nothing is written");
    const [web, rest] = first.rules.map(back);
    const moved = await save([rest, { ...web, name: "Website", active: false }], { fallback: null });
    assert.deepEqual(moved.rules.map((one) => one.id), [rest.id, web.id]);
    assert.equal(moved.version, first.version + 1);
    await save([rest]);
    const entries = await audits();
    assert.deepEqual(entries.map((entry) => entry.action).sort(), ["created", "created", "deleted", "fallback-changed", "fallback-changed", "reordered", "updated"].map((action) => `routing-rule.${action}`).sort());
    const updated = entries.find((entry) => entry.action === "routing-rule.updated");
    assert.deepEqual(updated.changes, { name: { old: "Web", new: "Website" }, active: { old: true, new: false } });
    assert.equal(JSON.stringify(entries).includes("WEBSITE"), false, "a condition's values stay out of the audit log");
    const both = await Promise.all([1, 2].map(() => call("PUT", R, { path: R.replace("{workspaceId}", ws.id), as: owner, body: { expectedVersion: moved.version + 1, fallbackMembershipId: null, rules: [rule()] } })));
    assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  });

  await t.test("AC-AUT-015 the API creates the lead already assigned, in one unit of work", async () => {
    const { rules: [web] } = await save([rule({ name: "Web", condition: from("WEBSITE"), strategy: "FIXED", memberIds: [raeId] })]);
    const lead = await routed({ source: "WEBSITE" });
    assert.deepEqual([lead.ownerMembershipId, lead.version], [raeId, 1]);
    const { rows } = await admin.query("select action, actor_type, changes from audit_logs where entity_id = $1", [lead.id]);
    assert.deepEqual(rows.map((row) => row.action), ["lead.created"]);
    assert.deepEqual([rows[0].changes.ownerMembershipId, rows[0].changes.routingRuleId], [raeId, web.id]);
    const events = await admin.query("select type, payload from outbox_events where payload->>'leadId' = $1 order by type", [lead.id]);
    assert.deepEqual(events.rows.map((row) => [row.type, row.payload.ownerMembershipId ?? row.payload.toMembershipId]), [["leads.lead-assigned", raeId], ["leads.lead-created", raeId]]);
    assert.equal(await ownerOf({ source: "PHONE" }), null, "no rule matches, and there is no fallback");

    const idem = randomUUID();
    const body = { source: "WEBSITE", email: "twice@example.com" };
    const [one, two] = [ok(await post(body, { idem }), 201), ok(await post(body, { idem }), 201)];
    assert.equal(one.id, two.id);
    refused(await post({ ...body, owner: undefined }, { idem }), 409, "IDEMPOTENCY_CONFLICT");
    refused(await post({ ownerMembershipId: raeId }), 400, "INVALID_INPUT", "owner");
    refused(await post({ owner: "me" }), 400, "INVALID_INPUT", "owner");
    refused(await post({}, { secret: await newKey(["leads.create", "leads.read"]) }), 403, "FORBIDDEN");
    refused(await send("POST", `${W}/leads`, { body: { lastName: "X", email: "x@example.com", owner: "route" } }), 400, "INVALID_INPUT");
  });

  await t.test("the first matching rule that has someone decides; then its fallback, the next rule, and the workspace's", async () => {
    const { rules } = await save([
      rule({ name: "Off", strategy: "FIXED", memberIds: [ownerId], active: false }),
      rule({ name: "Web", condition: from("WEBSITE"), strategy: "FIXED", memberIds: [raeId], fallbackMembershipId: raviId }),
      rule({ name: "Web too", condition: from("WEBSITE"), strategy: "FIXED", memberIds: [rosaId] }),
    ], { fallback: ownerId });
    const [, web, second] = rules;
    const probe = await routed({ source: "WEBSITE" });
    const tried = async () => ok(await send("POST", `${R}/test`, { as: ada, body: { leadId: probe.id } }));
    assert.deepEqual(await tried(), { leadName: "Routed", outcome: "RULE", ruleId: web.id, membershipId: raeId, memberName: "Rae Rep" });
    await setStatus(raeId, "DEACTIVATED");
    assert.deepEqual([(await tried()).outcome, await ownerOf({ source: "WEBSITE" })], ["RULE_FALLBACK", raviId]);
    assert.equal((await read()).rules[1].members[0].available, false);
    // Someone who left stays where they were named, so other changes can be saved; naming them anew is refused.
    const listed = (await read()).rules.map(back);
    await save([listed[0], { ...listed[1], name: "Website" }, listed[2]], { fallback: ownerId });
    assert.deepEqual((await read()).rules[1].members.map((one) => one.membershipId), [raeId]);
    refused(await put([{ ...listed[0], memberIds: [raeId] }, listed[1], listed[2]], { fallback: ownerId }), 400, "ROUTING_INVALID", "rules[0].memberIds");
    refused(await put([{ ...listed[0], fallbackMembershipId: raeId }, listed[1], listed[2]], { fallback: ownerId }), 400, "ROUTING_INVALID", "rules[0].fallbackMembershipId");
    refused(await put(listed, { fallback: raeId }), 400, "ROUTING_INVALID", "fallbackMembershipId");
    await setStatus(raviId, "DEACTIVATED");
    assert.deepEqual([(await tried()).ruleId, await ownerOf({ source: "WEBSITE" })], [second.id, rosaId]);
    await setStatus(rosaId, "DEACTIVATED");
    const last = await tried();
    assert.deepEqual([last.outcome, last.ruleId, await ownerOf({ source: "WEBSITE" }), await ownerOf({ source: "PHONE" })], ["WORKSPACE_FALLBACK", null, ownerId, ownerId]);
    for (const id of [raeId, raviId, rosaId]) await setStatus(id, "ACTIVE");
  });

  await t.test("a custom role that cannot work on leads is passed over", async () => {
    const { rows: [role] } = await admin.query("insert into custom_roles (workspace_id, name, created_by_membership_id) values ($1, 'Reader', $2) returning id", [ws.id, ownerId]);
    await admin.query("insert into custom_role_grants (workspace_id, role_id, permission, scope) values ($1, $2, 'leads.read', 'ALL')", [ws.id, role.id]);
    await save([rule({ memberIds: [raeId, raviId] })]);
    await admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where id = $1", [raeId, role.id]);
    assert.deepEqual([await ownerOf({}), await ownerOf({})], [raviId, raviId]);
    await admin.query("update workspace_memberships set role = 'REP', custom_role_id = null where id = $1", [raeId]);
  });

  await t.test("a condition that no longer works matches nothing, and says so", async () => {
    const { rules: [web] } = await save([rule({ name: "Web", condition: from("WEBSITE"), strategy: "FIXED", memberIds: [raeId] }), rule({ strategy: "FIXED", memberIds: [raviId] })]);
    await admin.query("update routing_rules set condition = $2 where id = $1", [web.id, all(leaf("custom.gone", "eq", "x"))]);
    assert.ok((await read()).rules[0].conditionProblem);
    assert.equal(await ownerOf({ source: "WEBSITE" }), raviId, "leads still arrive");
    const listed = (await read()).rules.map(back);
    await save([{ ...listed[0], active: false }, listed[1]]);
    assert.deepEqual((await read()).rules[0].condition, listed[0].condition, "kept as it was, to be corrected");
    refused(await put([listed[0], { ...listed[1], condition: listed[0].condition }]), 400, "ROUTING_INVALID", "rules[1].condition");
  });

  await t.test("AC-AUT-014 twenty leads at once take turns, and none goes to someone who left", async () => {
    const { rules: [turnsRule] } = await save([rule({ memberIds: [raeId, raviId, rosaId, ownerId] })]);
    await setStatus(raviId, "DEACTIVATED");
    const probe = await admin.query("select id from leads where workspace_id = $1 limit 1", [ws.id]);
    for (let i = 0; i < 2; i += 1) assert.equal(ok(await send("POST", `${R}/test`, { body: { leadId: probe.rows[0].id } })).membershipId, raeId, "a test takes no turn");
    const made = await Promise.all(Array.from({ length: 20 }, () => routed({})));
    const counts = Map.groupBy(made, (lead) => lead.ownerMembershipId);
    assert.deepEqual([raeId, rosaId, ownerId].map((id) => counts.get(id).length), [7, 7, 6]);
    assert.equal(counts.size, 3);
    // Who was chosen last, and so whose turn is next, survives a save of the same rule.
    await save([{ ...back((await read()).rules[0]), name: "Renamed", memberIds: [raeId, rosaId, ownerId] }]);
    assert.equal((await read()).rules[0].id, turnsRule.id);
    assert.deepEqual([await ownerOf({}), await ownerOf({}), await ownerOf({})], [ownerId, raeId, rosaId]);
    await setStatus(raviId, "ACTIVE");
  });

  await t.test("fewest open leads: only open ones count, equal ones take turns, also at once", async () => {
    await admin.query("delete from outbox_events");
    await admin.query("update leads set owner_membership_id = null where workspace_id = $1", [ws.id]);
    const own = (id, status, extra = "") => admin.query(`insert into leads (workspace_id, last_name, email, status, owner_membership_id${extra ? ", archived_at" : ""}) values ($1, 'Old', 'old@example.com', $2, $3${extra ? ", now()" : ""})`, [ws.id, status, id]);
    for (const status of ["NEW", "CONTACTED", "QUALIFIED"]) await own(raeId, status);
    await own(raviId, "NEW");
    for (let i = 0; i < 4; i += 1) await own(raviId, "NEW", "archived");
    await save([rule({ strategy: "FEWEST_OPEN", memberIds: [raeId, raviId] })]);
    assert.deepEqual([await ownerOf({}), await ownerOf({})], [raviId, raviId]);
    const made = await Promise.all(Array.from({ length: 6 }, () => routed({})));
    assert.equal(made.filter((lead) => lead.ownerMembershipId === raeId).length, 3, "three each on top of three each");
  });

  await t.test("a team: its members take turns; an empty or deleted team is passed over", async () => {
    const team = ok(await send("POST", `${W}/teams`, { body: { name: "Field" } }), 201).teamId;
    const { rules: [field] } = await save([rule({ name: "Field team", memberIds: [], teamId: team })], { fallback: ownerId });
    assert.equal(field.team.name, "Field");
    assert.equal(await ownerOf({}), ownerId, "nobody in it yet");
    for (const id of [raeId, raviId]) await admin.query("insert into team_members (workspace_id, team_id, membership_id) values ($1, $2, $3)", [ws.id, team, id]);
    assert.deepEqual([await ownerOf({}), await ownerOf({})].sort(), [raeId, raviId].sort());
    ok(await send("POST", `${W}/leads`, { body: { lastName: "By hand", email: "hand@example.com" } }), 201);
    await admin.query("delete from teams where id = $1", [team]);
    assert.equal(await ownerOf({}), ownerId);
    assert.deepEqual((await read()).rules[0].team, { teamId: team, name: null });
  });

  const source = async (settings) => {
    const hook = ok(await send("POST", `${W}/integrations/connections/webhook`, { ...idempotent(), body: { displayName: `Hook ${randomUUID().slice(0, 6)}` } }), 201);
    const made = ok(await send("POST", S, { ...idempotent(), body: { connectionId: hook.connection.id, displayName: "Website", leadSource: "WEBSITE", ...settings } }), 201);
    const ids = { sourceId: made.id };
    ok(await send("POST", `${S}/{sourceId}/mappings`, { ids, body: { expectedVersion: 1, rules: [{ from: "name", to: "lastName" }, { from: "email", to: "email" }] } }), 201);
    ok(await send("POST", `${S}/{sourceId}/activate`, { ids, body: { expectedVersion: 2 } }));
    return { id: made.id, intakePath: hook.connection.intakePath, secret: hook.signingSecret, ownerSetting: made.ownerSetting };
  };
  const deliver = async (hook) => {
    const [id, timestamp] = [randomUUID(), String(Math.floor(Date.now() / 1000))];
    const body = JSON.stringify({ name: "Price", email: `${id}@example.com` });
    const signature = `v1=${createHmac("sha256", Buffer.from(hook.secret, "utf8")).update(`${timestamp}.${body}`).digest("hex")}`;
    const res = await fetch(`${base}${hook.intakePath}`, { method: "POST", headers: { "Content-Type": "application/json", "Folio-Timestamp": timestamp, "Folio-Signature": signature, "Folio-Delivery-Id": id }, body });
    assert.equal(res.status, 200);
    for (const [type, handler] of [["platform.inbound-received", "platform.inbound-process"], ["integrations.delivery-received", "acquisition.lead-capture"]]) {
      const { rows } = await admin.query("select o.id, o.workspace_id from outbox_events o where o.type = $1 and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2)", [type, handler]);
      for (const row of rows) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
    }
    const { rows: [found] } = await admin.query("select s.owner_applied, s.routing_rule_id, l.owner_membership_id from lead_submissions s join leads l on l.id = s.lead_id where s.external_submission_id = $1", [id]);
    return [found.owner_applied, found.routing_rule_id, found.owner_membership_id];
  };

  await t.test("AC-AUT-013 a captured lead goes to the second rule's member; without one, to the fallback; the submission says so", async () => {
    const { rules } = await save([rule({ condition: from("PHONE") }), rule({ name: "Web", condition: from("WEBSITE"), memberIds: [rosaId, raviId], fallbackMembershipId: ownerId })], { fallback: raeId });
    const hook = await source({ ownerSetting: "ROUTING" });
    assert.equal(hook.ownerSetting, "ROUTING");
    assert.deepEqual(await deliver(hook), ["ROUTED", rules[1].id, rosaId]);
    assert.deepEqual(await deliver(hook), ["ROUTED", rules[1].id, raviId]);
    for (const id of [rosaId, raviId]) await setStatus(id, "DEACTIVATED");
    assert.deepEqual(await deliver(hook), ["ROUTED", rules[1].id, ownerId]);
    for (const id of [rosaId, raviId]) await setStatus(id, "ACTIVE");
    await save([], { fallback: raeId });
    assert.deepEqual(await deliver(hook), ["ROUTED", null, raeId]);
    const shown = ok(await send("GET", `${S}/{sourceId}/submissions`, { ids: { sourceId: hook.id } }));
    assert.deepEqual(shown.map((row) => [row.ownerApplied, row.routingRuleId]), [["ROUTED", null], ...[1, 2, 3].map(() => ["ROUTED", rules[1].id])]);
    await save([]);
    assert.deepEqual(await deliver(hook), ["UNASSIGNED", null, null]);
  });

  await t.test("a source's owner setting: a member or the rules, never both; forms have it too", async () => {
    refused(await send("POST", `${W}/capture-forms`, { ...idempotent(), body: { displayName: "Form", leadSource: "WEBSITE", ownerSetting: "ROUTING", defaultOwnerMembershipId: raeId } }), 400, "INVALID_INPUT", "defaultOwnerMembershipId");
    const form = ok(await send("POST", `${W}/capture-forms`, { ...idempotent(), body: { displayName: "Form", leadSource: "WEBSITE", defaultOwnerMembershipId: raeId } }), 201);
    assert.equal(form.ownerSetting, "MEMBER");
    const change = async (body) => ok(await send("PATCH", `${S}/{sourceId}`, { ids: { sourceId: form.id }, body: { expectedVersion: ok(await send("GET", `${S}/{sourceId}`, { ids: { sourceId: form.id } })).version, ...body } }));
    const setting = (found) => [found.ownerSetting, found.defaultOwner?.membershipId ?? null];
    assert.deepEqual(setting(await change({ ownerSetting: "ROUTING" })), ["ROUTING", null]);
    assert.deepEqual(setting(await change({ displayName: "Renamed", defaultOwnerMembershipId: null })), ["ROUTING", null]);
    assert.deepEqual(setting(ok(await send("GET", `${W}/capture-forms/{sourceId}`, { ids: { sourceId: form.id } }))), ["ROUTING", null]);
    assert.deepEqual(setting(await change({ defaultOwnerMembershipId: raviId })), ["MEMBER", raviId]);
    assert.deepEqual(setting(await change({ ownerSetting: "ROUTING" })), ["ROUTING", null]);
    assert.deepEqual(setting(await change({ ownerSetting: "MEMBER" })), ["MEMBER", null]);
    refused(await send("PATCH", `${S}/{sourceId}`, { ids: { sourceId: form.id }, body: { expectedVersion: 1, ownerSetting: "ROUTING", defaultOwnerMembershipId: raeId } }), 400, "INVALID_INPUT", "defaultOwnerMembershipId");
    refused(await send("PATCH", `${S}/{sourceId}`, { ids: { sourceId: form.id }, body: { expectedVersion: 1, ownerSetting: "SOMEONE" } }), 400, "INVALID_INPUT", "ownerSetting");
  });

  await t.test("BR-AUT-005 a rule's step can assign by routing; trying it shows who, and takes no turn", async () => {
    await save([rule({ memberIds: [raeId, raviId] })]);
    const { id } = ok(await send("POST", `${W}/leads`, { body: { lastName: "By hand", email: "step@example.com" } }), 201);
    const draft = { recordId: id, name: "Give away", trigger: { kind: "lead.created" }, condition: null, steps: [{ action: "assign-owner", membershipId: "ROUTING" }], ceiling: ["leads.read", "leads.assign"] };
    for (let i = 0; i < 2; i += 1) {
      const { steps: [step] } = ok(await send("POST", `${W}/automation-rules/dry-run`, { body: draft }));
      assert.deepEqual([step.outcome, step.people], ["WOULD_DO", ["Rae Rep"]]);
    }
    await save([]);
    const { steps: [nobody] } = ok(await send("POST", `${W}/automation-rules/dry-run`, { body: draft }));
    assert.deepEqual([nobody.outcome, nobody.people], ["NO_CHANGE", []], "the lead stays with whoever has it");
    refused(await send("POST", `${W}/automation-rules/dry-run`, { body: { ...draft, steps: [{ action: "assign-owner", membershipId: "SOMEONE" }] } }), 400, "RULE_INVALID", "steps[0].membershipId");
  });

  await t.test("routing belongs to its workspace, and an erasure removes it", async () => {
    await save([rule()], { fallback: ownerId });
    await routed({});
    ok(await send("PUT", R, { as: rival, id: other.id, body: { expectedVersion: 1, fallbackMembershipId: null, rules: [rule({ memberIds: [other.memberships[0]] })] } }));
    const tables = ["routing_rules", "routing_settings", "routing_states"];
    for (const table of tables) assert.equal((await appRole.query(`select 1 from ${table}`)).rowCount, 0, `${table} without a workspace`);
    const purger = app.get(Participants).find(ErasurePurgers, AUTOMATION_ERASURE);
    for (let round = 0; (await purger.purge(drizzle(admin), ws.id, 50)) > 0; round += 1) assert.ok(round < 1_000);
    for (const table of tables) assert.equal((await admin.query(`select 1 from ${table} where workspace_id = $1`, [ws.id])).rowCount, 0, table);
    assert.equal((await admin.query("select 1 from routing_rules where workspace_id = $1", [other.id])).rowCount, 1);
  });
});
