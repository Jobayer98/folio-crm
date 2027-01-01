import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { PATH_METADATA } from "@nestjs/common/constants.js";
import { bookSlotInput, bookingLimits, bookingSlotsQuery, checkBookingAnswers, knownTimeZone, publicSlotsQuery, rescheduleBookingInput, saveBookingPageInput, toSlug } from "@folio/contracts/booking";
import { FormTokens, TOKEN_MAX_AGE_MS, TOKEN_MIN_AGE_MS } from "../dist/acquisition/public.js";
import { BookingLinksController, BookingPagesController, PublicBookingPagesController } from "../dist/calendar/booking-controller.js";
import { publicHash } from "../dist/calendar/booking-pages.js";
import { addressCandidate, bookingNotes, nextInTurn, notAPerson, saveAction, storedTypes } from "../dist/calendar/booking-rules.js";
import { BOOK_ENDPOINT, Bookings, CANCEL_ENDPOINT, LINK_ENDPOINT, LINK_SLOTS_ENDPOINT, PAGE_ENDPOINT, PAGE_SLOTS_ENDPOINT, RESCHEDULE_ENDPOINT, windowFrom } from "../dist/calendar/bookings.js";
import { InvitationMail, bookedEmail, mailStep, readCustomerMail, withdrawnEmail } from "../dist/calendar/invitation-mail.js";
import { knownOption } from "../dist/customization/option-sets.js";
import { eventTriggers } from "../dist/automation/triggers.js";
import { PublicEndpointGuard } from "../dist/platform/public-endpoint.js";
import { Participants, PublicTargets } from "../dist/platform/public.js";
import { renderSystemEmail, systemEmailIssues } from "../dist/platform/system-emails.js";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** The fields a refused body names, or null when it is accepted. */
const refused = (schema, body) => {
  const result = schema.safeParse(body);
  return result.success ? null : [...new Set(result.error.issues.map((issue) => issue.path.join(".") || String(issue.keys?.[0] ?? "")))].sort();
};
const type = { name: "Intro call", durationMinutes: 30, horizonDays: 30 };
const page = { slug: "intro", active: true, meetingTypes: [type] };
const visit = { token: "t", typeId: id(1), startsAt: "2027-03-01T10:00:00Z", timeZone: "Europe/Berlin", firstName: "Ada", lastName: "Byron", email: "ada@customer.test" };
const status = (wanted, code) => (error) => error.getStatus() === wanted && (code === undefined || error.getResponse().error?.code === code || error.getResponse().code === code);

test("TC-CAL-004 a booking page needs an address, a state and a meeting type within its limits", () => {
  const save = (changes) => refused(saveBookingPageInput, { ...page, ...changes });
  const withType = (changes) => save({ meetingTypes: [{ ...type, ...changes }] });
  assert.equal(save({}), null);
  assert.deepEqual(refused(saveBookingPageInput, {}), ["active", "meetingTypes", "slug"], "an empty page is refused");
  assert.deepEqual(withType({ name: undefined, durationMinutes: undefined, horizonDays: undefined }), ["meetingTypes.0.durationMinutes", "meetingTypes.0.horizonDays", "meetingTypes.0.name"]);
  for (const slug of ["", "Intro", "a b", "-a", "a-", "a--b", "a/b", "ä", "x".repeat(61)]) assert.deepEqual(save({ slug }), ["slug"], slug);
  assert.equal(save({ slug: "x".repeat(60) }), null);
  const bounds = { durationMinutes: [15, 240], bufferBeforeMinutes: [0, 60], bufferAfterMinutes: [0, 60], noticeHours: [0, 336], horizonDays: [1, 90] };
  for (const [field, [min, max]] of Object.entries(bounds)) {
    for (const value of [min, max]) assert.equal(withType({ [field]: value }), null, `${field} ${value}`);
    for (const value of [min - 1, max + 1, min + 0.5, "30", null]) assert.deepEqual(withType({ [field]: value }), [`meetingTypes.0.${field}`], `${field} ${value}`);
  }
  assert.deepEqual(save({ meetingTypes: [] }), ["meetingTypes"]);
  const many = (count) => Array.from({ length: count }, (_, n) => ({ ...type, name: `Type ${n}` }));
  assert.equal(save({ meetingTypes: many(bookingLimits.types) }), null);
  assert.deepEqual(save({ meetingTypes: many(bookingLimits.types + 1) }), ["meetingTypes"]);
  assert.deepEqual(save({ meetingTypes: [type, { ...type, name: "intro CALL" }] }), ["meetingTypes.1.name"]);
  assert.deepEqual(save({ meetingTypes: [{ ...type, id: id(1) }, { ...type, name: "Other", id: id(1) }] }), ["meetingTypes.1.id"]);
  assert.deepEqual(save({ ownerMembershipId: id(1) }), ["ownerMembershipId"], "a caller cannot name another owner");
});

