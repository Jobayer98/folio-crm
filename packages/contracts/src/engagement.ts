import { z } from "zod";
import { archiveCompanyQuery, recordFields, tooEarlyMessage } from "./customers.js";

// Browser-safe wire validation for Engagement activities (BR-ENG-010). The API re-validates with these same schemas and
// enforces what needs the clock, the target or the stored activity (future limit, visibility, authorship, versions);
// database constraints back the durable invariants.

export const activityTypes = ["CALL", "EMAIL", "MEETING", "NOTE"] as const;
export type ActivityType = (typeof activityTypes)[number];
/** The records an activity can be logged on, as the API names them. */
export const activityTargetTypes = ["lead", "contact", "company", "deal"] as const;
export type ActivityTargetType = (typeof activityTargetTypes)[number];

/** BR-ENG-010: an activity may be dated at most this far ahead of the server's clock. */
export const activityFutureLimitMs = 5 * 60 * 1000;
export const occurredAtMessage = "Enter a date and time.";
export const futureMessage = "Choose a time no more than 5 minutes from now.";
export const descriptionMessage = "Use up to 5,000 characters.";
/**
 * BR-ENG-010: 1 January 2000 as it begins in the zone furthest ahead (UTC+14), so no zone's 1 January is refused.
 * Forms hold the typed date to `earliestDate` in the workspace's own zone.
 */
const earliestOccurredAtMs = Date.parse("2000-01-01T00:00:00+14:00");

const { requiredText, version } = recordFields;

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

const type = z.enum(activityTypes, { error: "Choose call, email, meeting or note." });
/** BR-ENG-010: a single-line subject of 1–200 code points. */
const subject = requiredText(200, "a subject");
/** BR-ENG-010: plain text up to 5,000 code points, line breaks kept; empty means none and null clears. */
const description = z
  .string({ error: descriptionMessage })
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .refine((value) => Array.from(value).length <= 5000 && !controlExceptNewline(value), descriptionMessage)
  .transform((value) => (value === "" ? null : value))
  .nullable();
/** An ISO 8601 instant with its offset, such as 2027-03-01T09:30:00Z; the future limit is the API's. */
const occurredAt = z.iso
  .datetime({ offset: true, error: occurredAtMessage })
  // An unreadable value compares as false here, so it is reported only as unreadable.
  .refine((value) => !(Date.parse(value) < earliestOccurredAtMs), tooEarlyMessage);
const target = z.strictObject(
  { type: z.enum(activityTargetTypes, { error: "Choose a lead, contact, company or deal." }), id: uuid("Choose a record.") },
  { error: "Choose the record this activity is about." },
);

/** Single-field rules for inline validation in the quick log form. */
export const activityFieldRules = { subject, description };

/** `logActivity`: a type, a subject and exactly one target; occurredAt defaults to now. */
export const logActivityInput = z.strictObject({
  type,
  subject,
  description: description.optional(),
  occurredAt: occurredAt.optional(),
  target,
});
export type LogActivityInput = z.infer<typeof logActivityInput>;

/** `updateActivity`: expectedVersion plus at least one of the author's editable fields (BR-ENG-012). */
export const updateActivityInput = z
  .strictObject({
    expectedVersion: version,
    type: type.optional(),
    subject: subject.optional(),
    description: description.optional(),
    occurredAt: occurredAt.optional(),
  })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion"), { message: "Change at least one field." });
export type UpdateActivityInput = z.infer<typeof updateActivityInput>;

/** `archiveActivity` query string. */
export const archiveActivityQuery = archiveCompanyQuery;

/** `getTimeline` query string: one record, newest activity first. */
export const timelineQuery = z.strictObject({
  targetType: z.enum(activityTargetTypes, { error: "Choose a lead, contact, company or deal." }),
  targetId: uuid("Choose a record."),
  cursor: recordFields.cursor,
  limit: recordFields.limit,
});
export type TimelineQuery = z.infer<typeof timelineQuery>;

// Tasks (BR-ENG-013 to BR-ENG-016). The API re-validates with these schemas and enforces what needs the actor, the
// target or the stored task (assignee policy, visibility, edit rights, transitions, versions).

export const taskPriorities = ["LOW", "NORMAL", "HIGH"] as const;
export type TaskPriority = (typeof taskPriorities)[number];
export const taskStatuses = ["PENDING", "COMPLETED", "CANCELLED"] as const;
export type TaskStatus = (typeof taskStatuses)[number];
export const dueAtMessage = "Enter a due date and time.";

const priority = z.enum(taskPriorities, { error: "Choose low, normal or high." });
/** BR-ENG-015: a single-line title of 1–200 code points. */
const title = requiredText(200, "a title");
/** BR-ENG-015: required; an ISO 8601 instant with its offset. */
const dueAt = z.iso.datetime({ offset: true, error: dueAtMessage });
const assigneeMembershipId = uuid("Choose an assignee.");

