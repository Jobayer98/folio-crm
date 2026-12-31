import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { CalendarAdapters, CalendarMissing, EventMissing, EventRefused } from "../dist/calendar/providers.js";
import { pushStep } from "../dist/calendar/sync-rules.js";
import { CalendarSync, outsideEvent } from "../dist/calendar/sync.js";
import { GrantRefused, ProviderThrottled, ProviderUnavailable, deliveryReceived } from "../dist/integrations/public.js";
import { Participants, RunLater, apiError } from "../dist/platform/public.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const request = { workspaceId: "w-1", linkId: "link-1" };
const planned = (id, changes = {}) => ({ id, workspaceId: "w-1", title: `Meeting ${id}`, startsAt: new Date(Date.now() + HOUR), endsAt: new Date(Date.now() + 2 * HOUR), location: null, notes: "Ask about the merger", status: "SCHEDULED", version: 1, attends: true, ...changes });

/** The sync with a store in memory that keeps the rules of the real one, a provider that keeps events, and a recording queue. */
function setUp({ meetings = [], provider = {}, held = false, on = () => true, status = "ACTIVE", token = async () => "token", link: fields = {}, queueDown = false, queueHangs = false } = {}) {
  const link = { id: "link-1", workspaceId: "w-1", membershipId: "m-1", connectionId: "c-1", provider: "fake-calendar", status: "ACTIVE", externalCalendarId: null, watchExpiresAt: null, failures: 0, ...fields };
  const all = new Map(meetings.map((meeting) => [meeting.id, meeting]));
  const rows = new Map();
  const outside = new Map();
  const calls = [];
  const state = { link, all, rows, outside, calls, saved: null, errors: [], health: [], refused: 0, queued: [], after: [], completed: [], active: new Set() };
  const step = (id) => pushStep(all.get(id), all.get(id).attends, rows.get(id) ?? null, new Date());
  let made = 0;
  const store = {
    active: async () => [{ id: "link-1", workspaceId: "w-1" }, { id: "link-2", workspaceId: "w-2" }],
    linksOf: async (_tx, _workspaceId, members) => (members.includes("m-1") ? [{ id: "link-1" }] : []),
    linkOf: async (_tx, _workspaceId, connectionId) => (connectionId === "c-1" ? { id: "link-1", status: link.status } : undefined),
    load: async () => (link.status === "ACTIVE" ? { link: { ...link }, connection: status && { status, externalAccountId: "acct" }, timeZone: "UTC" } : undefined),
    due: async () => [...all.keys()].filter((id) => step(id) !== "none").slice(0, 20),
    plan: async (_link, id) => {
      if (link.status !== "ACTIVE") return undefined;
      const next = step(id);
      if (next === "create" && !rows.has(id)) rows.set(id, { id: `row-${++made}`, meetingId: id, externalId: null, meetingVersion: 0 });
      return { step: next, meeting: all.get(id), row: rows.get(id) && { ...rows.get(id) } };
    },
    forget: async (row) => rows.delete(row.meetingId) || true,
    mark: async (row, values) => Boolean(Object.assign(rows.get(row.meetingId), values)),
    refused: async (row, meetingVersion) => Boolean(Object.assign(rows.get(row.meetingId), { id: `row-${++made}`, externalId: null, meetingVersion })),
    change: async (_link, values) => Object.assign(link, values),
    calendarGone: async () => {
      rows.clear();
      link.externalCalendarId = null;
    },
    saveBusy: async (_link, window, spans) => {
      if (link.status !== "ACTIVE") return;
      state.saved = { window, spans };
      link.failures = 0;
    },
    failed: async (_link, code) => {
      state.errors.push(code);
      link.failures += 1;
      return link.failures;
    },
    purge: async () => 0,
  };
  const adapter = {
    createCalendar: async () => {
      calls.push("calendar");
      return `cal-${calls.filter((call) => call === "calendar").length}`;
    },
    write: async (_token, calendarId, event, externalId) => {
      calls.push(`write ${calendarId} ${event.key} ${externalId}`);
      outside.set(externalId ?? `x-${event.key}`, event);
      return externalId ?? `x-${event.key}`;
    },
    remove: async (_token, _calendarId, externalId) => {
      calls.push(`remove ${externalId}`);
      outside.delete(externalId);
    },
    busy: async () => {
      calls.push("busy");
      return [];
    },
    ...provider,
  };
  const participants = new Participants();
  participants.register(CalendarAdapters, { name: "fake-calendar", impl: adapter });
  participants.freeze();
  const locks = new Map();
  const redis = {
    client: {
      set: async (key, value) => {
        if (locks.has(key)) return null;
        locks.set(key, value);
        return "OK";
      },
      eval: async (_script, _keys, key, value) => (locks.get(key) === value ? Number(locks.delete(key)) : 0),
    },
  };
  const queues = {
    restore: async (job) => {
      if (queueHangs) await new Promise(() => {});
      if (queueDown) throw new Error("redis is away");
      if (state.active.has(job.jobId)) return false;
      state.queued.push(job);
      return true;
    },
  };
  const deliveries = { registerConsumer() {}, completeDelivery: async (_tx, id, outcome) => state.completed.push([id, outcome.status]) };
  const health = { recordSuccess: async () => state.health.push("ok"), recordFailure: async (_w, _c, code) => state.health.push(code) };
  const handlers = {
    register: (handler) => {
      state.notice = handler;
    },
  };
  const jobs = {
    handle() {},
    every: (task) => {
      state.poll = task;
    },
  };
  const tokens = {
    access: token,
    refused: async () => {
      state.refused += 1;
    },
  };
  const sync = new CalendarSync({ afterCommit: (work) => state.after.push(work) }, store, participants, jobs, queues, redis, handlers, deliveries, tokens, health, { isOn: async () => on() }, { isHeld: async () => held }, { register() {} });
  sync.onModuleInit();
  return { sync, state, locks, adapter };
}
const waits = (state) => state.queued.map(({ runAt }) => Math.round((runAt - Date.now()) / MINUTE));

