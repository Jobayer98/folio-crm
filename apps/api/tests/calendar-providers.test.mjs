import "reflect-metadata";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { GoogleCalendar } from "../dist/calendar/adapters/google.js";
import { MicrosoftCalendar } from "../dist/calendar/adapters/microsoft.js";
import { CalendarMissing, EventMissing, EventRefused } from "../dist/calendar/providers.js";
import { GrantRefused, ProviderThrottled, ProviderUnavailable } from "../dist/integrations/public.js";
import { fakeHttp } from "./mailbox-contract.mjs";

const DAY = 86_400_000;
const SECRET = "push-secret-for-tests";
const vars = ["GOOGLE_CALENDAR_PUSH_URL", "GOOGLE_CALENDAR_PUSH_SECRET", "MICROSOFT_CALENDAR_PUSH_URL", "MICROSOFT_CALENDAR_PUSH_SECRET"];
const before = Object.fromEntries(vars.map((name) => [name, process.env[name]]));
for (const name of vars) delete process.env[name];
afterEach(() => {
  for (const name of vars) {
    if (before[name] === undefined) delete process.env[name];
    else process.env[name] = before[name];
  }
});

function setUp(Adapter, serve = () => ({})) {
  const http = fakeHttp(serve);
  const registered = [];
  const providers = { app: async () => ({ clientId: "client", clientSecret: "secret" }), register: (descriptor) => registered.push(descriptor) };
  const adapter = new Adapter(providers, { register() {} }, http);
  adapter.onModuleInit();
  return { adapter, http, descriptor: registered[0], last: () => http.requests.at(-1) };
}
const meeting = { key: "0b7f8a52-4a0e-4c0f-9d53-1b2c3d4e5f60", title: "Quarterly review", startsAt: new Date("2027-03-01T10:00:00Z"), endsAt: new Date("2027-03-01T11:00:00Z"), location: "Room 2", url: "https://folio.test/w/1/calendar?meeting=2" };
const range = { from: new Date("2027-03-01T00:00:00Z"), to: new Date("2027-04-30T00:00:00Z"), timeZone: "America/New_York" };
const googleError = (status, reason) => ({ status, json: { error: { errors: [{ reason }] } } });

test("TC-CAL-003 AC-CAL-006 both providers are calendars of their own, with settings apart from the mailboxes", () => {
  for (const [Adapter, code] of [[GoogleCalendar, "google-calendar"], [MicrosoftCalendar, "microsoft-calendar"]]) {
    const { descriptor } = setUp(Adapter);
    assert.equal(descriptor.code, code);
    assert.equal(descriptor.category, "CALENDAR");
    assert.ok(descriptor.appConfig.every((name) => name.includes("_CALENDAR_CLIENT_")));
    assert.deepEqual(descriptor.ceilingByCapability, {});
  }
  assert.ok(!setUp(GoogleCalendar).descriptor.scopes.some((scope) => /auth\/calendar(\.events|\.readonly)?$/.test(scope)), "no access to a person's own events");
});

test("TC-CAL-003 Google: an event is made under the meeting's key, and nobody is told by Google", async () => {
  const { adapter, last } = setUp(GoogleCalendar);
  assert.equal(await adapter.write("t", "cal@x", meeting, null), "0b7f8a524a0e4c0f9d531b2c3d4e5f60");
  const { method, url, body } = last();
  assert.equal(method, "POST");
  assert.equal(url.pathname, "/calendar/v3/calendars/cal%40x/events");
  assert.equal(url.searchParams.get("sendUpdates"), "none");
  const sent = JSON.parse(body);
  assert.equal(sent.summary, meeting.title);
  assert.equal(sent.attendees, undefined);
  assert.equal(sent.start.dateTime, "2027-03-01T10:00:00.000Z");
});

