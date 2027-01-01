import { z } from "zod";
import { optionKey } from "./customization.js";

export const ticketStatuses = ["NEW", "OPEN", "PENDING", "RESOLVED", "CLOSED"] as const;
export type TicketStatus = (typeof ticketStatuses)[number];
/** From the least to the most urgent. */
export const ticketPriorities = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type TicketPriority = (typeof ticketPriorities)[number];
export const ticketEventTypes = ["CREATED", "STATUS_CHANGED", "ASSIGNED", "TEAM_CHANGED", "PRIORITY_CHANGED", "CATEGORY_CHANGED", "SUBJECT_CHANGED", "TARGET_MISSED"] as const;
export type TicketEventType = (typeof ticketEventTypes)[number];
/** What a ticket has time limits for (BR-SUP-003). */
export const ticketTargets = ["FIRST_RESPONSE", "RESOLUTION"] as const;
export type TicketTarget = (typeof ticketTargets)[number];
export const ticketActorKinds = ["MEMBER", "CUSTOMER", "SYSTEM"] as const;
export type TicketActorKind = (typeof ticketActorKinds)[number];

/**
 * The status changes a member makes by hand (BR-SUP-002). A New ticket opens with the first reply or assignment, and a
 * Resolved one only with the customer's reply; neither is a choice.
 */
export const ticketTransitions: Record<TicketStatus, readonly TicketStatus[]> = {
  NEW: [],
  OPEN: ["PENDING", "RESOLVED"],
  PENDING: ["OPEN", "RESOLVED"],
  RESOLVED: ["CLOSED"],
  CLOSED: [],
};

export const ticketSubjectLimit = 200;
const version = z.number({ error: "Use the version you loaded." }).int("Use the version you loaded.").max(2147483647, "Use the version you loaded.");
const id = (message: string) => z.uuid({ error: message }).transform((value) => value.toLowerCase());
export const ticketSubject = z
  .string({ error: "Enter a subject." })
  .trim()
  .min(1, "Enter a subject.")
  .refine((value) => Array.from(value).length <= ticketSubjectLimit && !/[\p{Cc}\p{Cs}]/u.test(value), `Use up to ${ticketSubjectLimit} characters on one line.`);

const priority = z.enum(ticketPriorities, "Choose a priority.");
const requester = id("Choose the contact who asked.");
const placement = {
  priority: priority.optional(),
  category: optionKey.nullable().optional(),
  assigneeMembershipId: id("Choose a member.").nullable().optional(),
  teamId: id("Choose a team.").nullable().optional(),
};

/** `createTicket` (BR-SUP-001): a subject and a requester. */
export const createTicketInput = z.strictObject({ subject: ticketSubject, requesterContactId: requester, ...placement });
export type CreateTicketInput = z.infer<typeof createTicketInput>;

/** `createTicketFromConversation`: what is left out comes from the conversation. */
export const createConversationTicketInput = z.strictObject({ subject: ticketSubject.optional(), requesterContactId: requester.optional(), ...placement });
export type CreateConversationTicketInput = z.infer<typeof createConversationTicketInput>;

/** `updateWorkspaceTicket`: expectedVersion plus at least one change. */
export const updateTicketInput = z
  .strictObject({
    expectedVersion: version.min(1, "Use the version you loaded."),
    subject: ticketSubject.optional(),
    status: z.enum(ticketStatuses, "Choose a status.").optional(),
    ...placement,
  })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion"), { message: "Change at least one field.", path: ["body"] });
export type UpdateTicketInput = z.infer<typeof updateTicketInput>;

/** `timeLeft`: the ticket whose next target is due first comes first. */
export const ticketSorts = ["newest", "oldest", "priority", "timeLeft"] as const;
export type TicketSort = (typeof ticketSorts)[number];
export const ticketStatusFilters = ["ACTIVE", "ALL", ...ticketStatuses] as const;
export type TicketStatusFilter = (typeof ticketStatusFilters)[number];
export const ticketAssigneeWords = ["me", "unassigned", "mine-or-unassigned"] as const;

