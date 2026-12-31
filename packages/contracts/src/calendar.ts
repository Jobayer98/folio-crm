import { z } from "zod";
import { recordFields, tooEarlyMessage } from "./customers.js";
import { isTimeZone } from "./tenancy.js";

// Browser-safe wire validation for Calendar meetings and working hours, with the rules forms and the API share. The API
// re-validates with these schemas and enforces what needs the clock, the actor or the stored meeting.

export const meetingStatuses = ["SCHEDULED", "COMPLETED", "NO_SHOW", "CANCELED"] as const;
export type MeetingStatus = (typeof meetingStatuses)[number];
/** BR-CAL-003: where a scheduled meeting can go; nothing leads back. */
export const meetingOutcomes = ["COMPLETED", "NO_SHOW", "CANCELED"] as const;
export type MeetingOutcome = (typeof meetingOutcomes)[number];
/** The records a meeting can be about, as the API names them. */
export const meetingTargetTypes = ["lead", "contact", "deal"] as const;
export type MeetingTargetType = (typeof meetingTargetTypes)[number];

/** BR-CAL-004: how many minutes before the start attendees are reminded; 0 is at the start. */
export const reminderMinuteOptions = [0, 5, 15, 30, 60] as const;
export const defaultReminderMinutes = 15;

const MINUTE = 60_000;
export const minMeetingMinutes = 5;
export const maxMeetingMinutes = 12 * 60;
export const maxAttendees = 20;
/** The longest stretch one calendar request covers: a month view of six weeks, and the hour a clock change adds. */
export const maxCalendarDays = 45;
/** Separate stretches of working hours on one day. */
export const maxHoursPerDay = 4;

export const meetingTimeMessage = "Enter a date and time.";
export const endBeforeStartMessage = "The end must be after the start.";
export const tooShortMessage = "A meeting lasts at least 5 minutes.";
export const tooLongMessage = "A meeting lasts at most 12 hours.";
export const attendeesMessage = "Choose 1 to 20 team members.";
export const oneTargetMessage = "Link one lead, contact or deal, or none.";

/** What is wrong with a meeting's length (BR-CAL-001), or null. Elapsed time, so a clock change does not matter. */
export function meetingTimeProblem(startsAt: Date, endsAt: Date): string | null {
  const minutes = (endsAt.getTime() - startsAt.getTime()) / MINUTE;
  if (minutes <= 0) return endBeforeStartMessage;
  if (minutes < minMeetingMinutes) return tooShortMessage;
  return minutes > maxMeetingMinutes ? tooLongMessage : null;
}

const { requiredText, optionalText, version } = recordFields;

const uuid = (message: string) =>
  z
    .string({ error: message })
    .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, message)
    .transform((value) => value.toLowerCase());

/** Control characters other than a line break, or unpaired surrogates (as for other free-text fields). */
const controlExceptNewline = (value: string) =>
  /\p{Cs}/u.test(value) ||
  Array.from(value).some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f);
  });

/** 1 January 2000 as it begins in the zone furthest ahead, as for activities: a completed meeting becomes one. */
const earliestMs = Date.parse("2000-01-01T00:00:00+14:00");
/** An offset can carry a time out of the four-digit years, which the database does not read. */
const earliestReadableMs = Date.parse("1000-01-01T00:00:00Z");
const latestReadableMs = Date.parse("9999-12-31T00:00:00Z");
const instant = z.iso
  .datetime({ offset: true, error: meetingTimeMessage })
  .refine((value) => !(Date.parse(value) < earliestMs), tooEarlyMessage)
  .refine((value) => !(Date.parse(value) >= latestReadableMs), meetingTimeMessage);
const timeZone = z.string({ error: "Choose a time zone." }).max(64, "Choose a valid time zone.").refine(isTimeZone, "Choose a valid time zone.");
const title = requiredText(200, "a title");
/** An address or a link, one line. */
const location = optionalText(500);
const notesMessage = "Use up to 5,000 characters.";
const notes = z
  .string({ error: notesMessage })
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .refine((value) => Array.from(value).length <= 5000 && !controlExceptNewline(value), notesMessage)
  .transform((value) => (value === "" ? null : value))
  .nullable();
