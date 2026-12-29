import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { ErasurePurgers, Participants } from "../dist/platform/public.js";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";
import { client, reactivate, suspend } from "./stack.mjs";

const MINE = "/api/v1/workspaces/{workspaceId}/me/announcements";
const inHours = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
const text = { title: "The shared inbox is here", message: "Connect a mailbox and answer together.", priority: "INFO", audience: "ALL", audienceIds: [], startsAt: null, endsAt: null };

// TC-OPS-016, announcements: the console's side and what members get.
test("TC-OPS-016 announcements", async (t) => {
  process.env.BILLING_ENABLED = "true";
  t.after(() => delete process.env.BILLING_ENABLED);
  const { app, admin, appRole, operator, entries, user, workspace, liftLimits } = await startConsole(t, "folio_operator_announcements_test", {
    beforeApp: ({ admin }) => sellPlan(admin, { code: "starter", name: "Starter", price: 1500, isDefault: true }),
  });
  const crm = await client(await app.getUrl());
  const lena = await operator("Operations Admin", "Lena Hartmann");
  const viewer = await operator("Read-only Admin");
  const biller = await operator("Billing Admin");
  const [ann, bob, eve] = [await user("Ann Owner"), await user("Bob Rep"), await user("Eve Both")];
  const north = await workspace("Northwind", [{ user: ann, role: "OWNER" }, { user: bob, role: "REP" }, { user: eve, role: "REP" }]);
  const south = await workspace("Southwind", [{ user: eve, role: "OWNER" }]);
  await sellPlan(admin, { code: "growth", name: "Growth", price: 2900 });
  await subscribeTo(admin, north.id, "growth", "ACTIVE", { period: inHours(500) });
  await subscribeTo(admin, south.id, "starter", "ACTIVE", { period: inHours(500) });

  const call = async (who, method, rest = "", body = undefined, id = undefined) => {
    await liftLimits();
    return who.call(method, `announcements${id ? "/{announcementId}" : ""}${rest}`, { path: `announcements${id ? `/${id}` : ""}${rest}`, body });
  };
  const good = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code, field) => {
    assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
    if (field) assert.ok(res.body.error.details?.[field], `${field} is named: ${JSON.stringify(res.body)}`);
  };
  const create = async (fields = {}) => good(await call(lena, "POST", "", { ...text, ...fields }), 201);
  const publish = (it, timing = "NOW") => call(lena, "POST", "/publish", { version: it.version, timing }, it.id);
  const archive = (it) => call(lena, "POST", "/archive", { version: it.version }, it.id);
  const update = (it, fields = {}) => call(lena, "PUT", "", { ...text, ...fields, version: it.version }, it.id);
  const mine = (who, ws) => crm("GET", MINE, { path: MINE.replace("{workspaceId}", ws.id), as: who });
  const titles = async (who, ws) => good(await mine(who, ws)).map(({ title }) => title);
  const dismiss = (who, ws, id) => crm("POST", `${MINE}/{announcementId}/dismiss`, { path: `${MINE.replace("{workspaceId}", ws.id)}/${id}/dismiss`, as: who });
  const clear = () => admin.query("update announcements set state = 'ARCHIVED'");

  await t.test("every field and rule is checked", async () => {
    for (const [fields, field] of [
      [{ title: " " }, "title"], [{ title: "x".repeat(71) }, "title"], [{ title: "a\nb" }, "title"], [{ title: undefined }, "title"],
      [{ message: "" }, "message"], [{ message: "x".repeat(241) }, "message"], [{ message: "a\u0000b" }, "message"],
      [{ priority: "LOUD" }, "priority"], [{ audience: "SOME" }, "audience"],
      [{ audienceIds: [north.id] }, "audienceIds"], [{ audience: "BUSINESSES" }, "audienceIds"], [{ audience: "PLANS" }, "audienceIds"],
      [{ audience: "BUSINESSES", audienceIds: ["growth"] }, "audienceIds"],
      [{ audience: "BUSINESSES", audienceIds: [north.id, north.id.toUpperCase()] }, "audienceIds"],
      [{ audience: "BUSINESSES", audienceIds: Array.from({ length: 201 }, () => randomUUID()) }, "audienceIds"],
      [{ startsAt: "tomorrow" }, "startsAt"], [{ startsAt: "2027-01-01T10:00" }, "startsAt"],
      [{ startsAt: inHours(2), endsAt: inHours(1) }, "endsAt"],
      [{ priority: "CRITICAL", endsAt: inHours(1) }, "endsAt"],
    ]) refused(await call(lena, "POST", "", { ...text, ...fields }), 400, "INVALID_INPUT", field);
    refused(await call(lena, "POST", "", { ...text, state: "PUBLISHED" }), 400, "INVALID_INPUT");
    refused(await call(lena, "POST", "", {}), 400, "INVALID_INPUT");
    refused(await call(lena, "POST", "", { ...text, audience: "BUSINESSES", audienceIds: [randomUUID()] }), 409, "BUSINESS_NOT_FOUND", "audienceIds");
    refused(await call(lena, "POST", "", { ...text, audience: "PLANS", audienceIds: ["gold"] }), 409, "PLAN_NOT_FOUND", "audienceIds");
    assert.equal((await admin.query("select count(*)::int as n from announcements")).rows[0].n, 0);
    const longest = await create({ title: "x".repeat(70), message: `${"y".repeat(119)} \n\t ${"z".repeat(120)}` });
    assert.equal(longest.message, `${"y".repeat(119)} ${"z".repeat(120)}`, "line breaks are spaces");
    await clear();
  });

  await t.test("reading and changing need their permissions", async () => {
    const it = await create();
    good(await call(viewer, "GET", "", undefined, it.id));
    assert.deepEqual(good(await viewer.call("GET", "announcement-plans")), [{ code: "growth", name: "Growth" }, { code: "starter", name: "Starter" }]);
    refused(await call(viewer, "POST", "", text), 403, "OPERATOR_FORBIDDEN");
    for (const [method, rest, body] of [["PUT", "", { ...text, version: 1 }], ["POST", "/publish", { version: 1, timing: "NOW" }], ["POST", "/archive", { version: 1 }]]) refused(await call(viewer, method, rest, body, it.id), 403, "OPERATOR_FORBIDDEN");
    refused(await call(biller, "GET"), 403, "OPERATOR_FORBIDDEN");
    refused(await call(viewer, "GET", "", undefined, randomUUID()), 404, "NOT_FOUND");
    refused(await publish({ id: randomUUID(), version: 1 }), 404, "NOT_FOUND");
    await clear();
  });

  await t.test("AC-OPS-081 all, chosen businesses or plans: exactly their members see it", async () => {
    const draft = await create({ title: "Draft" });
    assert.equal(draft.reach, 2);
    const all = good(await publish(await create({ title: "All" })));
    assert.deepEqual([all.status, all.ended, all.version], ["PUBLISHED", false, 2]);
    const one = await create({ title: "North only", audience: "BUSINESSES", audienceIds: [north.id.toUpperCase()] });
    assert.deepEqual([one.targets, one.reach, one.chosen], [[{ id: north.id, name: "Northwind" }], 1, 1]);
    good(await publish(one));
    const plan = await create({ title: "Starter only", audience: "PLANS", audienceIds: ["starter"] });
    assert.deepEqual([plan.targets, plan.reach], [[{ id: "starter", name: "Starter" }], 1]);
    good(await publish(plan));
    assert.deepEqual(await titles(ann, north), ["North only", "All"]);
    assert.deepEqual(await titles(bob, north), ["North only", "All"]);
    assert.deepEqual(await titles(eve, north), ["North only", "All"], "it follows the workspace, not the person");
    assert.deepEqual(await titles(eve, south), ["Starter only", "All"]);
    assert.deepEqual(Object.keys(good(await mine(ann, north))[0]).sort(), ["dismissible", "id", "message", "priority", "title"], "members are not told who it is for");

    await admin.query("update subscriptions set plan_code = 'starter', plan_version_id = (select id from billing_plan_versions where plan_code = 'starter') where workspace_id = $1", [north.id]);
    assert.deepEqual(await titles(ann, north), ["Starter only", "North only", "All"], "whoever has the plan now");
    refused(await mine(ann, south), 404, "NOT_FOUND");
    refused(await crm("GET", MINE, { path: MINE.replace("{workspaceId}", north.id) }), 401, "UNAUTHORIZED");
    await suspend(admin, north.id);
    refused(await mine(ann, north), 403, "WORKSPACE_SUSPENDED");
    assert.equal(good(await lena.call("POST", "announcement-reach", { body: { audience: "ALL", audienceIds: [] } })).businesses, 1, "a suspended business is not reached");
    await reactivate(admin, north.id);
    await clear();
  });

  await t.test("AC-OPS-081 it appears at its start and goes at its end, without a job", async () => {
    const later = await create({ title: "Later", startsAt: inHours(1), endsAt: inHours(2) });
    const scheduled = good(await publish(later, "SCHEDULED"));
    assert.deepEqual([scheduled.status, scheduled.startsAt], ["SCHEDULED", later.startsAt]);
    assert.deepEqual(await titles(ann, north), []);
    refused(await dismiss(ann, north, later.id), 404, "NOT_FOUND");
    refused(await publish(scheduled, "SCHEDULED"), 409, "NOTHING_CHANGED");
    const shift = (from, to) => admin.query("update announcements set starts_at = now() + $2::interval, ends_at = now() + $3::interval where id = $1", [later.id, from, to]);
    await shift("-1 second", "1 hour");
    assert.deepEqual(await titles(ann, north), ["Later"]);
    assert.equal(good(await call(viewer, "GET", "", undefined, later.id)).status, "PUBLISHED");
    await shift("-1 hour", "-1 second");
    assert.deepEqual(await titles(ann, north), []);
    const over = good(await call(viewer, "GET", "", undefined, later.id));
    assert.deepEqual([over.status, over.ended], ["PUBLISHED", true]);

    const stale = await create({ title: "Stale", startsAt: inHours(1), endsAt: inHours(2) });
    await admin.query("update announcements set starts_at = now() - interval '2 hours' where id = $1", [stale.id]);
    refused(await publish(stale, "SCHEDULED"), 409, "START_PASSED", "startsAt");
    await admin.query("update announcements set ends_at = now() - interval '1 hour' where id = $1", [stale.id]);
    refused(await publish(stale), 409, "END_PASSED", "endsAt");
    refused(await publish(await create(), "SCHEDULED"), 409, "START_PASSED");
    const now = good(await publish(await create({ title: "Sooner", startsAt: inHours(5) })));
    assert.ok(Date.parse(now.startsAt) <= Date.now() + 1000, "publishing now replaces the start");
    assert.deepEqual(await titles(ann, north), ["Sooner"]);
    await clear();
  });

  await t.test("AC-OPS-082 a scheduled one becomes a draft again, a published one is only archived", async () => {
    const it = good(await publish(await create({ startsAt: inHours(1) }), "SCHEDULED"));
    const edited = good(await update(it, { title: "New words", startsAt: inHours(1) }));
    assert.deepEqual([edited.status, edited.title, edited.version], ["DRAFT", "New words", 3]);
    refused(await update(it, { title: "From an old tab" }), 409, "VERSION_CONFLICT");
    refused(await publish(it), 409, "VERSION_CONFLICT");
    const live = good(await publish(edited));
    refused(await update(live, { title: "Too late" }), 409, "ANNOUNCEMENT_PUBLISHED");
    refused(await publish(live), 409, "ANNOUNCEMENT_PUBLISHED");
    assert.deepEqual(await titles(ann, north), ["New words"]);
    const gone = good(await archive(live));
    assert.equal(gone.status, "ARCHIVED");
    assert.deepEqual(await titles(ann, north), []);
    refused(await archive(gone), 409, "ANNOUNCEMENT_ARCHIVED");
    refused(await update(gone), 409, "ANNOUNCEMENT_ARCHIVED");
    refused(await publish(gone), 409, "ANNOUNCEMENT_ARCHIVED");
    assert.deepEqual(gone.history.map(({ action }) => action), ["announcement.archive", "announcement.publish", "announcement.update", "announcement.schedule", "announcement.create"]);
    assert.deepEqual([gone.history[2].before.status, gone.history[2].after.status, gone.history[2].after.title], ["SCHEDULED", "DRAFT", "New words"]);
    const logged = await entries("resource_id = $1 and result = 'FAILURE'", [it.id]);
    assert.ok(logged.length >= 6 && logged.every(({ details }) => details.errorCode), "refusals are logged too");
  });

  await t.test("two at once: one publishes, the other hears of it", async () => {
    const it = await create();
    await liftLimits();
    const path = `announcements/${it.id}/publish`;
    const both = await Promise.all([1, 2].map(() => lena.call("POST", "announcements/{announcementId}/publish", { path, body: { version: 1, timing: "NOW" } })));
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
    await clear();
  });

  await t.test("AC-OPS-083 a member closes an information for good, for themselves; the others stay", async () => {
    const info = good(await publish(await create({ title: "Info", message: '<b>Bold</b> <a href="https://evil.test">x</a>' })));
    const important = good(await publish(await create({ title: "Important", priority: "IMPORTANT" })));
    const critical = good(await publish(await create({ title: "Critical", priority: "CRITICAL" })));
    good(await publish(await create({ title: "Newer info" })));
    assert.deepEqual(await titles(eve, north), ["Critical", "Important", "Newer info", "Info"], "the most important first, then the latest");
    const shown = good(await mine(eve, north));
    assert.equal(shown.at(-1).message, '<b>Bold</b> <a href="https://evil.test">x</a>', "markup is text");
    assert.deepEqual(shown.map(({ dismissible }) => dismissible), [false, false, true, true]);

    assert.deepEqual(good(await dismiss(eve, north, info.id)).map(({ title }) => title), ["Critical", "Important", "Newer info"]);
    good(await dismiss(eve, north, info.id));
    assert.equal((await admin.query("select count(*)::int as n from announcement_dismissals")).rows[0].n, 1, "closing twice is one row");
    assert.deepEqual(await titles(eve, north), ["Critical", "Important", "Newer info"]);
    assert.equal((await titles(bob, north)).length, 4, "a colleague still sees it");
    assert.equal((await titles(eve, south)).length, 4, "and so does the other workspace");
    refused(await dismiss(eve, north, important.id), 409, "ANNOUNCEMENT_STAYS");
    refused(await dismiss(eve, north, critical.id), 409, "ANNOUNCEMENT_STAYS");
    refused(await dismiss(eve, north, randomUUID()), 404, "NOT_FOUND");
    refused(await dismiss(ann, south, info.id), 404, "NOT_FOUND");
    const hidden = good(await publish(await create({ title: "South only", audience: "BUSINESSES", audienceIds: [south.id] })));
    refused(await dismiss(ann, north, hidden.id), 404, "NOT_FOUND");

    await admin.query("update subscriptions set state = 'LOCKED' where workspace_id = $1", [north.id]);
    refused(await dismiss(ann, north, info.id), 402, "WORKSPACE_LOCKED");
    assert.ok(good(await mine(ann, north)).every(({ dismissible }) => !dismissible), "a read-only workspace offers no way to close it");
    await admin.query("update subscriptions set state = 'ACTIVE' where workspace_id = $1", [north.id]);
  });

  await t.test("the database keeps the CRM to what it is shown", async () => {
    const as = async (sql, { ws = north.id, who = eve.id, params = [] } = {}) => {
      await appRole.query("begin");
      try {
        await appRole.query("select set_config('app.workspace_id', $1, true), set_config('app.user_id', $2, true)", [ws, who]);
        return (await appRole.query(sql, params)).rows;
      } finally {
        await appRole.query("rollback");
      }
    };
    assert.ok((await as("select id from announcements")).length > 0);
    assert.equal((await as("select id from announcements where title = 'South only'")).length, 0);
    assert.equal((await as("select id from announcements", { ws: "", who: "" })).length, 0, "no workspace, no message");
    for (const sql of ["select audience_ids from announcements", "select state from announcements", "select created_by from announcements", "update announcements set title = 'x'", "delete from announcements", "delete from announcement_dismissals", "update announcement_dismissals set dismissed_at = now()"]) {
      await assert.rejects(as(sql), /permission denied/, sql);
    }
    assert.equal((await as("select * from announcement_dismissals")).length, 1);
    assert.equal((await as("select * from announcement_dismissals", { who: bob.id })).length, 0, "not another member's");
    assert.equal((await as("select * from announcement_dismissals", { ws: south.id })).length, 0, "not another workspace's");
    const [{ id }] = (await admin.query("select id from announcements where title = 'Newer info'")).rows;
    await assert.rejects(as("insert into announcement_dismissals (workspace_id, membership_id, announcement_id) values ($1, $2, $3)", { who: bob.id, params: [north.id, north.memberships[0], id] }), /row-level security/);
  });

  await t.test("the list searches, filters, sorts and pages", async () => {
    await clear();
    await admin.query("delete from announcement_dismissals");
    await admin.query("delete from announcements");
    const [a, b, c] = [await create({ title: "Alpha 100%" }), await create({ title: "beta", priority: "CRITICAL", startsAt: inHours(3) }), await create({ title: "Gamma", message: "About alpha", priority: "IMPORTANT" })];
    good(await publish(b, "SCHEDULED"));
    good(await publish(c));
    const list = async (query) => {
      await liftLimits();
      const { status, body } = await viewer.call("GET", "announcements", { path: `announcements?${query}` });
      return status === 200 ? body.data.map(({ title }) => title) : body.error.code;
    };
    assert.deepEqual(await list(""), ["Alpha 100%", "beta", "Gamma"], "without a start first, then the latest");
    assert.deepEqual(await list("search=alpha&sort=title"), ["Alpha 100%", "Gamma"]);
    assert.deepEqual(await list("search=100%25"), ["Alpha 100%"]);
    assert.deepEqual(await list("search=_"), []);
    assert.deepEqual(await list("status=SCHEDULED"), ["beta"]);
    assert.deepEqual(await list("status=PUBLISHED,DRAFT&sort=-title"), ["Gamma", "Alpha 100%"]);
    assert.deepEqual(await list("priority=CRITICAL,IMPORTANT&sort=-priority"), ["beta", "Gamma"]);
    assert.deepEqual(await list("sort=status&limit=1&page=2"), ["beta"]);
    for (const query of ["status=LIVE", "sort=reach", "limit=101", "page=0", "x=1"]) assert.equal(await list(query), "INVALID_INPUT", query);
    assert.equal(a.createdBy, "Lena Hartmann");
  });

  await t.test("a business that is erased takes what its members closed with it", async () => {
    const it = good(await publish(await create({ audience: "BUSINESSES", audienceIds: [north.id, south.id] })));
    good(await dismiss(ann, north, it.id));
    good(await dismiss(eve, south, it.id));
    const purger = app.get(Participants).find(ErasurePurgers, "operator-console.announcement-dismissals");
    await drizzle(admin).transaction((tx) => purger.purge(tx, north.id, 10));
    const { rows } = await admin.query("select workspace_id from announcement_dismissals");
    assert.deepEqual(rows.map((row) => row.workspace_id), [south.id]);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days', erasure_requested_by = $2 where id = $1", [north.id, north.memberships[0]]);
    assert.equal(good(await call(viewer, "GET", "", undefined, it.id)).reach, 1, "a business that is closing is not reached");
  });
});