test("TC-CAL-003 Google: an attempt repeated after a lost answer changes the event it made", async () => {
  const { adapter, http } = setUp(GoogleCalendar);
  http.fail.push({ when: /^POST/, ...googleError(409, "duplicate") });
  assert.equal(await adapter.write("t", "cal", meeting, null), "0b7f8a524a0e4c0f9d531b2c3d4e5f60");
  assert.deepEqual(http.requests.map(({ method }) => method), ["POST", "PUT"]);
});

test("TC-CAL-003 Google: what a refused write means", async () => {
  const cases = [
    [null, /^POST/, googleError(404, "notFound"), CalendarMissing],
    ["e", /^PUT/, googleError(404, "notFound"), EventMissing],
    ["e", /^PUT/, googleError(410, "deleted"), EventMissing],
    ["e", /^PUT/, googleError(400, "invalid"), EventRefused],
    [null, /^POST/, googleError(400, "timeRangeEmpty"), EventRefused],
    ["e", /^PUT/, googleError(403, "userRateLimitExceeded"), ProviderThrottled],
    ["e", /^PUT/, googleError(429, ""), ProviderThrottled],
    ["e", /^PUT/, googleError(403, "insufficientPermissions"), GrantRefused],
    ["e", /^PUT/, googleError(401, "authError"), GrantRefused],
    ["e", /^PUT/, googleError(403, "accessNotConfigured"), ProviderUnavailable],
    ["e", /^PUT/, googleError(500, "backendError"), ProviderUnavailable],
    ["e", /^PUT/, { code: "TIMEOUT" }, ProviderUnavailable],
    ["e", /^PUT/, { code: "THROTTLED" }, ProviderThrottled],
  ];
  for (const [id, when, answer, expected] of cases) {
    const { adapter, http } = setUp(GoogleCalendar);
    http.fail.push({ when, ...answer });
    await assert.rejects(adapter.write("t", "cal", meeting, id), (error) => error.constructor === expected, JSON.stringify(answer));
  }
  await assert.rejects(setUp(GoogleCalendar).adapter.write("t", null, meeting, null), CalendarMissing);
});

test("TC-CAL-003 an event that is gone already counts as removed", async () => {
  for (const [Adapter, statuses] of [[GoogleCalendar, [404, 410]], [MicrosoftCalendar, [404]]]) {
    for (const status of statuses) {
      const { adapter, http } = setUp(Adapter);
      http.fail.push({ when: /^DELETE/, status });
      await adapter.remove("t", "cal", "e");
    }
    const { adapter, http } = setUp(Adapter);
    http.fail.push({ when: /^DELETE/, status: 503 });
    await assert.rejects(adapter.remove("t", "cal", "e"), ProviderUnavailable);
  }
});

test("TC-CAL-003 AC-CAL-006 Google: only free/busy of the main calendar is asked for", async () => {
  const { adapter, last } = setUp(GoogleCalendar, () => ({ json: { calendars: { primary: { busy: [{ start: "2027-03-02T09:00:00Z", end: "2027-03-02T10:00:00Z" }] } } } }));
  assert.deepEqual(await adapter.busy("t", range), [{ startsAt: new Date("2027-03-02T09:00:00Z"), endsAt: new Date("2027-03-02T10:00:00Z") }]);
  assert.equal(last().url.pathname, "/calendar/v3/freeBusy");
  assert.deepEqual(JSON.parse(last().body).items, [{ id: "primary" }]);
});

test("TC-CAL-003 Google: a failed read is never taken for a free calendar", async () => {
  for (const json of [{}, { calendars: {} }, { calendars: { primary: { errors: [{ reason: "internalError" }], busy: [] } } }]) {
    await assert.rejects(setUp(GoogleCalendar, () => ({ json })).adapter.busy("t", range), ProviderUnavailable);
  }
});