const attendeeMembershipIds = z
  .array(uuid("Choose members of this workspace."), { error: attendeesMessage })
  .min(1, attendeesMessage)
  .max(maxAttendees, attendeesMessage)
  .refine((ids) => new Set(ids).size === ids.length, "Choose each member once.");
const target = z.strictObject(
  { type: z.enum(meetingTargetTypes, { error: oneTargetMessage }), id: uuid("Choose a record.") },
  { error: oneTargetMessage },
);
const reminderMinutes = z.union(
  reminderMinuteOptions.map((minutes) => z.literal(minutes)) as [z.ZodLiteral<0>, ...z.ZodLiteral<5 | 15 | 30 | 60>[]],
  { error: "Choose 0, 5, 15, 30 or 60 minutes before." },
);

/** Single-field rules for inline validation in the meeting dialog. */
export const meetingFieldRules = { title, location, notes };

function checkTime(input: { startsAt?: string | undefined; endsAt?: string | undefined }, ctx: z.RefinementCtx) {
  if (input.startsAt === undefined || input.endsAt === undefined) return;
  const problem = meetingTimeProblem(new Date(input.startsAt), new Date(input.endsAt));
  if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["endsAt"] });
}

/**
 * `createMeeting`: a title, a start, an end and a time zone. Without attendees it is the caller's own; without a
 * reminder time, 15 minutes. `inviteCustomer` emails the linked lead or contact, or the deal's primary contact.
 */
export const createMeetingInput = z
  .strictObject({
    title,
    startsAt: instant,
    endsAt: instant,
    timeZone,
    location: location.optional(),
    notes: notes.optional(),
    attendeeMembershipIds: attendeeMembershipIds.optional(),
    target: target.optional(),
    reminderMinutes: reminderMinutes.optional(),
    inviteCustomer: z.boolean({ error: "Use true or false." }).optional(),
  })
  .superRefine(checkTime)
  .refine((input) => !(input.inviteCustomer && !input.target), { message: "Link a lead, contact or deal to invite the customer.", path: ["inviteCustomer"] });
export type CreateMeetingInput = z.infer<typeof createMeetingInput>;

/** `updateMeeting`: expectedVersion and at least one field. A new time comes with both ends; the linked record stays. */
export const updateMeetingInput = z
  .strictObject({
    expectedVersion: version,
    title: title.optional(),
    startsAt: instant.optional(),
    endsAt: instant.optional(),
    timeZone: timeZone.optional(),
    location: location.optional(),
    notes: notes.optional(),
    attendeeMembershipIds: attendeeMembershipIds.optional(),
    reminderMinutes: reminderMinutes.optional(),
    inviteCustomer: z.literal(true, { error: "An invitation that was sent can't be taken back. Cancel the meeting instead." }).optional(),
  })
  .superRefine(checkTime)
  .superRefine((input, ctx) => {
    if ((input.startsAt === undefined) !== (input.endsAt === undefined)) {
      ctx.addIssue({ code: "custom", message: "Give both the start and the end.", path: [input.startsAt === undefined ? "startsAt" : "endsAt"] });
    }
  })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion"), { message: "Change at least one field." });
export type UpdateMeetingInput = z.infer<typeof updateMeetingInput>;

/** `setMeetingOutcome`. */
export const meetingOutcomeInput = z.strictObject({
  expectedVersion: version,
  outcome: z.enum(meetingOutcomes, { error: "Choose completed, no-show or canceled." }),
});
export type MeetingOutcomeInput = z.infer<typeof meetingOutcomeInput>;

const rangeInstant = z.iso
  .datetime({ offset: true, error: meetingTimeMessage })
  .refine((value) => !(Date.parse(value) < earliestReadableMs || Date.parse(value) >= latestReadableMs), meetingTimeMessage);

