import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EventRefused } from "../dist/calendar/providers.js";
import { CalendarSync } from "../dist/calendar/sync.js";
import { SyncStore } from "../dist/calendar/sync-store.js";
import { GrantRefused, ProviderUnavailable } from "../dist/integrations/public.js";
import { JobQueues, WorkerRuntime } from "../dist/platform/public.js";
import { DAY, MINUTE, W, at, intro, startCalendar, until as eventually } from "./calendar-stack.mjs";
import { PROVIDER, PUSH_SECRET, fakeCalendar } from "./fake-calendar.mjs";
import { reactivate, suspend } from "./stack.mjs";

// Two changes shortly after each other can meet, and then the second sync waits half a minute for its turn.
const until = (what, check) => eventually(what, check, 90_000);
const LINKS = `${W}/calendar-connections`;

// TC-CAL-003 through the API, the queue and a fake provider: linking, writing, busy times, failures and the end.
test("TC-CAL-003 linked calendars", async (t) => {
  const { TestRoot, account, revoked } = fakeCalendar();
  const calendar = await startCalendar(t, "folio_calendar_links_test", { root: TestRoot });
  const { app, base, admin, user, workspace, count, send, ok, refused, rows, one, setHours, savePage, form, book, slots, clearLimits } = calendar;
  // The worker's own process knows no fake provider, so its work is done here.
  await app.get(WorkerRuntime).start({ relayIntervalMs: 50, retryBaseMs: 50 });
  const people = {};
  for (const name of ["Olga", "Rae", "Otto", "Gil", "Otis"]) people[name] = await user(name);
  const { Olga, Rae, Otto, Gil, Otis } = people;
  const { id, memberships } = await workspace("Fernhill", [
    { user: Olga, role: "OWNER" }, { user: Rae, role: "REP" }, { user: Otto, role: "REP" }, { user: Gil, role: "REP" },
  ]);
  const [, rae, otto, gil] = memberships;
  const other = await workspace("Harbour", [{ user: Otis, role: "OWNER" }]);
  t.beforeEach(clearLimits);

  const connect = (as, provider = PROVIDER, workspaceId = id) => send("POST", `${LINKS}/connect`, { ids: { workspaceId }, as, body: { provider } });
  const callback = async (as, started, code) => {
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    const answer = await fetch(`${base}/api/v1/oauth/${PROVIDER}/callback?${new URLSearchParams({ state, ...code })}`, { redirect: "manual", headers: { Cookie: as.cookie } });
    return new URL(answer.headers.get("location"), base);
  };
  const list = async (as, workspaceId = id) => ok(await send("GET", LINKS, { ids: { workspaceId }, as }));
  const link = async (as, code) => {
    await callback(as, ok(await connect(as)), { code });
    return (await list(as)).find(({ address }) => address === `${code}@calendar.test`);
  };
  const act = (as, action, linkId, expectedVersion, workspaceId = id) => send("POST", `${LINKS}/{connectionId}/${action}`, { ids: { workspaceId, connectionId: linkId }, as, body: { expectedVersion } });
  const fields = (change = {}) => ({ title: "Review", startsAt: at(3, 9).toISOString(), endsAt: at(3, 10).toISOString(), timeZone: "UTC", ...change });
  const schedule = async (as, change) => ok(await send("POST", `${W}/meetings`, { ids: { workspaceId: id }, as, body: fields(change) }), 201);
  const change = async (as, meeting, changed) => ok(await send("PATCH", `${W}/meetings/{meetingId}`, { ids: { workspaceId: id, meetingId: meeting.id }, as, body: { expectedVersion: meeting.version, ...changed } }));
  const cancel = async (as, meeting) => ok(await send("POST", `${W}/meetings/{meetingId}/outcome`, { ids: { workspaceId: id, meetingId: meeting.id }, as, body: { expectedVersion: meeting.version, outcome: "CANCELED" } }));
  const shown = (code) => [...account(code).events.values()].map(({ title }) => title).sort();
  const blocks = async (linkId) => (await rows("select starts_at, ends_at from busy_blocks where link_id = $1 order by starts_at", [linkId])).map((row) => [row.starts_at.toISOString(), row.ends_at.toISOString()]);
  const span = (from, to) => ({ startsAt: from, endsAt: to });
  const iso = (...times) => times.map((time) => time.toISOString());
  const row = (linkId) => one("select * from calendar_links where id = $1", [linkId]);
  const jobs = async (linkId) => {
    const queue = app.get(JobQueues).queue("jobs");
    const found = await Promise.all([`calendar-sync-${linkId}`, `calendar-sync-${linkId}-next`].map((jobId) => queue.getJob(jobId)));
    return Promise.all(found.filter(Boolean).map(async (job) => ({ job, state: await job.getState() })));
  };
  /** Waits for the syncs asked for, those that wait for a later time aside. */
  const idle = (linkId) => until("no sync runs", async () => (await jobs(linkId)).every(({ job, state }) => ["completed", "failed"].includes(state) || (state === "delayed" && job.opts.delay > 10_000)));
  const sync = async (linkId, workspaceId = id) => {
    await idle(linkId);
    await app.get(CalendarSync).sync({ workspaceId, linkId });
  };

  await t.test("AC-CAL-006 a member links their calendar; the offered providers are those with credentials", async () => {
    const answer = await send("GET", LINKS, { ids: { workspaceId: id }, as: Rae });
    assert.deepEqual([ok(answer), answer.body.providers], [[], [{ code: PROVIDER, name: "Fake Calendar" }]]);
    for (const provider of ["google-calendar", "nobody"]) refused(await connect(Rae, provider), 400, "PROVIDER_NOT_AVAILABLE");
    refused(await connect(Rae, ""), 400, "INVALID_INPUT");
    assert.equal((await connect(Otis)).status, 404);

    const meeting = await schedule(Rae, { title: "Already planned", notes: "Margin 40%" });
    const back = await callback(Rae, ok(await connect(Rae)), { code: "rae" });
    assert.equal(back.pathname, `/w/${id}/calendar`);
    const connectionId = back.searchParams.get("connected");
    const [linked] = await list(Rae);
    assert.deepEqual([linked.provider, linked.providerName, linked.address], [PROVIDER, "Fake Calendar", "rae@calendar.test"]);
    const stored = await row(linked.id);
    assert.deepEqual([stored.connection_id, stored.membership_id, stored.workspace_id], [connectionId, rae, id]);

    await until("the calendar holds the meeting", () => account("rae").events.size === 1);
    await until("the link is in step", async () => (await list(Rae))[0].health === "OK");
    const [event] = account("rae").events.values();
    // Nothing else is in it: no notes, no customer, no people.
    assert.deepEqual({ ...event, key: undefined }, { key: undefined, title: "Already planned", startsAt: at(3, 9), endsAt: at(3, 10), location: null, url: event.url });
    assert.ok(event.url.endsWith(`/w/${id}/calendar?meeting=${meeting.id}`));
    await cancel(Rae, meeting);
    await until("the event is gone", () => account("rae").events.size === 0);
  });

  await t.test("AC-CAL-006 a consent that was denied, used twice or answered by someone else links nothing", async () => {
    const before = await count("select count(*) from calendar_links");
    const denied = await callback(Otto, ok(await connect(Otto)), { error: "access_denied" });
    assert.deepEqual([denied.pathname, denied.searchParams.get("error")], [`/w/${id}/calendar`, "OAUTH_DENIED"]);
    const started = ok(await connect(Otto));
    assert.equal((await callback(Gil, started, { code: "gil" })).searchParams.get("error"), "OAUTH_STATE_INVALID");
    assert.equal((await callback(Otto, started, { code: "otto" })).searchParams.get("error"), "OAUTH_STATE_INVALID", "the state was spent");
    assert.equal((await callback(Otto, ok(await connect(Otto)), { code: "rae" })).searchParams.get("error"), "EXTERNAL_ACCOUNT_IN_USE");
    assert.equal(await count("select count(*) from calendar_links"), before);
  });

  await t.test("AC-CAL-006 a change, a cancellation and an attendee who comes or goes reach the calendars of those who attend", async () => {
    const ottos = await link(Otto, "otto");
    const meeting = await schedule(Rae, { title: "Plan", attendeeMembershipIds: [rae] });
    await until("Rae's calendar holds it", () => shown("rae").includes("Plan"));
    await idle(ottos.id);
    assert.deepEqual(shown("otto"), []);
    const both = await change(Rae, meeting, { attendeeMembershipIds: [rae, otto], startsAt: at(3, 14).toISOString(), endsAt: at(3, 15).toISOString(), location: "Room 2" });
    await until("Otto's calendar holds it", () => shown("otto").includes("Plan"));
    await until("Rae's event moved", () => [...account("rae").events.values()][0].startsAt.getTime() === at(3, 14).getTime());
    assert.deepEqual([...account("rae").events.values()].map(({ location }) => location), ["Room 2"]);
    assert.equal(account("rae").events.size, 1, "changed, not written a second time");
    const renamed = await change(Otto, both, { attendeeMembershipIds: [rae], title: "Plan B" });
    await until("Otto's event is gone", () => account("otto").events.size === 0);
    await until("Rae's has the new title", () => shown("rae").includes("Plan B"));
    await cancel(Rae, renamed);
    await until("Rae's event is gone", () => account("rae").events.size === 0);
    // Folio forgets an event just after the provider has removed it.
    await until("Folio keeps no trace of either event", async () => (await count("select count(*) from calendar_events")) === 0);
  });

  await t.test("AC-CAL-006 only busy starts and ends are stored, joined, for 91 days, without Folio's own events; only their member sees them", async () => {
    const [{ id: linkId }] = await list(Rae);
    const now = Date.now();
    account("rae").busy = [
      { ...span(at(10, 9), at(10, 10)), title: "Dentist", attendees: ["doctor@clinic.test"] },
      span(at(10, 9, 30), at(10, 11)), span(at(10, 11), at(10, 11, 30)), span(at(12, 8), at(12, 9)),
      span(new Date(now - 2 * DAY), new Date(now - DAY)), span(at(75, 9), at(75, 10)), span(at(93, 9), at(93, 10)), span(at(11, 9), at(11, 9)),
    ];
    await schedule(Rae, { title: "Own", startsAt: at(14, 9).toISOString(), endsAt: at(14, 10).toISOString() });
    const expected = [iso(at(10, 9), at(10, 11, 30)), iso(at(12, 8), at(12, 9)), iso(at(75, 9), at(75, 10))];
    await until("the busy times are stored", async () => (await blocks(linkId)).length === 3);
    assert.deepEqual(await blocks(linkId), expected);
    const { from, to } = account("rae").range;
    assert.equal(to - from, 91 * DAY, "the 90 days a booking page may offer, and one more");
    const columns = (await rows("select column_name from information_schema.columns where table_name = 'busy_blocks'")).map(({ column_name }) => column_name).sort();
    assert.deepEqual(columns, ["ends_at", "link_id", "membership_id", "starts_at", "workspace_id"], "there is no place for a title");

    const ask = async (as, memberIds) => (await send("GET", `${W}/meetings`, { ids: { workspaceId: id }, as, query: `?${new URLSearchParams({ from: at(10, 0).toISOString(), to: at(13, 0).toISOString(), ...(memberIds ? { memberIds } : {}) })}` })).body.busy;
    assert.deepEqual(await ask(Rae), expected.slice(0, 2).map(([startsAt, endsAt]) => ({ membershipId: rae, startsAt, endsAt })));
    for (const as of [Olga, Otto]) assert.deepEqual(await ask(as, rae), [], as.name);
    // The next read replaces them.
    account("rae").busy = [span(at(13, 8), at(13, 9))];
    await sync(linkId);
    assert.deepEqual(await blocks(linkId), [iso(at(13, 8), at(13, 9))]);
  });

  await t.test("AC-CAL-007 BR-CAL-005 what a linked calendar holds on the last days a page may offer is not offered, and is once it is gone", async () => {
    const [{ id: linkId }] = await list(Rae);
    const mine = account("rae").busy;
    await setHours(id, Rae);
    await setHours(id, Otto);
    const meetingTypes = [{ ...intro, horizonDays: 90 }];
    const page = await savePage(id, Rae, { slug: "rae", meetingTypes });
    const ottos = await savePage(id, Otto, { slug: "otto", meetingTypes });
    refused(await send("PUT", `${W}/booking-pages`, { ids: { workspaceId: id }, as: Gil, body: { slug: "gil", active: true, meetingTypes: [{ ...intro, horizonDays: 91 }] } }), 400, "INVALID_INPUT");

    // The days just before and after the 60 that were known once, one between, and the last whole day.
    const days = [59, 60, 61, 75, 89];
    account("rae").busy = days.map((day) => span(at(day, 9), at(day, 10)));
    await sync(linkId);
    const clock = async (of, day) => (await slots(of, at(day, 0))).filter((slot) => slot < at(day + 1, 0).toISOString()).map((slot) => slot.slice(11, 16)).slice(0, 5);
    for (const day of days) {
      assert.deepEqual(await clock(page, day), ["08:00", "08:30", "10:00", "10:30", "11:00"], `day ${day}`);
      assert.deepEqual(await clock(ottos, day), ["08:00", "08:30", "09:00", "09:30", "10:00"], "a colleague's page is free then");
    }
    refused(await book(page, form(page, at(75, 9, 30))), 409, "SLOT_TAKEN");

    account("rae").busy = mine;
    await sync(linkId);
    ok(await book(page, form(page, at(75, 9, 30))), 201);
  });

  await t.test("AC-CAL-006 a colleague, an owner and another workspace get 404 for somebody's calendar", async () => {
    const [raes] = await list(Rae);
    for (const as of [Olga, Otto]) {
      assert.ok(!(await list(as)).some((one) => one.id === raes.id));
      for (const action of ["disconnect", "reauthorize"]) refused(await act(as, action, raes.id, raes.version), 404, "NOT_FOUND");
    }
    refused(await act(Otis, "disconnect", raes.id, raes.version, other.id), 404, "NOT_FOUND");
    assert.deepEqual(await list(Otis, other.id), []);
    refused(await act(Rae, "disconnect", raes.id, raes.version + 1), 409, "VERSION_CONFLICT");
    refused(await act(Rae, "disconnect", raes.id, 0), 400, "INVALID_INPUT");
    assert.equal((await row(raes.id)).status, "ACTIVE");
  });

  await t.test("AC-CAL-014 with the provider away the meeting is saved, the sync is tried again later, and the link says so", async () => {
    const [raes] = await list(Rae);
    await idle(raes.id);
    const kept = await blocks(raes.id);
    const before = shown("rae");
    account("rae").refuse = () => { throw new ProviderUnavailable("Away."); };
    const meeting = await schedule(Rae, { title: "Saved anyway", startsAt: at(5, 9).toISOString(), endsAt: at(5, 10).toISOString() });
    await until("the link is delayed", async () => (await list(Rae))[0].health === "DELAYED");
    assert.deepEqual([(await list(Rae))[0].lastErrorCode, await blocks(raes.id), shown("rae")], ["PROVIDER_UNAVAILABLE", kept, before]);
    const waits = async () => (await until("the next try waits", async () => (await jobs(raes.id)).filter(({ state }) => state === "delayed").length === 1 && (await jobs(raes.id)).filter(({ state }) => state === "delayed")))[0].job;
    const first = await waits();
    assert.ok(Math.abs(first.opts.delay - MINUTE) < 5_000, `${first.opts.delay}`);
    await first.promote();
    await until("it failed twice", async () => (await row(raes.id)).failures === 2);
    const second = await waits();
    assert.ok(Math.abs(second.opts.delay - 2 * MINUTE) < 5_000, `${second.opts.delay}`);

    account("rae").refuse = () => {};
    await second.promote();
    await until("the meeting arrives", () => shown("rae").includes("Saved anyway"));
    await until("the link is well", async () => (await list(Rae))[0].health === "OK");
    assert.deepEqual([(await list(Rae))[0].lastErrorCode, (await row(raes.id)).failures], [null, 0]);
    await cancel(Rae, meeting);
  });

  await t.test("AC-CAL-014 an answer that is lost after the event was written makes no second event", async () => {
    const [raes] = await list(Rae);
    await idle(raes.id);
    const mine = account("rae");
    mine.afterWrite = () => { mine.afterWrite = undefined; throw new ProviderUnavailable("The answer was lost."); };
    const meeting = await schedule(Rae, { title: "Once", startsAt: at(6, 9).toISOString(), endsAt: at(6, 10).toISOString() });
    await until("the failure is known", async () => (await row(raes.id)).failures === 1);
    await sync(raes.id);
    assert.equal(shown("rae").filter((title) => title === "Once").length, 1);
    await cancel(Rae, meeting);
    await until("it is gone", () => !shown("rae").includes("Once"));
  });

  await t.test("AC-CAL-014 a refused event holds up no other, and is tried again once the meeting changed", async () => {
    const [raes] = await list(Rae);
    await idle(raes.id);
    let refusals = 0;
    account("rae").refuse = (what) => { if (what === "write" && refusals++ === 0) throw new EventRefused(); };
    const meeting = await schedule(Rae, { title: "Odd", startsAt: at(7, 9).toISOString(), endsAt: at(7, 10).toISOString() });
    await until("the link names it", async () => (await list(Rae))[0].lastErrorCode === "EVENT_REFUSED");
    assert.equal((await list(Rae))[0].health, "OK");
    const second = await schedule(Rae, { title: "Even", startsAt: at(7, 11).toISOString(), endsAt: at(7, 12).toISOString() });
    await until("the other one arrives", () => shown("rae").includes("Even"));
    await idle(raes.id);
    assert.ok(!shown("rae").includes("Odd"));
    await change(Rae, meeting, { title: "Odd no more" });
    await until("it arrives", () => shown("rae").includes("Odd no more"));
    await until("the warning is gone", async () => (await list(Rae))[0].lastErrorCode === null);
    account("rae").refuse = () => {};
    await cancel(Rae, second);
  });

  await t.test("AC-CAL-006 Folio wins: an event deleted there comes back with the next change, and so does the whole calendar", async () => {
    const [raes] = await list(Rae);
    await idle(raes.id);
    const meeting = await schedule(Rae, { title: "Deleted there", startsAt: at(8, 9).toISOString(), endsAt: at(8, 10).toISOString() });
    await until("it arrives", () => shown("rae").includes("Deleted there"));
    await idle(raes.id);
    const mine = account("rae");
    for (const [key, event] of mine.events) if (event.title === "Deleted there") mine.events.delete(key);
    const changed = await change(Rae, meeting, { title: "Back again" });
    await until("it is back", () => shown("rae").includes("Back again"));
    await idle(raes.id);
    const all = shown("rae");
    mine.events.clear();
    mine.calendarId = null;
    await change(Rae, changed, { title: "Back with all" });
    await until("everything is back", () => shown("rae").length === all.length);
    assert.deepEqual(shown("rae"), all.map((title) => (title === "Back again" ? "Back with all" : title)).sort());
    assert.equal(mine.made, 2);
  });

  await t.test("AC-CAL-006 a provider's notice has the calendar read again; a forged one is refused", async () => {
    const [raes] = await list(Rae);
    await idle(raes.id);
    account("rae").busy = [span(at(20, 8), at(20, 9))];
    const notice = (secret, number) => fetch(`${base}/hooks/p/${PROVIDER}`, { method: "POST", headers: { "Content-Type": "application/json", "x-calendar-secret": secret }, body: JSON.stringify([{ account: "rae", id: `notice-${number}` }]) });
    const reads = account("rae").calls.length;
    assert.ok((await notice("wrong", 1)).status >= 400);
    assert.equal(await count("select count(*) from webhook_deliveries"), 0);
    assert.equal(account("rae").calls.length, reads);
    assert.ok((await notice(PUSH_SECRET, 2)).ok);
    await until("the new busy time is stored", async () => JSON.stringify(await blocks(raes.id)) === JSON.stringify([iso(at(20, 8), at(20, 9))]));
  });

  await t.test("AC-CAL-014 access that ended at the provider is asked for again, for the same account only", async () => {
    const [raes] = await list(Rae);
    await idle(raes.id);
    account("rae").refuse = () => { throw new GrantRefused("Ended."); };
    await sync(raes.id);
    const [ended] = await list(Rae);
    assert.deepEqual([ended.health, ended.lastErrorCode], ["NEEDS_REAUTH", "GRANT_REFUSED"]);
    const calls = account("rae").calls.length;
    await sync(raes.id);
    assert.equal(account("rae").calls.length, calls, "it is left alone until then");
    account("rae").refuse = () => {};
    assert.ok((await callback(Rae, ok(await act(Rae, "reauthorize", raes.id, ended.version)), { code: "someone" })).searchParams.get("error"));
    assert.equal((await list(Rae))[0].health, "NEEDS_REAUTH");
    await callback(Rae, ok(await act(Rae, "reauthorize", raes.id, ended.version)), { code: "rae" });
    await until("the link is well", async () => (await list(Rae))[0].health === "OK");
    assert.equal((await list(Rae))[0].id, raes.id);
  });

  await t.test("AC-CAL-006 a suspended workspace's calendars rest, and two syncs of one calendar never run at once", async () => {
    const [raes] = await list(Rae);
    await idle(raes.id);
    await suspend(admin, id);
    const calls = account("rae").calls.length;
    await app.get(CalendarSync).sync({ workspaceId: id, linkId: raes.id });
    assert.equal(account("rae").calls.length, calls);
    await reactivate(admin, id);
    const [won, lost] = (await Promise.allSettled([1, 2].map(() => app.get(CalendarSync).sync({ workspaceId: id, linkId: raes.id })))).sort((a, b) => a.status.localeCompare(b.status));
    assert.deepEqual([won.status, lost.status, lost.reason?.seconds], ["fulfilled", "rejected", 30]);
    // The poll covers every linked calendar, and none of another workspace's request reaches this one.
    await app.get(CalendarSync).sync({ workspaceId: other.id, linkId: raes.id });
    const reads = () => ["rae", "otto"].map((code) => account(code).calls.filter((what) => what === "busy").length);
    const [raesReads, ottosReads] = reads();
    await app.get(CalendarSync).poll();
    await until("both were read", () => reads()[0] > raesReads && reads()[1] > ottosReads);
  });

  await t.test("AC-CAL-006 after the disconnect nothing is read, written or kept; the same account takes up its events", async () => {
    const [raes] = await list(Rae);
    await idle(raes.id);
    assert.ok((await blocks(raes.id)).length > 0);
    const events = shown("rae");
    assert.ok(events.length > 0);
    assert.deepEqual(ok(await act(Rae, "disconnect", raes.id, raes.version)), []);
    assert.deepEqual([await blocks(raes.id), (await row(raes.id)).status], [[], "DISCONNECTED"]);
    await until("the grant was given back", () => revoked.includes("access-rae"));
    refused(await act(Rae, "disconnect", raes.id, raes.version + 1), 404, "NOT_FOUND");
    refused(await act(Rae, "reauthorize", raes.id, raes.version + 1), 404, "NOT_FOUND");
    const calls = account("rae").calls.length;
    const meeting = await schedule(Rae, { title: "Without a calendar", startsAt: at(9, 9).toISOString(), endsAt: at(9, 10).toISOString() });
    await app.get(CalendarSync).poll();
    await sync(raes.id);
    assert.deepEqual([account("rae").calls.length, await blocks(raes.id), shown("rae")], [calls, [], events]);

    const again = await link(Rae, "rae");
    assert.equal(again.id, raes.id);
    await until("what was missed arrives", () => shown("rae").includes("Without a calendar"));
    assert.deepEqual(shown("rae"), [...events, "Without a calendar"].sort(), "and nothing twice");
    assert.equal(await count("select count(*) from calendar_links where membership_id = $1", [rae]), 1);
    await cancel(Rae, meeting);
  });

  await t.test("AC-CAL-006 a disconnect while the busy times are being read keeps none of them", async () => {
    const [raes] = await list(Rae);
    await idle(raes.id);
    let proceed;
    const held = new Promise((resolve) => { proceed = resolve; });
    let reading = false;
    const wait = app.get(SyncStore).saveBusy;
    app.get(SyncStore).saveBusy = async function (...given) { reading = true; await held; return wait.apply(this, given); };
    try {
      const running = app.get(CalendarSync).sync({ workspaceId: id, linkId: raes.id });
      await until("the times were read", () => reading);
      ok(await act(Rae, "disconnect", raes.id, (await list(Rae))[0].version));
      proceed();
      await running;
    } finally {
      proceed();
      delete app.get(SyncStore).saveBusy;
    }
    assert.deepEqual(await blocks(raes.id), []);
    assert.equal((await row(raes.id)).status, "DISCONNECTED");
  });

  await t.test("AC-CAL-006 a member who leaves takes their calendar with them", async () => {
    account("gil").busy = [span(at(10, 9), at(10, 10))];
    const gils = await link(Gil, "gil");
    await until("the busy time is stored", async () => (await blocks(gils.id)).length === 1);
    const member = await one("select version from workspace_memberships where id = $1", [gil]);
    ok(await send("PATCH", `${W}/memberships/{membershipId}`, { ids: { workspaceId: id, membershipId: gil }, as: Olga, body: { expectedVersion: member.version, status: "DEACTIVATED" } }));
    await until("the link ended", async () => (await row(gils.id)).status === "DISCONNECTED");
    assert.deepEqual(await blocks(gils.id), []);
  });

  await t.test("TC-CAL-003 BR-CAL-005 the daily cleanup removes only busy times that passed", async () => {
    const ottos = (await list(Otto))[0];
    await idle(ottos.id);
    await admin.query("delete from busy_blocks");
    for (const [from, to] of [[-3, -2], [-1, 1], [1, 2]]) {
      await admin.query("insert into busy_blocks (workspace_id, link_id, membership_id, starts_at, ends_at) values ($1, $2, $3, now() + make_interval(hours => $4), now() + make_interval(hours => $5))", [id, ottos.id, otto, from, to]);
    }
    assert.equal(await app.get(SyncStore).purge(100), 1);
    assert.equal(await app.get(SyncStore).purge(100), 0);
    assert.equal((await blocks(ottos.id)).length, 2);
  });
});
