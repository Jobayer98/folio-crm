import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { startBilling } from "./billing-stack.mjs";
import { LINK, PAGE, W, at, calendarOn, intro } from "./calendar-stack.mjs";
import { reactivate, suspend } from "./stack.mjs";

// TC-CAL-004: what a visitor finds where no booking is taken, and that nothing changes there.
test("TC-CAL-004 a booking page that takes no bookings", async (t) => {
  const billing = await startBilling(t, "folio_booking_closed_test");
  const calendar = await calendarOn({ stack: billing, app: billing.app, base: billing.base });
  const { admin, user, workspace, count, send, ok, refused, one, setHours, savePage, team, form, book, slots, clearLimits } = calendar;
  const olga = await user("Olga Owner");
  /** A workspace of its own for each case, with a page of its Rep that has one booking, and the link to it. */
  let made = 0;
  const shop = async () => {
    made += 1;
    const rae = await user("Rae Rep");
    const { id, memberships } = await workspace(`Shop ${made}`, [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }]);
    await setHours(id, rae);
    const page = await savePage(id, rae, { slug: "rae" });
    ok(await book(page, form(page, at(3, 9))), 201);
    const meeting = await one("select * from meetings where workspace_id = $1", [id]);
    const token = randomBytes(32).toString("base64url");
    await admin.query("insert into booking_links (workspace_id, meeting_id, token_hash) values ($1, $2, $3)", [id, meeting.id, createHash("sha256").update(token).digest()]);
    return { id, rae, raeId: memberships[1], page, meeting, token };
  };
  const show = async (page) => ok(await send("GET", PAGE, { ids: page.ids }));
  const closedPage = async ({ id, page }) => {
    const seen = await show(page);
    assert.deepEqual(seen, { workspaceName: seen.workspaceName, hostName: null, open: false, meetingTypes: [], phoneRegion: null, token: "" }, "nothing says why");
    assert.deepEqual(await slots(page, at(3, 0)), []);
    const before = await count("select count(*) from meetings where workspace_id = $1", [id]);
    refused(await book(page, form(page, at(3, 11))), 409, "BOOKING_CLOSED");
    assert.equal(await count("select count(*) from meetings where workspace_id = $1", [id]), before);
    assert.equal(await count("select count(*) from leads where workspace_id = $1", [id]), 1);
  };
  const link = (method, path, { token }, body) => send(method, `${LINK}${path}`, { ids: { token }, ...(body ? { body } : {}) });
  const move = (one, time) => link("POST", "/reschedule", one, { startsAt: time.toISOString(), timeZone: "UTC" });
  const unchanged = async ({ meeting }) => assert.deepEqual(await one("select * from meetings where id = $1", [meeting.id]), meeting);
  const frozen = async (one) => {
    const seen = ok(await link("GET", "", one));
    assert.deepEqual([seen.title, seen.canReschedule, seen.canCancel], ["Intro call", false, false]);
    assert.deepEqual(ok(await link("GET", "/slots", one)).slots, []);
    refused(await move(one, at(3, 12)), 409, "BOOKING_CLOSED");
    refused(await link("POST", "/cancel", one), 409, "BOOKING_CLOSED");
    await unchanged(one);
  };
  t.beforeEach(clearLimits);

  await t.test("AC-CAL-012 BR-CAL-010 a locked workspace takes no bookings, and its visitors' links show the meeting and change nothing", async () => {
    const one = await shop();
    assert.equal((await show(one.page)).open, true);
    await billing.lock(one.id);
    await clearLimits();
    await closedPage(one);
    await frozen(one);
    const save = await send("PUT", `${W}/booking-pages`, { ids: { workspaceId: one.id }, as: one.rae, body: { slug: "rae", active: false, meetingTypes: [intro], expectedVersion: one.page.version } });
    refused(save, 402, "WORKSPACE_LOCKED");
    await billing.pay(one.id);
    await clearLimits();
    assert.equal((await show(one.page)).open, true);
    assert.equal((await link("POST", "/cancel", one)).status, 204, "it works again once it is paid");
  });

  await t.test("AC-CAL-012 a suspended workspace takes no bookings either", async () => {
    const one = await shop();
    await suspend(admin, one.id);
    await closedPage(one);
    await frozen(one);
    await reactivate(admin, one.id);
    assert.equal((await show(one.page)).open, true);
  });

  await t.test("AC-CAL-012 a page that was closed takes no bookings; a booking made before can be canceled, not moved", async () => {
    const one = await shop();
    await savePage(one.id, one.rae, { slug: "rae", active: false, expectedVersion: one.page.version, meetingTypes: [{ ...intro, id: one.page.types[0].id }] });
    await closedPage(one);
    const seen = ok(await link("GET", "", one));
    assert.deepEqual([seen.canReschedule, seen.canCancel], [false, true]);
    assert.deepEqual(ok(await link("GET", "/slots", one)).slots, []);
    refused(await move(one, at(3, 12)), 409, "BOOKING_CLOSED");
    await unchanged(one);
    assert.equal((await link("POST", "/cancel", one)).status, 204);
  });

  await t.test("AC-CAL-012 BR-CAL-010 nobody takes the bookings of a member who was deactivated, and their meeting can be canceled", async () => {
    const one = await shop();
    const { version } = await calendar.one("select version from workspace_memberships where id = $1", [one.raeId]);
    ok(await send("PATCH", `${W}/memberships/{membershipId}`, { ids: { workspaceId: one.id, membershipId: one.raeId }, as: olga, body: { status: "DEACTIVATED", expectedVersion: version } }));
    await closedPage(one);
    assert.equal(ok(await link("GET", "", one)).canReschedule, false);
    refused(await move(one, at(3, 12)), 409, "BOOKING_CLOSED");
    assert.equal((await link("POST", "/cancel", one)).status, 204);
  });

  await t.test("AC-CAL-012 a team's page goes on without the member who left, and closes when nobody is left", async () => {
    const one = await shop();
    await setHours(one.id, olga);
    const [{ id: olgaId }] = await calendar.rows("select id from workspace_memberships where workspace_id = $1 and user_id = $2", [one.id, olga.id]);
    const sales = await team(one.id, "Sales", [[one.raeId], [olgaId]]);
    const page = await savePage(one.id, olga, { slug: "sales", teamId: sales });
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [one.raeId]);
    for (const hour of [13, 14]) ok(await book(page, form(page, at(3, hour))), 201);
    assert.equal(await count("select count(*) from meetings where booking_page_id = $1 and organizer_membership_id = $2", [page.id, olgaId]), 2);
    await admin.query("delete from team_members where team_id = $1", [sales]);
    await clearLimits();
    assert.equal((await show(page)).open, false);
    refused(await book(page, form(page, at(3, 15))), 409, "BOOKING_CLOSED");
  });

  await t.test("TC-CAL-004 BR-CAL-006 a deleted team's page is gone for visitors, and its meetings stay", async () => {
    const one = await shop();
    const sales = await team(one.id, "Sales", [[one.raeId]]);
    const page = await savePage(one.id, olga, { slug: "sales", teamId: sales });
    ok(await book(page, form(page, at(4, 13))), 201);
    assert.ok((await send("DELETE", `${W}/teams/{teamId}`, { ids: { workspaceId: one.id, teamId: sales }, as: olga })).status < 300);
    assert.equal((await send("GET", PAGE, { ids: page.ids })).status, 404);
    const meeting = await calendar.one("select workspace_id, booking_page_id, status from meetings where workspace_id = $1 and starts_at = $2", [one.id, at(4, 13)]);
    assert.deepEqual(meeting, { workspace_id: one.id, booking_page_id: null, status: "SCHEDULED" });
  });

  await t.test("AC-CAL-012 a workspace that is being erased does not answer at all, nor does an unknown address", async () => {
    const one = await shop();
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '1 day' where id = $1", [one.id]);
    const hidden = { error: { code: "NOT_FOUND", message: "Not found." } };
    const bare = ({ status, body }) => ({ status, body: { error: { code: body.error.code, message: body.error.message } } });
    for (const answer of [await send("GET", PAGE, { ids: one.page.ids }), await send("GET", LINK, { ids: { token: one.token } }), await send("GET", PAGE, { ids: { workspaceSlug: "nobody", pageSlug: "here" } }), await send("GET", LINK, { ids: { token: randomBytes(32).toString("base64url") } })]) {
      assert.deepEqual(bare(answer), { status: 404, body: hidden });
    }
  });
});