test("TC-CAL-004 a page asks only questions from the closed list, each once", () => {
  const ask = (questions) => refused(saveBookingPageInput, { ...page, meetingTypes: [{ ...type, questions }] });
  assert.equal(ask(["companyName", "phone", "topic"].map((key) => ({ key, required: true }))), null);
  assert.deepEqual(ask([{ key: "birthday", required: false }]), ["meetingTypes.0.questions.0.key"]);
  assert.deepEqual(ask([{ key: "phone", required: false }, { key: "phone", required: true }]), ["meetingTypes.0.questions"]);
});

test("TC-CAL-004 what a visitor sends is checked field by field", () => {
  const book = (changes) => refused(bookSlotInput, { ...visit, ...changes });
  assert.equal(book({}), null);
  assert.deepEqual(refused(bookSlotInput, {}), ["email", "firstName", "lastName", "startsAt", "timeZone", "token", "typeId"], "an empty booking is refused");
  for (const email of ["", "  ", "ada", "a@b", `${"x".repeat(250)}@a.test`]) assert.deepEqual(book({ email }), ["email"], email);
  assert.deepEqual(book({ firstName: " ", lastName: "x".repeat(201) }), ["firstName", "lastName"]);
  for (const startsAt of ["soon", "2027-03-01", "2027-03-01T10:00:00", "+275760-09-13T00:00:00Z", "1999-12-31T23:59:59Z", "9999-06-01T00:00:00Z"]) assert.deepEqual(book({ startsAt }), ["startsAt"], startsAt);
  assert.deepEqual(book({ timeZone: "Mars/Olympus" }), ["timeZone"]);
  assert.equal(book({ answers: { topic: "x\ny".padEnd(2000, "z") } }), null);
  assert.deepEqual(book({ answers: { topic: "z".repeat(2001) } }), ["answers.topic"]);
  assert.deepEqual(book({ answers: { topic: "a\u0000b" } }), ["answers.topic"]);
  for (const extra of ["workspaceId", "ownerMembershipId", "pageId"]) assert.deepEqual(book({ [extra]: id(1) }), [extra], "a visitor cannot choose whose it is");
  assert.deepEqual(refused(rescheduleBookingInput, {}), ["startsAt", "timeZone"]);
  assert.deepEqual(refused(rescheduleBookingInput, { startsAt: visit.startsAt, timeZone: "UTC", meetingId: id(1) }), ["meetingId"]);
  assert.deepEqual(refused(publicSlotsQuery, { type: "1", from: "x" }), ["from", "type"]);
  assert.equal(refused(bookingSlotsQuery, {}), null);
  assert.deepEqual(refused(bookingSlotsQuery, { from: ["a", "b"] }), ["from"], "a repeated parameter");
  assert.ok(knownTimeZone("Asia/Calcutta"), "a browser's older name of a zone");
  assert.equal(knownTimeZone(""), null);
});

