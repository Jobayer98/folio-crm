import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, W, at, intro, startCalendar } from "./calendar-stack.mjs";

const questions = [{ key: "companyName", required: true }, { key: "phone", required: false }, { key: "topic", required: false }];

// TC-CAL-004: whom a booking is about, and what else is written with it.
test("TC-CAL-004 the customer of a booking", async (t) => {
  const calendar = await startCalendar(t, "folio_booking_customers_test");
  const { admin, user, workspace, count, send, ok, refused, rows, one, setHours, savePage, form, book, together, clearLimits } = calendar;
  const [olga, rae, outsider] = [await user("Olga Owner"), await user("Rae Rep"), await user("Otis Out")];
  const ws = await workspace("Fernhill", [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }]);
  const other = await workspace("Harbour", [{ user: outsider, role: "OWNER" }]);
  const { id } = ws;
  const [olgaId, raeId] = ws.memberships;
  await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [id]);
  await setHours(id, rae);
  const page = await savePage(id, rae, { slug: "rae", meetingTypes: [{ ...intro, location: "12 Mill Lane, Leeds", questions }] });
  t.beforeEach(clearLimits);

  const create = async (path, body, workspaceId = id, as = olga) => ok(await send("POST", `${W}/${path}`, { ids: { workspaceId }, as, body }), 201);
  const leads = () => count("select count(*) from leads where workspace_id = $1", [id]);
  let hour = 7;
  let day = 3;
  /** Books the next free hour and returns the meeting as it is stored. */
  const booked = async (change = {}) => {
    hour += 1;
    if (hour > 17) [hour, day] = [8, day + 1];
    const time = at(day, hour);
    ok(await book(page, form(page, time, { answers: { companyName: "Brightside Ltd" }, ...change })), 201);
    return one("select * from meetings where workspace_id = $1 and starts_at = $2", [id, time]);
  };

  await t.test("AC-CAL-010 an address nobody knows becomes a lead of the host, with the source Booking page", async () => {
    const email = "Nora.New@Visitors.test";
    const meeting = await booked({ email, firstName: "Nora", lastName: "New", answers: { companyName: "Brightside Ltd", phone: "020 7946 0018", topic: "Prices\nand dates" } });
    const [lead, ...more] = await rows("select * from leads where workspace_id = $1", [id]);
    assert.equal(more.length, 0);
    assert.deepEqual([lead.first_name, lead.last_name, lead.company_name, lead.normalized_email, lead.phone, lead.source, lead.owner_membership_id, lead.status], ["Nora", "New", "Brightside Ltd", email.toLowerCase(), "+442079460018", "BOOKING_PAGE", raeId, "NEW"]);
    assert.equal((await one("select label from option_set_options v where workspace_id = $1 and key = 'BOOKING_PAGE'", [id])).label, "Booking page");
    assert.deepEqual([meeting.lead_id, meeting.contact_id, meeting.deal_id], [lead.id, null, null]);

    // The meeting, and all that is written with it.
    assert.deepEqual([meeting.title, meeting.location, meeting.time_zone, meeting.organizer_membership_id, meeting.booking_page_id, meeting.booking_type_id, meeting.version], ["Intro call", "12 Mill Lane, Leeds", "Europe/Paris", raeId, page.id, page.types[0].id, 1]);
    assert.equal(meeting.notes, `Booked by Nora New (${email})\nCompany: Brightside Ltd\nPhone: +442079460018\n\nPrices\nand dates`);
    assert.deepEqual([meeting.reminder_minutes, meeting.remind_at], [15, new Date(meeting.starts_at.getTime() - 15 * 60_000)]);
    const people = await rows("select membership_id, email, name, invite_sequence from meeting_attendees where meeting_id = $1 order by email nulls first", [meeting.id]);
    assert.deepEqual(people, [{ membership_id: raeId, email: null, name: null, invite_sequence: null }, { membership_id: null, email, name: "Nora New", invite_sequence: 0 }]);
    const [entry, ...others] = await rows("select * from audit_logs where entity_id = $1", [meeting.id]);
    assert.equal(others.length, 0);
    assert.deepEqual([entry.action, entry.actor_membership_id], ["meeting.scheduled", null]);
    const event = await one("select * from outbox_events where type = 'calendar.meeting-booked' and payload->>'meetingId' = $1", [meeting.id]);
    assert.deepEqual([event.workspace_id, event.payload], [id, { meetingId: meeting.id, bookingPageId: page.id, targetType: "lead", targetId: lead.id }]);
  });

  await t.test("AC-CAL-010 the same new visitor is one lead, also with two forms at the same moment", async () => {
    const before = await leads();
    const email = "twice@visitors.test";
    const answers = { companyName: "Twice" };
    const bodies = [form(page, at(10, 9), { email, answers }), form(page, at(10, 11), { email: email.toUpperCase(), answers })];
    const both = await together([raeId], bodies.map((body) => () => book(page, body)));
    assert.deepEqual(both.map(({ status }) => status), [201, 201]);
    const third = await booked({ email });
    assert.equal(await leads(), before + 1);
    assert.equal(await count("select count(*) from meetings where lead_id = $1", [third.lead_id]), 3);
  });

  await t.test("AC-CAL-010 a contact comes first, then a lead, whoever owns them and however the address is written", async () => {
    const contact = await create("contacts", { lastName: "Shah", email: "Priya@Shah.test", ownerMembershipId: olgaId });
    await create("leads", { lastName: "Shah", email: "priya@shah.test", ownerMembershipId: olgaId });
    const lead = await create("leads", { lastName: "Lindt", email: "leo@lindt.test", ownerMembershipId: olgaId });
    const before = await leads();
    const known = await booked({ email: "PRIYA@shah.test" });
    assert.deepEqual([known.contact_id, known.lead_id], [contact.id, null]);
    const asLead = await booked({ email: "Leo@Lindt.test" });
    assert.deepEqual([asLead.contact_id, asLead.lead_id], [null, lead.id]);
    assert.equal(await leads(), before, "nobody is added");
    assert.equal((await one("select company_name from leads where id = $1", [lead.id])).company_name, null, "nor changed by a stranger's form");
  });

  await t.test("AC-CAL-010 an archived contact or lead is nobody, and another workspace's contact is unknown here", async () => {
    for (const [path, key] of [["contacts", "contactId"], ["leads", "leadId"]]) {
      const email = `old.${path}@visitors.test`;
      const record = await create(path, { lastName: "Old", email });
      assert.ok((await send("DELETE", `${W}/${path}/{${key}}`, { ids: { workspaceId: id, [key]: record.id }, query: `?expectedVersion=${record.version}`, as: olga })).status < 300);
      const before = await leads();
      const meeting = await booked({ email });
      assert.equal(meeting.contact_id, null);
      assert.ok(meeting.lead_id && meeting.lead_id !== record.id, path);
      assert.equal(await leads(), before + 1);
    }
    const foreign = await create("contacts", { lastName: "Foreign", email: "foreign@visitors.test" }, other.id, outsider);
    const meeting = await booked({ email: "foreign@visitors.test" });
    assert.ok(meeting.lead_id && meeting.contact_id === null);
    assert.equal(await count("select count(*) from meetings where contact_id = $1", [foreign.id]), 0);
  });

  await t.test("AC-CAL-010 the answers a type asks are checked, and a refused form leaves nothing", async () => {
    const before = [await leads(), await count("select count(*) from meetings")];
    for (const [answers, field] of [[{}, "answers.companyName"], [{ companyName: " " }, "answers.companyName"], [{ companyName: "A", phone: "12" }, "answers.phone"]]) {
      const answer = await book(page, form(page, at(12, 9), { answers }));
      refused(answer, 400, "INVALID_INPUT");
      assert.deepEqual(Object.keys(answer.body.error.details), [field]);
    }
    assert.deepEqual([await leads(), await count("select count(*) from meetings")], before);
  });

  await t.test("AC-CAL-010 names and answers at their longest are kept whole, and one more is refused", async () => {
    const long = { firstName: "F".repeat(200), lastName: "L".repeat(200), email: `${"e".repeat(64)}@${"d".repeat(63)}.${"d".repeat(63)}.test` };
    const meeting = await booked({ ...long, answers: { companyName: "C".repeat(200), topic: "T".repeat(2000) } });
    assert.ok(meeting.lead_id);
    assert.ok(meeting.notes.endsWith("T".repeat(2000)));
    for (const change of [{ firstName: "F".repeat(201) }, { lastName: "L".repeat(201) }, { answers: { companyName: "C".repeat(201) } }, { answers: { companyName: "C", topic: "T".repeat(2001) } }]) {
      refused(await book(page, form(page, at(12, 9), { answers: { companyName: "C" }, ...change })), 400, "INVALID_INPUT");
    }
  });

  await t.test("TC-CAL-004 BR-CAL-007 without the leads module the meeting is about nobody, and a contact is still found", async () => {
    await admin.query("insert into platform_modules (key, availability) values ('leads', 'PLANNED')");
    try {
      const before = await leads();
      const meeting = await booked({ email: "nolead@visitors.test", lastName: "Nolead" });
      assert.deepEqual([meeting.lead_id, meeting.contact_id], [null, null]);
      assert.match(meeting.notes, /^Booked by Vera Nolead \(nolead@visitors\.test\)/);
      assert.ok((await booked({ email: "priya@shah.test" })).contact_id);
      assert.equal(await leads(), before);
    } finally {
      await admin.query("delete from platform_modules where key = 'leads'");
    }
  });

  await t.test("TC-CAL-004 BR-CAL-007 the lead source cannot be archived while a page is published; afterwards publishing brings it back", async () => {
        const source = async () => one("select v.* from option_set_options v where workspace_id = $1 and key = 'BOOKING_PAGE'", [id]);
    const archive = async () => {
      const { option_set_id: setId, version } = await source();
      return send("POST", `${W}/option-sets/{setId}/options/{key}/archive`, { ids: { workspaceId: id, setId, key: "BOOKING_PAGE" }, as: olga, body: { expectedVersion: version } });
    };
    const used = await archive();
    assert.equal(used.status, 409, JSON.stringify(used.body));
    const closed = await savePage(id, rae, { slug: "rae", active: false, expectedVersion: page.version, meetingTypes: [{ ...intro, id: page.types[0].id, questions }] });
    assert.equal((await archive()).status, 200);
    assert.ok((await source()).archived_at);
    Object.assign(page, await savePage(id, rae, { slug: "rae", expectedVersion: closed.version, meetingTypes: [{ ...intro, id: page.types[0].id, questions }] }));
    assert.equal((await source()).archived_at, null);
  });

  await t.test("TC-CAL-004 BR-CAL-002 the host and who may see the lead read the whole meeting", async () => {
    const list = await send("GET", `${W}/meetings`, { ids: { workspaceId: id }, as: rae, query: `?${new URLSearchParams({ from: at(3, 0).toISOString(), to: new Date(at(3, 0).getTime() + 24 * HOUR).toISOString() })}` });
    const meeting = ok(list)[0];
    assert.deepEqual([meeting.organizerName, meeting.targetName, meeting.customer], ["Rae Rep", "Nora New", { name: "Nora New", email: "Nora.New@Visitors.test" }]);
    assert.equal((await send("GET", `${W}/meetings/{meetingId}`, { ids: { workspaceId: other.id, meetingId: meeting.id }, as: outsider })).status, 404);
  });
});