/**
 * `listMeetings` query string: the meetings that touch `[from, to)` of the caller, of up to 20 members (IDs separated by
 * commas) or of one team.
 */
export const listMeetingsQuery = z
  .strictObject({
    from: rangeInstant,
    to: rangeInstant,
    memberIds: z
      .string()
      .transform((value) => value.split(","))
      .pipe(z.array(uuid("Use member IDs separated by commas.")).max(maxAttendees, "Choose up to 20 members."))
      .transform((ids) => [...new Set(ids)])
      .optional(),
    teamId: uuid("Choose a team.").optional(),
  })
  .superRefine((query, ctx) => {
    const span = Date.parse(query.to) - Date.parse(query.from);
    if (span <= 0) ctx.addIssue({ code: "custom", message: "The end must be after the start.", path: ["to"] });
    else if (span > maxCalendarDays * 24 * 60 * MINUTE) ctx.addIssue({ code: "custom", message: `Ask for at most ${maxCalendarDays} days.`, path: ["to"] });
    if (query.memberIds && query.teamId) ctx.addIssue({ code: "custom", message: "Choose members or a team, not both.", path: ["teamId"] });
  });
export type ListMeetingsQuery = z.infer<typeof listMeetingsQuery>;

// Working hours. Times are minutes from midnight on the wall clock of the member's zone, so a clock change moves nothing.

/** One stretch of a weekday: 1 is Monday, 7 Sunday; an end of 1440 is midnight. */
export interface WorkingHours {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

/** What is wrong with a week of working hours, or null: each stretch ends after it starts and none meet on a day. */
export function workingHoursProblem(hours: readonly WorkingHours[]): string | null {
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    const day = hours.filter((stretch) => stretch.weekday === weekday).sort((a, b) => a.startMinute - b.startMinute);
    if (day.length > maxHoursPerDay) return `Use up to ${maxHoursPerDay} separate times a day.`;
    let end = -1;
    for (const stretch of day) {
      if (stretch.endMinute <= stretch.startMinute) return "Each end must be after its start.";
      if (stretch.startMinute <= end) return "Times on the same day must not overlap or touch.";
      end = stretch.endMinute;
    }
  }
  return null;
}

const wholeBetween = (min: number, max: number, message: string) => z.number({ error: message }).int(message).min(min, message).max(max, message);

/** `setAvailability`: the caller's whole week. No stretches means no working hours. */
export const setAvailabilityInput = z.strictObject({
  timeZone,
  hours: z
    .array(
      z.strictObject({
        weekday: wholeBetween(1, 7, "Choose a weekday."),
        startMinute: wholeBetween(0, 1439, "Choose a start time."),
        endMinute: wholeBetween(1, 1440, "Choose an end time."),
      }),
      { error: "Give the working hours of the week." },
    )
    .max(7 * maxHoursPerDay, `Use up to ${maxHoursPerDay} separate times a day.`)
    .superRefine((hours, ctx) => {
      const problem = workingHoursProblem(hours);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    }),
});
export type SetAvailabilityInput = z.infer<typeof setAvailabilityInput>;

/** `startCalendarConnection`: the caller's own calendar at a provider this server offers. */
export const startCalendarConnectionInput = z.strictObject({
  provider: z
    .string({ error: "Choose a provider." })
    .max(50, "Choose a provider.")
    .regex(/^[a-z]+(-[a-z]+)*$/, "Choose a provider."),
});
export type StartCalendarConnectionInput = z.infer<typeof startCalendarConnectionInput>;

/** `reauthorizeCalendar` and `disconnectCalendar`. */
export const calendarVersionInput = z.strictObject({ expectedVersion: version });
export type CalendarVersionInput = z.infer<typeof calendarVersionInput>;

/** How a linked calendar is doing. `DELAYED`: the last sync failed and Folio goes on trying. */
export const calendarHealths = ["CONNECTING", "OK", "DELAYED", "NEEDS_REAUTH", "SUSPENDED"] as const;
export type CalendarHealth = (typeof calendarHealths)[number];