test("TC-CAL-004 answers must fit the questions of the meeting type", () => {
  const questions = [{ key: "phone", required: true }, { key: "topic", required: false }];
  assert.deepEqual(Object.keys(checkBookingAnswers(questions, {}, null).errors), ["phone"]);
  assert.deepEqual(Object.keys(checkBookingAnswers(questions, { phone: " " }, null).errors), ["phone"]);
  assert.deepEqual(Object.keys(checkBookingAnswers(questions, { phone: "+1 212 555 0123", companyName: "Acme" }, null).errors), ["companyName"], "not asked");
  assert.match(checkBookingAnswers(questions, { phone: "212 555 0123" }, null).errors.phone, /country code/);
  assert.deepEqual(checkBookingAnswers(questions, { phone: "(212) 555-0123", topic: " Prices " }, "US"), { errors: {}, values: { phone: "+12125550123", topic: "Prices" } });
  assert.deepEqual(checkBookingAnswers([], {}, null), { errors: {}, values: {} });
});

test("TC-CAL-004 a workspace's address comes from its name and never hides a visitor's link", () => {
  const random = () => "k3x9q2w8";
  assert.equal(addressCandidate("Müller & Söhne GmbH", 0, random), "muller-sohne-gmbh");
  assert.equal(addressCandidate("Müller", 1, random), "muller-k3x9q2", "taken by another workspace");
  assert.equal(addressCandidate("Manage", 0, random), "manage-k3x9q2", "/book/manage/ is the visitors' links");
  assert.equal(addressCandidate("株式会社", 0, random), "bookings");
  for (const name of ["x".repeat(200), `${"ab ".repeat(40)}`, "-", ""]) {
    for (const attempt of [0, 1]) assert.match(addressCandidate(name, attempt, random), /^(?=.{1,60}$)[a-z0-9]+(-[a-z0-9]+)*$/);
  }
  assert.equal(toSlug("  Élan—Studio!  "), "elan-studio");
  assert.notDeepEqual(publicHash("a", "b"), publicHash("b", "a"));
});

test("TC-CAL-004 a meeting type keeps its ID only on the page it is on", () => {
  let made = 0;
  const stored = storedTypes([{ ...type, id: id(1) }, { ...type, id: id(9) }, type], [{ id: id(1) }], () => `new-${++made}`);
  assert.deepEqual(stored.map((one) => one.id), [id(1), "new-1", "new-2"]);
  assert.deepEqual([saveAction(null, true), saveAction(false, true), saveAction(true, true), saveAction(true, false), saveAction(null, false), saveAction(false, false)], [
    "booking-page.published", "booking-page.published", "booking-page.updated", "booking-page.closed", "booking-page.updated", "booking-page.updated",
  ]);
});

test("TC-CAL-004 a team's members take turns among those who are free", () => {
  const last = new Map([["a", new Date("2027-01-03")], ["b", new Date("2027-01-01")], ["c", new Date("2027-01-02")]]);
  assert.equal(nextInTurn(["a", "b", "c"], last), "b");
  assert.equal(nextInTurn(["a", "c"], last), "c", "b is busy");
  assert.equal(nextInTurn(["a", "b", "d"], last), "d", "who never had one comes first");
  assert.equal(nextInTurn(["e", "d"], last), "d", "two who never had one, in one fixed order");
  assert.equal(nextInTurn([], last), undefined);
  const free = ["a", "b"];
  nextInTurn(free, last);
  assert.deepEqual(free, ["a", "b"], "the list is not changed");
});

test("TC-CAL-004 AC-CAL-009 a filled trap, a missing token and one too new or too old are no person", () => {
  const age = { min: TOKEN_MIN_AGE_MS, max: TOKEN_MAX_AGE_MS };
  const sent = (website, tokenAge) => notAPerson({ website, tokenAge }, age);
  assert.equal(sent("", age.min), false);
  assert.equal(sent("", age.max), false);
  for (const [website, tokenAge] of [["x", 60_000], [" ", 60_000], ["", undefined], ["", age.min - 1], ["", age.max + 1], ["", -5]]) assert.equal(sent(website, tokenAge), true, `${website} ${tokenAge}`);
});