/** `listTickets` query string; values arrive as strings. */
export const listTicketsQuery = z.strictObject({
  cursor: z.string().min(1).max(512).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
  sort: z.enum(ticketSorts).optional(),
  status: z.enum(ticketStatusFilters).optional(),
  priority: priority.optional(),
  assignee: z.union([z.enum(ticketAssigneeWords), id("Choose a member.")], "Use me, unassigned, mine-or-unassigned or a member.").optional(),
  teamId: z.union([z.literal("mine"), id("Choose a team.")], "Use mine or a team.").optional(),
  conversationId: id("Use a conversation's ID.").optional(),
});
export type ListTicketsQuery = z.infer<typeof listTicketsQuery>;

/** `saveInboxTicketSettings` (BR-SUP-006): the whole setting; version 0 is an inbox nobody set up. */
export const saveInboxTicketSettingsInput = z.strictObject({
  expectedVersion: version.min(0, "Use the version you loaded."),
  enabled: z.boolean({ error: "Turn tickets on or off." }),
  defaultPriority: priority,
  teamId: id("Choose a team.").nullable(),
});
export type SaveInboxTicketSettingsInput = z.infer<typeof saveInboxTicketSettingsInput>;

/** The longest target: 1,000 business hours. */
export const targetMinutesLimit = 60_000;
export const holidayLimit = 200;
const targetMinutes = z
  .number({ error: "Enter a time, or leave it empty." })
  .int("Use whole minutes.")
  .min(1, "Use at least one minute.")
  .max(targetMinutesLimit, `Use up to ${targetMinutesLimit / 60} hours.`)
  .nullable();

/** `saveSlaPolicy` (BR-SUP-003): the targets of every priority at once; null is no target. Version 0 is a policy nobody set. */
export const saveSlaPolicyInput = z.strictObject({
  expectedVersion: version.min(0, "Use the version you loaded."),
  targets: z
    .array(z.strictObject({ priority, firstResponseMinutes: targetMinutes, resolutionMinutes: targetMinutes }))
    .refine((targets) => targets.length === ticketPriorities.length && new Set(targets.map((target) => target.priority)).size === ticketPriorities.length, "List each priority once."),
});
export type SaveSlaPolicyInput = z.infer<typeof saveSlaPolicyInput>;

const businessDay = z
  .strictObject({
    weekday: z.number({ error: "Choose a weekday." }).int("Choose a weekday.").min(1, "Choose a weekday.").max(7, "Choose a weekday."),
    startMinute: z.number({ error: "Enter when the day starts." }).int("Use whole minutes.").min(0, "Use a time of the day.").max(1439, "Use a time of the day."),
    endMinute: z.number({ error: "Enter when the day ends." }).int("Use whole minutes.").min(1, "Use a time of the day.").max(1440, "Use a time of the day."),
  })
  .refine((day) => day.startMinute < day.endMinute, { message: "The day must end after it starts.", path: ["endMinute"] });

/** `saveBusinessHours` (BR-SUP-003): minutes after midnight in the workspace's time zone, weekday 1 is Monday. */
export const saveBusinessHoursInput = z.strictObject({
  expectedVersion: version.min(0, "Use the version you loaded."),
  days: z
    .array(businessDay, { error: "Choose the days you work." })
    .min(1, "Choose at least one day.")
    .refine((days) => new Set(days.map((day) => day.weekday)).size === days.length, "List each weekday once.")
    .transform((days) => [...days].sort((a, b) => a.weekday - b.weekday)),
  holidays: z
    .array(z.iso.date({ error: "Use a real day." }), { error: "List the closed days." })
    .max(holidayLimit, `List at most ${holidayLimit} closed days.`)
    .refine((days) => new Set(days).size === days.length, "List each closed day once.")
    .transform((days) => [...days].sort()),
});
export type SaveBusinessHoursInput = z.infer<typeof saveBusinessHoursInput>;

/** Minutes as people write them: "45 min", "4 h", "1 h 30 min". */
export function formatMinutes(total: number): string {
  const [hours, minutes] = [Math.floor(total / 60), total % 60];
  return [hours ? `${hours} h` : "", minutes || !hours ? `${minutes} min` : ""].filter(Boolean).join(" ");
}

/** Reads what `formatMinutes` writes and its usual variants ("4h", "90m"); null for anything else, a bare number included. */
export function parseMinutes(text: string): number | null {
  const match = /^(?:(\d{1,5})\s*(?:h|hours?|hrs?))?\s*(?:(\d{1,5})\s*(?:m|min|mins|minutes?))?$/i.exec(text.trim());
  if (!match || (match[1] === undefined && match[2] === undefined)) return null;
  return Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
}