test("TC-CAL-003 BR-CAL-005 Google: a long stretch is asked for in parts that leave no gap", async () => {
  const from = new Date("2027-03-01T08:30:00Z");
  const to = new Date(from.getTime() + 91 * DAY);
  const { adapter, http } = setUp(GoogleCalendar, ({ body }) => {
    const { timeMin } = JSON.parse(body);
    return { json: { calendars: { primary: { busy: [{ start: timeMin, end: timeMin }] } } } };
  });
  const spans = await adapter.busy("t", { from, to, timeZone: "UTC" });
  const asked = http.requests.map(({ body }) => JSON.parse(body)).map(({ timeMin, timeMax }) => [timeMin, timeMax]).sort();
  assert.ok(asked.length > 1);
  assert.deepEqual([asked[0][0], asked.at(-1)[1]], [from.toISOString(), to.toISOString()]);
  for (const [at, [start, end]] of asked.entries()) {
    assert.ok(Date.parse(end) - Date.parse(start) <= 60 * DAY);
    if (at > 0) assert.equal(start, asked[at - 1][1]);
  }
  assert.equal(spans.length, asked.length, "every part's times are returned");

  let calls = 0;
  const half = setUp(GoogleCalendar, () => ({ json: { calendars: { primary: ++calls === 2 ? { errors: [{ reason: "internalError" }] } : { busy: [] } } } }));
  await assert.rejects(half.adapter.busy("t", { from, to, timeZone: "UTC" }), ProviderUnavailable, "one failed part is no free time");
});

const googleNotice = (request, changes = {}) => {
  const { id, token } = JSON.parse(request.body);
  return { "x-goog-channel-id": id, "x-goog-channel-token": token, "x-goog-resource-state": "exists", "x-goog-message-number": "7", ...changes };
};

test("TC-CAL-003 Google: a notice is taken only from a channel Folio opened for that account", async () => {
  process.env.GOOGLE_CALENDAR_PUSH_URL = "https://folio.test/hooks/p/google-calendar";
  process.env.GOOGLE_CALENDAR_PUSH_SECRET = SECRET;
  const { adapter, last } = setUp(GoogleCalendar, () => ({ json: { expiration: "1800000000000" } }));
  assert.equal((await adapter.watch("t", "1234567890")).getTime(), 1_800_000_000_000);
  const { verifier, parser } = adapter.provider;
  const headers = googleNotice(last());
  const verify = (given, secret = SECRET) => verifier.verify(Buffer.alloc(0), given, secret ? [Buffer.from(secret)] : []);
  assert.equal(verifier.bodiless, true);
  assert.equal(verify(headers), true);
  assert.ok(headers["x-goog-channel-token"].length <= 256);
  const proof = headers["x-goog-channel-token"].split(".")[1];
  for (const [what, forged] of [
    ["another account", { "x-goog-channel-token": `999.${proof}` }],
    ["another channel", { "x-goog-channel-id": "11111111-1111-4111-8111-111111111111" }],
    ["no proof", { "x-goog-channel-token": "1234567890" }],
    ["no token", { "x-goog-channel-token": undefined }],
    ["no channel", { "x-goog-channel-id": undefined }],
    ["a repeated header", { "x-goog-channel-token": [headers["x-goog-channel-token"], "x"] }],
  ])
    assert.equal(verify({ ...headers, ...forged }), false, what);
  assert.equal(verify(headers, "another-secret"), false);
  assert.equal(verify(headers, ""), false);

  const [notice, ...rest] = parser.notices(Buffer.alloc(0), headers);
  assert.equal(rest.length, 0);
  assert.equal(notice.kind, "calendar-changed");
  assert.equal(notice.externalAccountId, "1234567890");
  assert.equal(parser.notices(Buffer.alloc(0), headers)[0].externalObjectId, notice.externalObjectId, "a repeat is the same notice");
  assert.notEqual(parser.notices(Buffer.alloc(0), { ...headers, "x-goog-message-number": "8" })[0].externalObjectId, notice.externalObjectId);
  assert.deepEqual(parser.notices(Buffer.alloc(0), { ...headers, "x-goog-resource-state": "sync" }), []);
});