const tokens = new FormTokens({ signingKeys: () => [Buffer.alloc(32, 7)] });
/** The service over a database that says what it was asked, so a refusal that reads nothing shows. */
function service(run = async () => assert.fail("a refused booking reads nothing")) {
  const participants = new Participants();
  const bookings = new Bookings({ run }, participants, tokens, { limit: async () => assert.fail("nor does it count") }, {}, {}, {}, {});
  bookings.onModuleInit();
  participants.freeze();
  return { bookings, participants };
}
const open = { id: id(5), workspaceId: id(6), active: true };
const request = (body) => ({ rawBody: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)) });

test("TC-CAL-004 AC-CAL-009 AC-CAL-012 a booking that is refused makes nothing", async () => {
  const { bookings } = service();
  const token = (age = 60_000, pageId = open.id) => tokens.issue(pageId, 1, Date.now() - age);
  const book = (changes, target = open) => bookings.book(target, request({ ...visit, token: token(), ...changes }), {});
  await assert.rejects(book({ website: "https://spam.test" }), status(400, "BOOKING_REFUSED"));
  await assert.rejects(book({ token: token(500) }), status(400, "BOOKING_REFUSED"));
  await assert.rejects(book({ token: token(TOKEN_MAX_AGE_MS + 60_000) }), status(400, "BOOKING_REFUSED"));
  await assert.rejects(book({ token: token(60_000, id(4)) }), status(400, "BOOKING_REFUSED"), "another page's token");
  await assert.rejects(book({ token: `${token().slice(0, -2)}xx` }), status(400, "BOOKING_REFUSED"), "a forged one");
  await assert.rejects(book({ email: "ada" }), status(400, "INVALID_INPUT"));
  await assert.rejects(book({}, { ...open, active: false }), status(409, "BOOKING_CLOSED"));
  await assert.rejects(bookings.book(open, request("{"), {}), status(400, "INVALID_INPUT"));
  await assert.rejects(bookings.book(open, request("null"), {}), status(400, "INVALID_INPUT"));
});

test("TC-CAL-004 AC-CAL-012 a locked workspace changes no booking and offers no time", async () => {
  const held = { ...open, active: false };
  const { bookings } = service();
  await assert.rejects(bookings.cancel(held), status(409, "BOOKING_CLOSED"));
  await assert.rejects(bookings.reschedule(held, request({ startsAt: visit.startsAt, timeZone: "UTC" }), {}), status(409, "BOOKING_CLOSED"));
  const { bookings: reading } = service(async (_context, work) => work({}));
  const { data } = await reading.slots(held, { type: id(1) });
  assert.deepEqual(data.slots, []);
});

test("TC-CAL-004 a form sent again is one booking, and none once that one was canceled", async () => {
  const meeting = { id: id(8), workspaceId: open.workspaceId, title: "Intro call", status: "CANCELED" };
  const { bookings } = service(async () => ({ earlier: meeting }));
  await assert.rejects(bookings.book(open, request({ ...visit, token: tokens.issue(open.id, 1, Date.now() - 60_000) }), {}), status(400, "BOOKING_REFUSED"));
});