test("TC-CAL-003 AC-CAL-006 a member's meetings reach the linked calendar, and a second sync writes nothing", async () => {
  const { sync, state } = setUp({ meetings: [planned("a"), planned("b")] });
  await sync.sync(request);
  assert.equal(state.link.externalCalendarId, "cal-1");
  assert.deepEqual([...state.outside.values()].map(({ title }) => title), ["Meeting a", "Meeting b"]);
  assert.ok(state.saved, "the busy times were stored");
  assert.deepEqual(state.health, ["ok"]);
  assert.equal(state.queued.length, 0);
  state.calls.length = 0;
  await sync.sync(request);
  assert.deepEqual(state.calls, ["busy"]);
});

test("TC-CAL-003 AC-CAL-006 the outside event says what, when and where, and nothing of the customer", () => {
  const event = outsideEvent({ id: "row" }, planned("a", { contactId: "contact", leadId: "lead" }));
  assert.deepEqual(Object.keys(event).sort(), ["endsAt", "key", "location", "startsAt", "title", "url"]);
  assert.ok(!JSON.stringify(event).includes("merger"));
  assert.match(event.url, /\/w\/w-1\/calendar\?meeting=a$/);
});

test("TC-CAL-003 AC-CAL-006 a changed meeting changes its event, and a canceled or left one goes", async () => {
  const { sync, state } = setUp({ meetings: [planned("a"), planned("b"), planned("c")] });
  await sync.sync(request);
  Object.assign(state.all.get("a"), { title: "Moved", version: 2 });
  Object.assign(state.all.get("b"), { status: "CANCELED", version: 2 });
  Object.assign(state.all.get("c"), { attends: false });
  await sync.sync(request);
  assert.deepEqual([...state.outside.values()].map(({ title }) => title), ["Moved"]);
  assert.deepEqual([...state.rows.keys()], ["a"]);
});