test("TC-CAL-003 without an address for notices, none are asked for", async () => {
  for (const Adapter of [GoogleCalendar, MicrosoftCalendar]) {
    const { adapter, http } = setUp(Adapter);
    assert.equal(await adapter.watch("t", "1"), null);
    assert.equal(http.requests.length, 0);
  }
});

test("TC-CAL-003 Google: a refused notice address does not end the member's grant", async () => {
  process.env.GOOGLE_CALENDAR_PUSH_URL = "https://folio.test/hooks/p/google-calendar";
  process.env.GOOGLE_CALENDAR_PUSH_SECRET = SECRET;
  const { adapter, http } = setUp(GoogleCalendar);
  http.fail.push({ when: /watch/, ...googleError(401, "push.webhookUrlUnauthorized") });
  await assert.rejects(adapter.watch("t", "1"), ProviderUnavailable);
});

test("TC-CAL-003 a grant without every permission is refused", async () => {
  const google = setUp(GoogleCalendar, () => ({ json: { access_token: "a", scope: "openid email https://www.googleapis.com/auth/calendar.app.created" } }));
  await assert.rejects(google.adapter.provider.authorizer.refresh("r"), GrantRefused);
  const microsoft = setUp(MicrosoftCalendar, () => ({ json: { access_token: "a", scope: "User.Read Calendars.Read" } }));
  await assert.rejects(microsoft.adapter.provider.authorizer.refresh("r"), GrantRefused);
  const whole = setUp(MicrosoftCalendar, () => ({ json: { access_token: "a", expires_in: 3600, scope: "https://graph.microsoft.com/Calendars.ReadWrite User.Read" } }));
  assert.equal((await whole.adapter.provider.authorizer.refresh("r")).accessToken, "a");
});

test("TC-CAL-003 a refused refresh ends the grant, a failing server does not", async () => {
  for (const Adapter of [GoogleCalendar, MicrosoftCalendar]) {
    const refused = setUp(Adapter, () => ({ status: 400, json: { error: "invalid_grant" } }));
    await assert.rejects(refused.adapter.provider.authorizer.refresh("r"), GrantRefused);
    const down = setUp(Adapter, () => ({ status: 503, raw: Buffer.from("<html>") }));
    await assert.rejects(down.adapter.provider.authorizer.refresh("r"), (error) => error.constructor === ProviderUnavailable);
  }
});

test("TC-CAL-003 an account is named by its stable ID and lower-case address", async () => {
  const google = setUp(GoogleCalendar, () => ({ json: { sub: "42", email: "Ana@Example.test" } }));
  assert.deepEqual(await google.adapter.provider.authorizer.account({ accessToken: "t" }), { id: "42", name: "ana@example.test", address: "ana@example.test" });
  const microsoft = setUp(MicrosoftCalendar, () => ({ json: { id: "AB-1", mail: null, userPrincipalName: "Ana@Example.test" } }));
  assert.deepEqual(await microsoft.adapter.provider.authorizer.account({ accessToken: "t" }), { id: "ab-1", name: "ana@example.test", address: "ana@example.test" });
  for (const Adapter of [GoogleCalendar, MicrosoftCalendar]) await assert.rejects(setUp(Adapter).adapter.provider.authorizer.account({ accessToken: "t" }), ProviderUnavailable);
});

test("TC-CAL-003 Outlook: an event is made once per key, with nobody invited", async () => {
  const { adapter, last } = setUp(MicrosoftCalendar, () => ({ status: 201, json: { id: "AAMk=" } }));
  assert.equal(await adapter.write("t", null, meeting, null), "AAMk=");
  const sent = JSON.parse(last().body);
  assert.equal(sent.transactionId, meeting.key);
  assert.equal(sent.attendees, undefined);
  assert.deepEqual(sent.start, { dateTime: "2027-03-01T10:00:00", timeZone: "UTC" });
  assert.match(last().headers.Prefer, /ImmutableId/);
  assert.equal(await adapter.write("t", null, { ...meeting, location: null }, "AAMk="), "AAMk=");
  assert.equal(last().method, "PATCH");
  assert.equal(JSON.parse(last().body).location.displayName, "", "a place that was taken away is cleared");
});

