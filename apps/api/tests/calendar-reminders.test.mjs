import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { InvitationMail } from "../dist/calendar/invitation-mail.js";
import { CalendarParticipants } from "../dist/calendar/participants.js";
import { ReminderDelivery } from "../dist/calendar/reminder-delivery.js";
import { MergeParticipants } from "../dist/customers/public.js";
import { OptionDefaultReferences } from "../dist/customization/public.js";
import { ErasurePurgers, EventHandlers, Jobs, NotificationSubjects, Participants } from "../dist/platform/public.js";

const DAY = 86_400_000;
const meeting = (changes) => ({ id: "00000000-0000-4000-8000-000000000001", workspaceId: "00000000-0000-4000-8000-000000000002", reminderGeneration: 3, remindAt: new Date(Date.now() + DAY), ...changes });

/** The delivery with a database whose transactions commit at once, and a queue that keeps what it is given. */
function delivery({ schedule } = {}) {
  const queued = [];
  const transactions = [];
  const jobs = new Jobs();
  const database = {
    afterCommit: (work) => work(),
    run: async (options) => {
      transactions.push(options);
      return [];
    },
  };
  const queues = { schedule: schedule ?? (async (job) => void queued.push(job)), restore: async () => true };
  const service = new ReminderDelivery(database, jobs, queues, {}, {});
  service.onModuleInit();
  return { service, queued, transactions, jobs };
}

test("TC-CAL-002 AC-CAL-005 the reminder's job runs at its time, under an ID of that plan", () => {
  const { service, queued } = delivery();
  const planned = meeting();
  service.plan(planned);
  assert.equal(queued.length, 1);
  assert.deepEqual(queued[0].runAt, planned.remindAt);
  assert.equal(queued[0].jobId, `meeting.${planned.id}.3`);
  assert.deepEqual(queued[0].data, { meetingId: planned.id, workspaceId: planned.workspaceId, generation: 3 });
  service.plan(meeting({ reminderGeneration: 4 }));
  assert.notEqual(queued[1].jobId, queued[0].jobId, "a moved meeting gets a job of its own");
});

test("TC-CAL-002 nothing is queued without a reminder or more than a year ahead", () => {
  const { service, queued } = delivery();
  service.plan(meeting({ remindAt: null }));
  service.plan(meeting({ remindAt: new Date(Date.now() + 400 * DAY) }));
  assert.equal(queued.length, 0);
  service.plan(meeting({ remindAt: new Date(Date.now() - 60_000) }));
  assert.equal(queued.length, 1, "one that is already due goes out now");
});

test("TC-CAL-002 a queue that is away does not fail the meeting", async () => {
  const { service } = delivery({ schedule: async () => { throw new Error("redis is away"); } });
  assert.doesNotThrow(() => service.plan(meeting()));
  await new Promise((done) => setImmediate(done));
});

test("TC-CAL-002 a job that is not a reminder's is refused before anything is read", async () => {
  const { jobs, transactions } = delivery();
  const { run } = jobs.handlers.get("calendar.meeting-reminder");
  const good = { meetingId: meeting().id, workspaceId: meeting().workspaceId, generation: 1 };
  for (const wrong of [null, {}, { ...good, meetingId: "x" }, { ...good, workspaceId: undefined }, { ...good, generation: "1" }]) await assert.rejects(run(wrong), /Invalid meeting reminder job/);
  assert.equal(transactions.length, 0);
});

test("TC-CAL-002 lost reminders are looked for under the setting that shows due ones only", async () => {
  const { service, transactions, jobs } = delivery();
  await service.reconcile();
  assert.deepEqual(transactions, [{ systemJob: "meeting-reminders" }]);
  assert.equal(jobs.tasks.get("calendar.reminder-reconciliation").everySeconds, 300);
});

test("TC-CAL-002 Calendar takes part in erasure, merges, notifications and mail under names that stay", () => {
  const participants = new Participants();
  new CalendarParticipants(participants).onModuleInit();
  participants.freeze();
  const names = (kind) => participants.list(kind).map((one) => one.name);
  assert.deepEqual([names(ErasurePurgers), names(MergeParticipants), names(NotificationSubjects)], [["calendar.workspace"], ["calendar.contact-meetings"], ["calendar.meeting"]]);
  assert.deepEqual(names(OptionDefaultReferences), ["calendar.booking-pages"]);
  const handlers = new EventHandlers();
  const registered = [];
  new InvitationMail(handlers, {}, { register: (email) => registered.push(email.key) }).onModuleInit();
  assert.deepEqual(handlers.for("calendar.customer-mail-requested", 1).map(({ name }) => name), ["calendar.customer-email"]);
  assert.deepEqual(registered, ["meeting-invitation", "meeting-changed", "meeting-canceled", "meeting-booked", "booking-canceled"]);
});