test("TC-CAL-003 AC-CAL-014 while the provider is down the sync tries again, later each time, and then catches up", async () => {
  let down = true;
  const { sync, state, adapter } = setUp({ meetings: [planned("a")] });
  const { write } = adapter;
  adapter.write = async (...args) => {
    if (down) throw new ProviderUnavailable("down");
    return write(...args);
  };
  for (let attempt = 0; attempt < 3; attempt += 1) await sync.sync(request);
  assert.deepEqual(waits(state), [1, 2, 4]);
  assert.deepEqual(state.errors, Array(3).fill("PROVIDER_UNAVAILABLE"));
  assert.deepEqual(state.health, Array(3).fill("SYNC_FAILED"));
  assert.equal(state.saved, null, "old busy times stay");
  down = false;
  await sync.sync(request);
  assert.equal(state.outside.size, 1);
  assert.equal(state.rows.size, 1, "every attempt was for the same event");
  assert.equal(state.link.failures, 0);
});

test("TC-CAL-003 AC-CAL-014 asking for a sync never fails the meeting that asks", async () => {
  const { sync, state } = setUp({ queueDown: true });
  await sync.requestFor({}, "w-1", ["m-1", "m-1"]);
  assert.equal(state.after.length, 1, "only after the commit");
  await state.after[0]();
  await sync.requestFor({}, "w-1", []);
  await sync.requestFor({}, "w-1", ["m-2"]);
  assert.equal(state.after.length, 1, "members without a linked calendar need none");
});

test("TC-CAL-003 a change during a sync gets a sync after it", async () => {
  const { sync, state } = setUp();
  state.active.add("calendar-sync-link-1");
  await sync.request("w-1", "link-1");
  assert.deepEqual(state.queued.map(({ jobId }) => jobId), ["calendar-sync-link-1-next"]);
  assert.ok(state.queued[0].runAt > new Date());
});

test("TC-CAL-003 two syncs of one calendar never run together, and the lock is given back after a failure", async () => {
  const { sync, state, locks } = setUp({ meetings: [planned("a")], provider: { busy: async () => { throw new TypeError("a mistake"); } } });
  locks.set("calendar:sync:link-1", "someone");
  // Both job IDs may be running, so a new request would be dropped: the job itself has to wait.
  await assert.rejects(sync.sync(request), (error) => error instanceof RunLater && error.seconds === 30);
  assert.deepEqual(state.calls, []);
  assert.equal(locks.get("calendar:sync:link-1"), "someone");
  locks.clear();
  await assert.rejects(sync.sync(request), TypeError);
  assert.equal(locks.size, 0);
});

test("TC-CAL-003 a refused grant stops the sync until the member reconnects", async () => {
  const { sync, state } = setUp({ provider: { busy: async () => { throw new GrantRefused(); } } });
  await sync.sync(request);
  assert.equal(state.refused, 1);
  assert.deepEqual(state.errors, ["GRANT_REFUSED"]);
  assert.equal(state.queued.length, 0);
});

test("TC-CAL-003 a provider's limit is no failure", async () => {
  const { sync, state } = setUp({ provider: { busy: async () => { throw new ProviderThrottled(); } } });
  await sync.sync(request);
  assert.deepEqual(waits(state), [1]);
  assert.deepEqual([state.errors, state.health], [[], []]);
});

test("TC-CAL-003 nothing is called for a calendar that must not sync", async () => {
  for (const [what, options] of [
    ["disconnected", { link: { status: "DISCONNECTED" } }],
    ["held workspace", { held: true }],
    ["to reconnect", { status: "NEEDS_REAUTH" }],
    ["suspended", { status: "SUSPENDED" }],
    ["no connection", { status: null }],
    ["inactive meanwhile", { token: async () => { throw apiError(409, "CONNECTION_INACTIVE", "x"); } }],
  ]) {
    const { sync, state } = setUp({ meetings: [planned("a")], ...options });
    await sync.sync(request);
    assert.deepEqual([state.calls, state.errors, state.queued], [[], [], []], what);
  }
  const off = setUp({ token: async () => { throw apiError(409, "PROVIDER_DISABLED", "x"); } });
  await off.sync.sync(request);
  assert.deepEqual([off.state.errors, off.state.queued], [["PROVIDER_DISABLED"], []]);
});