test("TC-CAL-003 Outlook: an attempt repeated after a lost answer changes the event it made", async () => {
  const found = [{ id: "other", transactionId: null }, { id: "made=", transactionId: meeting.key }];
  const repeat = (value) => setUp(MicrosoftCalendar, ({ method }) => (method === "POST" ? { status: 409 } : { json: method === "GET" ? { value } : {} }));
  const { adapter, http } = repeat(found);
  assert.equal(await adapter.write("t", null, meeting, null), "made=");
  assert.deepEqual(http.requests.map(({ method }) => method), ["POST", "GET", "PATCH"]);
  assert.equal(http.requests[1].url.searchParams.get("$select"), "id,transactionId", "no title is asked for");
  await assert.rejects(repeat(found.slice(0, 1)).adapter.write("t", null, meeting, null), EventMissing, "made again under a new key");
});

test("TC-CAL-003 Outlook: what a refused write means", async () => {
  for (const [id, status, expected] of [["e", 404, EventMissing], ["e", 400, EventRefused], [null, 400, EventRefused], [null, 404, ProviderUnavailable], ["e", 429, ProviderThrottled], ["e", 403, GrantRefused], ["e", 500, ProviderUnavailable]]) {
    const { adapter } = setUp(MicrosoftCalendar, () => ({ status }));
    await assert.rejects(adapter.write("t", null, meeting, id), (error) => error.constructor === expected, `${id} ${status}`);
  }
});

const utc = (dateTime) => ({ dateTime: `${dateTime}.0000000`, timeZone: "UTC" });

test("TC-CAL-003 AC-CAL-006 Outlook: only times are asked for, and free time is not busy", async () => {
  const row = (id, showAs, extra = {}) => ({ id, showAs, start: utc("2027-03-02T09:00:00"), end: utc("2027-03-02T10:00:00"), ...extra });
  const value = [row("a", "busy"), row("b", "free"), row("c", "workingElsewhere"), row("d", "tentative"), row("e", "oof"), row("f", "unknown"), row("g", "busy", { isCancelled: true }), row("h", undefined)];
  const { adapter, last } = setUp(MicrosoftCalendar, () => ({ json: { value } }));
  assert.deepEqual((await adapter.busy("t", range)).map(({ eventId }) => eventId), ["a", "d", "e", "f", "h"]);
  assert.equal(last().url.searchParams.get("$select"), "id,start,end,showAs,isAllDay,isCancelled");
});

test("TC-CAL-003 Outlook: an all-day event covers the member's own day", async () => {
  const value = [{ id: "a", showAs: "oof", isAllDay: true, start: utc("2027-03-02T00:00:00"), end: utc("2027-03-03T00:00:00") }];
  const [span] = await setUp(MicrosoftCalendar, () => ({ json: { value } })).adapter.busy("t", range);
  assert.equal(span.startsAt.toISOString(), "2027-03-02T05:00:00.000Z");
  assert.equal(span.endsAt.toISOString(), "2027-03-03T05:00:00.000Z");
});