test("TC-CAL-004 AC-CAL-009 a time that is not free is refused before it counts against the page's hour", async () => {
  const send = (free) => {
    const counted = [];
    let asked = 0;
    const run = async () => {
      asked += 1;
      if (asked > 1) throw new Error("reserving");
      return { answers: { errors: {}, values: {} }, free };
    };
    const limiter = { limit: async (_res, { name }) => void counted.push(name) };
    const bookings = new Bookings({ run }, new Participants(), tokens, limiter, {}, {}, {}, {});
    const booking = bookings.book(open, request({ ...visit, token: tokens.issue(open.id, 1, Date.now() - 60_000) }), {});
    return { booking, counted };
  };
  const taken = send(false);
  await assert.rejects(taken.booking, status(409, "SLOT_TAKEN"));
  assert.deepEqual(taken.counted, []);
  const free = send(true);
  await assert.rejects(free.booking, /reserving/);
  assert.deepEqual(free.counted, ["booking-email", "booking-page"]);
});

test("TC-CAL-004 what one request for times covers starts now at the earliest", () => {
  const now = Date.parse("2027-01-12T10:00:00Z");
  assert.deepEqual(windowFrom(undefined, now), { from: now, to: now + 32 * 86_400_000, now });
  assert.equal(windowFrom("2020-01-01T00:00:00Z", now).from, now);
  assert.equal(windowFrom("2027-02-01T00:00:00Z", now).from, Date.parse("2027-02-01T00:00:00Z"));
});

/** The guard over one known target, as the controllers declare it. */
function guard({ target = open, held = false, verify = () => true, known } = {}) {
  const seen = { limits: [], hashes: [] };
  const participants = new Participants();
  for (const name of [PAGE_ENDPOINT, PAGE_SLOTS_ENDPOINT, BOOK_ENDPOINT, LINK_ENDPOINT, LINK_SLOTS_ENDPOINT, RESCHEDULE_ENDPOINT, CANCEL_ENDPOINT]) {
    participants.register(PublicTargets, { name, impl: { name, verify, lookup: async (_tx, hash) => (known === undefined || known === hash ? target : null) } });
  }
  participants.freeze();
  const one = new PublicEndpointGuard(
    { get: (key, handler) => Reflect.getMetadata(key, handler) },
    { limit: async (_res, limit) => void seen.limits.push(limit) },
    {
      run: async ({ publicTargetHash }, work) => {
        seen.hashes.push(publicTargetHash);
        return work({});
      },
    },
    participants,
    { isHeld: async () => held },
  );
  const call = async (handler, params, { body, headers = {} } = {}) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), { params, ip: "203.0.113.9", headers, get: (name) => headers[name.toLowerCase()] });
    await one.canActivate({ getHandler: () => handler, switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({ setHeader() {} }) }) });
    return req.publicTarget;
  };
  return { call, seen };
}
const pages = PublicBookingPagesController.prototype;
const links = BookingLinksController.prototype;
const address = { workspaceSlug: "northwind", pageSlug: "intro" };
const secret = { token: "A".repeat(43) };

test("TC-CAL-004 AC-CAL-012 a page that is closed is found and said to be closed; an unknown one is 404", async () => {
  assert.equal((await guard().call(pages.show, address)).active, true);
  assert.equal((await guard({ held: true }).call(pages.show, address)).active, false, "a locked workspace");
  assert.equal((await guard({ target: { ...open, active: false } }).call(pages.show, address)).active, false, "a page that is not published");
  await assert.rejects(guard({ target: null }).call(pages.show, address), status(404));
  const { call } = guard({ known: publicHash("northwind", "intro").toString("hex") });
  assert.equal((await call(pages.show, address)).id, open.id, "the page is stored under the hash the guard makes");
  await assert.rejects(call(pages.show, { workspaceSlug: "intro", pageSlug: "northwind" }), status(404));
});

test("TC-CAL-004 AC-CAL-011 addresses that cannot exist are 404 before the database is asked", async () => {
  const { call, seen } = guard();
  for (const wrong of ["", "A", "a b", "a/b", "..", "x".repeat(61), undefined, ["a"]]) {
    await assert.rejects(call(pages.show, { ...address, pageSlug: wrong }), status(404), String(wrong));
    await assert.rejects(call(pages.show, { ...address, workspaceSlug: wrong }), status(404), String(wrong));
  }
  for (const wrong of ["", "A".repeat(42), "A".repeat(44), `${"A".repeat(42)}!`, undefined]) await assert.rejects(call(links.show, { token: wrong }), status(404), String(wrong));
  assert.deepEqual(seen.hashes, []);
  await call(links.show, secret);
  assert.deepEqual(seen.hashes, [createHash("sha256").update(secret.token).digest("hex")], "only the hash of a link leaves the guard");
});