test("TC-CAL-003 a calendar disconnected during a sync gets no more events and no busy times", async () => {
  const { sync, state, adapter } = setUp({ meetings: [planned("a"), planned("b")] });
  const { write } = adapter;
  adapter.write = async (...args) => {
    state.link.status = "DISCONNECTED";
    return write(...args);
  };
  await sync.sync(request);
  assert.equal(state.outside.size, 1);
  assert.equal(state.saved, null);
  assert.ok(!state.calls.includes("busy"), "busy times are not even asked for");
  assert.deepEqual(state.health, []);
});

test("TC-CAL-003 a provider switched off during a sync is not called again", async () => {
  const { sync, state } = setUp({ meetings: [planned("a")], on: () => false });
  await sync.sync(request);
  assert.ok(!state.calls.includes("busy"));
  assert.equal(state.saved, null);
});

test("TC-CAL-003 AC-CAL-014 a queue that does not answer never holds up the meeting that asks", async () => {
  const { sync, state } = setUp({ queueHangs: true });
  await sync.requestFor({}, "w-1", ["m-1"]);
  assert.equal(await Promise.race([Promise.resolve(state.after[0]()).then(() => "saved"), new Promise((resolve) => setTimeout(resolve, 50, "waiting"))]), "saved");
});

test("TC-CAL-003 a change the provider refuses takes the outdated event away, and canceling leaves nothing", async () => {
  const { sync, state, adapter } = setUp({ meetings: [planned("a")] });
  await sync.sync(request);
  const { write } = adapter;
  adapter.write = async () => {
    throw new EventRefused();
  };
  const [name] = [state.rows.get("a").id];
  state.all.get("a").version = 2;
  await sync.sync(request);
  assert.equal(state.outside.size, 0);
  assert.notEqual(state.rows.get("a").id, name, "the next attempt has a new name");
  adapter.write = write;
  state.all.get("a").version = 3;
  await sync.sync(request);
  assert.equal(state.outside.size, 1);
  Object.assign(state.all.get("a"), { status: "CANCELED", version: 4 });
  await sync.sync(request);
  assert.deepEqual([state.outside.size, state.rows.size], [0, 0]);
});

test("TC-CAL-003 an event deleted outside comes back with the meeting's next change", async () => {
  const { sync, state, adapter } = setUp({ meetings: [planned("a")] });
  await sync.sync(request);
  const { write } = adapter;
  adapter.write = async (token, calendarId, event, externalId) => {
    if (externalId && !state.outside.has(externalId)) throw new EventMissing();
    return write(token, calendarId, event, externalId);
  };
  state.outside.clear();
  state.all.get("a").version = 2;
  await sync.sync(request);
  assert.equal(state.outside.size, 1);
  assert.equal(state.rows.get("a").id, "row-2", "under a new name: the old one is spent");
});

test("TC-CAL-003 Folio's calendar deleted outside is made again with every meeting", async () => {
  const { sync, state, adapter } = setUp({ meetings: [planned("a"), planned("b")] });
  await sync.sync(request);
  const { write } = adapter;
  adapter.write = async (token, calendarId, event, externalId) => {
    if (calendarId === "cal-1") throw new CalendarMissing();
    return write(token, calendarId, event, externalId);
  };
  state.outside.clear();
  state.all.get("a").version = 2;
  await sync.sync(request);
  assert.equal(state.link.externalCalendarId, "cal-2");
  assert.equal(state.outside.size, 2);
});