test("TC-CAL-003 Outlook: every page is read, only from Graph, and never without end", async () => {
  const row = (id) => ({ id, showAs: "busy", start: utc("2027-03-02T09:00:00"), end: utc("2027-03-02T10:00:00") });
  const pages = setUp(MicrosoftCalendar, ({ url }) => ({ json: url.searchParams.has("$skip") ? { value: [row("b")] } : { value: [row("a")], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendarView?$skip=1" } }));
  assert.equal((await pages.adapter.busy("t", range)).length, 2);
  const elsewhere = setUp(MicrosoftCalendar, () => ({ json: { value: [], "@odata.nextLink": "https://graph.microsoft.com.evil.test/v1.0/x" } }));
  await assert.rejects(elsewhere.adapter.busy("t", range), ProviderUnavailable);
  assert.equal(elsewhere.http.requests.length, 1, "the token goes nowhere else");
  const endless = setUp(MicrosoftCalendar, () => ({ json: { value: [], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendarView?$skip=1" } }));
  await assert.rejects(endless.adapter.busy("t", range), ProviderUnavailable);
  assert.ok(endless.http.requests.length <= 38);
  // A calendar that just fitted in 60 days still fits in 91.
  let left = 38;
  const full = setUp(MicrosoftCalendar, () => ({ json: { value: [row(`e-${left}`)], ...(--left > 0 ? { "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendarView?$skip=1" } : {}) } }));
  assert.equal((await full.adapter.busy("t", range)).length, 38);
});

test("TC-CAL-003 Outlook: a subscription is renewed when there is one, and asked for less than seven days", async () => {
  const url = "https://folio.test/hooks/p/microsoft-calendar";
  process.env.MICROSOFT_CALENDAR_PUSH_URL = url;
  process.env.MICROSOFT_CALENDAR_PUSH_SECRET = SECRET;
  const run = async (value) => {
    const fake = setUp(MicrosoftCalendar, ({ method }) => ({ json: method === "GET" ? { value } : { id: "s" } }));
    const until = await fake.adapter.watch("t", "1");
    assert.ok(until.getTime() - Date.now() < 7 * 86_400_000);
    return fake.last();
  };
  const made = await run([{ id: "other", notificationUrl: "https://elsewhere.test" }]);
  assert.equal(made.method, "POST");
  assert.equal(JSON.parse(made.body).clientState, SECRET);
  assert.equal((await run([{ id: "s", notificationUrl: url }])).method, "PATCH");
});

test("TC-CAL-003 Outlook: every notice of a batch must carry the secret", () => {
  const { verifier, parser } = setUp(MicrosoftCalendar).adapter.provider;
  const batch = (...value) => Buffer.from(JSON.stringify({ value }));
  const good = { clientState: SECRET, subscriptionId: "s", changeType: "updated", resource: "Users/AB-1/Events/e", resourceData: { "@odata.etag": "1" } };
  const verify = (raw, secret = SECRET) => verifier.verify(raw, {}, secret ? [Buffer.from(secret)] : []);
  assert.equal(verify(batch(good, good)), true);
  assert.equal(verify(batch(good, { ...good, clientState: "guess" })), false);
  assert.equal(verify(batch({ ...good, clientState: undefined })), false);
  assert.equal(verify(batch(null)), false);
  assert.equal(verify(batch()), false);
  assert.equal(verify(Buffer.from("not json")), false);
  assert.equal(verify(batch(good), ""), false);
  const [notice] = parser.notices(batch(good), {});
  assert.equal(notice.externalAccountId, "ab-1");
  assert.notEqual(parser.notices(batch({ ...good, changeType: "deleted" }), {})[0].externalObjectId, notice.externalObjectId);
  assert.deepEqual(parser.notices(batch({ ...good, resource: "me/events" }, null), {}), []);
});

test("TC-CAL-003 Outlook answers an address check only when it takes notices", () => {
  const { validate } = setUp(MicrosoftCalendar).adapter.provider.verifier;
  assert.equal(validate({ validationToken: "abc" }), null);
  process.env.MICROSOFT_CALENDAR_PUSH_URL = "https://folio.test/hooks/p/microsoft-calendar";
  assert.equal(validate({ validationToken: "abc" }), "abc");
  assert.equal(validate({}), null);
  assert.equal(validate({ validationToken: "a".repeat(4097) }), null);
});