test("TC-CAL-004 AC-CAL-009 every public route counts by visitor and by target, and refuses when it cannot count", async () => {
  const wanted = { show: [600, 3000], slots: [60, 600], book: [10, 60] };
  const json = { body: "{}", headers: { "content-type": "application/json" } };
  for (const [name, limits] of Object.entries(wanted)) {
    const { call, seen } = guard();
    await call(pages[name], address, name === "book" ? json : {});
    assert.deepEqual(seen.limits.map(({ max }) => max), limits, name);
    assert.ok(seen.limits.every(({ failClosed }) => failClosed === true));
  }
  for (const [name, limits] of Object.entries({ show: [120, 120], slots: [60, 60], reschedule: [10, 10], cancel: [10, 10] })) {
    const { call, seen } = guard();
    await call(links[name], secret, name === "reschedule" ? json : {});
    assert.deepEqual(seen.limits.map(({ max }) => max), limits, name);
  }
  await assert.rejects(guard().call(pages.book, address, { ...json, body: "x".repeat(16 * 1024 + 1) }), status(413));
  await assert.rejects(guard().call(pages.book, address, { body: "a=b", headers: { "content-type": "application/x-www-form-urlencoded" } }), status(415));
});

test("TC-CAL-004 another site's script cannot book, move or cancel", () => {
  const { participants } = service();
  const from = (name, origin) => participants.find(PublicTargets, name).verify(open, { get: () => origin });
  for (const name of [BOOK_ENDPOINT, RESCHEDULE_ENDPOINT, CANCEL_ENDPOINT]) {
    assert.equal(from(name, "https://elsewhere.test"), false, name);
    assert.equal(from(name, "null"), false, name);
    assert.equal(from(name, new URL(process.env.WEB_ORIGIN ?? "http://127.0.0.1:3000").origin), true, name);
  }
});