// Reminders (BR-ENG-017). The clock decides the limits, so the API applies them; forms use the same function.

export const reminderStatuses = ["SCHEDULED", "SENT", "CANCELLED", "FAILED"] as const;
export type ReminderStatus = (typeof reminderStatuses)[number];
export const reminderCancelReasons = ["member", "reassigned", "task_finished", "assignee_inactive", "target_not_visible", "workspace_suspended"] as const;
export type ReminderCancelReason = (typeof reminderCancelReasons)[number];
/** BR-ENG-017: a task holds at most this many Scheduled reminders. */
export const maxReminders = 5;
export const remindAtMessage = "Enter a date and time for the reminder.";
export const remindTooSoonMessage = "Choose a time at least 1 minute from now.";
export const remindTooLateMessage = "Choose a time within the next year.";

/** What is wrong with a reminder time at `now`, or null: at least 1 minute and at most 1 calendar year ahead. */
export function remindAtProblem(remindAt: Date, now: Date): string | null {
  if (remindAt.getTime() < now.getTime() + 60_000) return remindTooSoonMessage;
  const latest = new Date(now);
  latest.setUTCFullYear(latest.getUTCFullYear() + 1);
  return remindAt.getTime() > latest.getTime() ? remindTooLateMessage : null;
}

const remindAt = z.iso.datetime({ offset: true, error: remindAtMessage });

/** `addReminder` and `rescheduleReminder`; expectedVersion is the task's version. */
export const reminderInput = z.strictObject({ expectedVersion: version, remindAt });

/** `cancelReminder` query string; expectedVersion is the task's version. */
export const cancelReminderQuery = archiveCompanyQuery;

/** Single-field rules for inline validation in the task dialog. */
export const taskFieldRules = { title, description };

/** `createTask`: a title, a due time and exactly one target; priority defaults to Normal and the assignee to the caller. */
export const createTaskInput = z.strictObject({
  title,
  description: description.optional(),
  dueAt,
  priority: priority.optional(),
  assigneeMembershipId: assigneeMembershipId.optional(),
  target,
  reminders: z.array(remindAt).max(maxReminders, `Add up to ${maxReminders} reminders.`).optional(),
});
export type CreateTaskInput = z.infer<typeof createTaskInput>;

/** `updateTask`: expectedVersion plus at least one field; the target never changes. */
export const updateTaskInput = z
  .strictObject({
    expectedVersion: version,
    title: title.optional(),
    description: description.optional(),
    dueAt: dueAt.optional(),
    priority: priority.optional(),
    assigneeMembershipId: assigneeMembershipId.optional(),
  })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion"), { message: "Change at least one field." });
export type UpdateTaskInput = z.infer<typeof updateTaskInput>;

/** `completeTask`, `cancelTask`, `reopenTask`. */
export const taskTransitionInput = z.strictObject({ expectedVersion: version });

/**
 * `listTasks` query string. `assignee` is `me` or a membership ID; a target is named by both `targetType` and
 * `targetId` or by neither. `unassigned=true` lists the onboarding tasks nobody has yet. Soonest due first.
 */
export const listTasksQuery = z
  .strictObject({
    assignee: z.union([z.literal("me"), uuid("Use me or a member ID.")], { error: "Use me or a member ID." }).optional(),
    unassigned: z.literal("true", { error: "Use true or leave it out." }).optional(),
    status: z.enum(taskStatuses, { error: "Choose pending, completed or cancelled." }).optional(),
    priority: priority.optional(),
    dueFrom: z.iso.datetime({ offset: true, error: "Enter a date and time." }).optional(),
    dueTo: z.iso.datetime({ offset: true, error: "Enter a date and time." }).optional(),
    targetType: z.enum(activityTargetTypes, { error: "Choose a lead, contact, company or deal." }).optional(),
    targetId: uuid("Choose a record.").optional(),
    cursor: recordFields.cursor,
    limit: recordFields.limit,
  })
  .refine((query) => (query.targetType === undefined) === (query.targetId === undefined), {
    message: "Name both the record type and the record.",
    path: ["targetId"],
  })
  .refine((query) => !(query.unassigned && query.assignee), {
    message: "Ask for unassigned tasks or for one member's, not both.",
    path: ["unassigned"],
  })
  .refine((query) => !(query.dueFrom && query.dueTo && Date.parse(query.dueFrom) > Date.parse(query.dueTo)), {
    message: "The start must not be after the end.",
    path: ["dueTo"],
  });
export type ListTasksQuery = z.infer<typeof listTasksQuery>;