test("TC-CAL-003 a new calendar that is missing too is a failure, not an endless loop", async () => {
  const { sync, state } = setUp({ meetings: [planned("a")], provider: { write: async () => { throw new CalendarMissing(); } } });
  await sync.sync(request);
  assert.deepEqual(state.errors, ["PROVIDER_UNAVAILABLE"]);
  assert.equal(state.calls.filter((call) => call === "calendar").length, 2);
});

test("TC-CAL-003 a refused event does not hold up the others, and is tried again once it changed", async () => {
  let tries = 0;
  const { sync, state, adapter } = setUp({ meetings: [planned("a"), planned("b")] });
  const { write } = adapter;
  adapter.write = async (...args) => {
    if (args[2].title !== "Meeting a") return write(...args);
    tries += 1;
    throw new EventRefused();
  };
  await sync.sync(request);
  await sync.sync(request);
  assert.equal(tries, 1);
  assert.equal(state.outside.size, 1);
  Object.assign(state.all.get("a"), { title: "Better", version: 2 });
  await sync.sync(request);
  assert.equal(state.outside.size, 2);
});

test("TC-CAL-003 a write without an answer, canceled since, leaves no event behind", async () => {
  let lost = true;
  const { sync, state, adapter } = setUp({ meetings: [planned("a")] });
  const { write } = adapter;
  adapter.write = async (...args) => {
    const id = await write(...args);
    if (lost) throw new ProviderUnavailable("the answer was lost");
    return id;
  };
  await sync.sync(request);
  assert.equal(state.outside.size, 1);
  lost = false;
  Object.assign(state.all.get("a"), { status: "CANCELED", version: 2 });
  await sync.sync(request);
  assert.deepEqual([state.outside.size, state.rows.size], [0, 0]);
});

test("TC-CAL-003 one run writes at most 100 events and leaves the rest to the next", async () => {
  const { sync, state } = setUp({ meetings: Array.from({ length: 101 }, (_, i) => planned(`m${i}`)) });
  await sync.sync(request);
  assert.equal(state.outside.size, 100);
  assert.equal(state.queued.length, 1);
  await sync.sync(request);
  assert.equal(state.outside.size, 101);
  assert.equal(state.queued.length, 1);
});

test("TC-CAL-003 failing to get notices does not stop the sync", async () => {
  const asked = [];
  const failing = setUp({ provider: {
    watch: async (_token, account) => {
      asked.push(account);
      throw new ProviderUnavailable("no");
    },
  } });
  await failing.sync.sync(request);
  assert.deepEqual(asked, ["acct"]);
  assert.ok(failing.state.saved);
  const until = new Date(Date.now() + 6 * 24 * HOUR);
  let times = 0;
  const watched = setUp({ provider: {
    watch: async () => {
      times += 1;
      return until;
    },
  } });
  await watched.sync.sync(request);
  await watched.sync.sync(request);
  assert.equal(times, 1, "asked again only near the end");
});

test("TC-CAL-003 AC-CAL-006 calendars are read at least every 15 minutes, and at a provider's notice", async () => {
  const { state } = setUp();
  assert.equal(state.poll.everySeconds, 900);
  await state.poll.run();
  assert.deepEqual(state.queued.map(({ data }) => data.linkId), ["link-1", "link-2"]);
  state.queued.length = 0;
  assert.equal(state.notice.type, deliveryReceived.type);
  const notice = (payload, workspaceId = "w-1") => state.notice.handle({}, { workspaceId, payload: { deliveryId: "d", connectionId: "c-1", capability: "calendar", ...payload } });
  await notice({ capability: "mailbox" });
  assert.deepEqual([state.completed, state.after], [[], []], "a mailbox's notice is not for calendars");
  await notice({});
  await notice({ connectionId: "c-9" });
  assert.deepEqual(state.completed, [["d", "PROCESSED"], ["d", "REJECTED"]]);
  assert.equal(state.after.length, 1);
});