test("TC-CAL-004 visitors' routes are apart from the members' ones", () => {
  assert.match(Reflect.getMetadata(PATH_METADATA, BookingPagesController), /^api\/v1\/workspaces\/:workspaceId\//);
  for (const controller of [PublicBookingPagesController, BookingLinksController]) assert.match(Reflect.getMetadata(PATH_METADATA, controller), /^public\//);
});

test("TC-CAL-004 AC-CAL-011 a confirmation goes out while the meeting is ahead, any other email only as the newest", () => {
  const now = new Date("2027-01-12T10:00:00Z");
  const meeting = (changes) => ({ sequence: 2, status: "SCHEDULED", startsAt: new Date("2027-01-12T10:00:01Z"), ...changes });
  const step = (kind, sequence, changes) => mailStep({ kind, sequence }, meeting(changes), now);
  assert.equal(step("BOOKED", 0), "send", "it alone has the link, also when a newer email follows");
  assert.equal(step("BOOKED", 2, { status: "CANCELED" }), "drop");
  assert.equal(step("BOOKED", 2, { startsAt: now }), "drop", "the link would open nothing");
  for (const kind of ["INVITED", "CHANGED", "CANCELED", "WITHDRAWN"]) {
    assert.equal(step(kind, 2, { status: "CANCELED" }), "send", kind);
    assert.equal(step(kind, 1), "drop", kind);
    assert.equal(step(kind, 2, { sequence: null }), "drop", kind);
  }
  for (const kind of ["BOOKED", "WITHDRAWN"]) assert.equal(readCustomerMail({ meetingId: id(1), kind, sequence: 0 }).kind, kind);
});

test("TC-CAL-004 AC-CAL-011 a private link is random, and only its hash is kept", async () => {
  const mail = new InvitationMail({}, {}, {});
  const stored = [];
  const tx = { insert: () => ({ values: async (row) => void stored.push(row) }) };
  const urls = [await mail.privateLink(tx, { id: id(1), workspaceId: id(2) }), await mail.privateLink(tx, { id: id(1), workspaceId: id(2) })];
  assert.notEqual(urls[0], urls[1]);
  for (const [n, url] of urls.entries()) {
    const token = /\/book\/manage\/([A-Za-z0-9_-]{43})$/.exec(url)?.[1];
    assert.ok(token);
    assert.deepEqual(stored[n], { workspaceId: id(2), meetingId: id(1), tokenHash: createHash("sha256").update(token).digest() });
  }
});

test("TC-CAL-004 the visitor's emails are complete, and their notes stay in Folio", () => {
  const values = { "workspace.name": "Northwind", "meeting.title": "Visit <b>now</b>", "meeting.time": "Tue 12 Jan 2027, 9:00 AM EST", "meeting.place": "12 Mill Lane", "action.url": "https://app.test/book/manage/x" };
  for (const email of [bookedEmail, withdrawnEmail]) {
    assert.deepEqual(systemEmailIssues(email, email), [], email.key);
    const { subject, text, html } = renderSystemEmail(email, values, email);
    assert.ok(subject.includes("Northwind") && text.includes("9:00 AM EST") && !text.includes("{{") && !html.includes("<b>now</b>"), email.key);
    assert.equal(text.includes("/book/manage/x"), email === bookedEmail, email.key);
    assert.ok(!Object.keys(email.variables).some((name) => /note|email|customer/.test(name)));
  }
  assert.equal(bookingNotes(visit, {}), "Booked by Ada Byron (ada@customer.test)");
  const longest = bookingNotes({ firstName: "x".repeat(200), lastName: "x".repeat(200), email: "x".repeat(254) }, { companyName: "x".repeat(200), phone: "x".repeat(32), topic: "x".repeat(bookingLimits.topic) });
  assert.ok(longest.length <= 5000, "always fits a meeting's notes");
});

test("TC-CAL-004 AC-CAL-010 the lead source is found by key, then by name, and never an archived one", () => {
  const wanted = { key: "BOOKING_PAGE", label: "Booking page" };
  const row = (key, label, archivedAt = null) => ({ key, label, archivedAt });
  assert.equal(knownOption([row("WEB", "Web"), row("BOOKING_PAGE", "Renamed")], wanted), "BOOKING_PAGE");
  assert.equal(knownOption([row("OWN", "booking PAGE")], wanted), "OWN");
  assert.equal(knownOption([row("BOOKING_PAGE", "Booking page", new Date())], wanted), undefined);
  assert.equal(knownOption([], wanted), undefined);
  const renamed = row("BOOKING_PAGE", "Website", new Date());
  assert.equal(knownOption([renamed, row("WEB", "website")], wanted), "WEB", "two active options cannot share a name, so the archived one cannot come back");
  assert.equal(knownOption([renamed, row("WEB", "Web")], wanted), undefined, "its name is free: it is restored");
});

test("TC-CAL-004 a booked meeting starts rules for the lead or contact it is about", () => {
  const { event, record } = eventTriggers["meeting.booked"];
  assert.deepEqual(event, { type: "calendar.meeting-booked", version: 1 });
  const payload = { meetingId: id(1), bookingPageId: id(2), targetType: "lead", targetId: id(3) };
  assert.equal(record({}, id(6), payload, "LEAD"), id(3));
  assert.equal(record({}, id(6), payload, "CONTACT"), null);
  assert.equal(record({}, id(6), { ...payload, targetType: null, targetId: null }, "LEAD"), null);
});
