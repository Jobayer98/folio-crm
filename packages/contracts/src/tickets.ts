import { z } from "zod";
import { optionKey } from "./customization.js";

export const ticketStatuses = ["NEW", "OPEN", "PENDING", "RESOLVED", "CLOSED"] as const;
export type TicketStatus = (typeof ticketStatuses)[number];
/** From the least to the most urgent. */
export const ticketPriorities = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type TicketPriority = (typeof ticketPriorities)[number];
export const ticketEventTypes = ["CREATED", "STATUS_CHANGED", "ASSIGNED", "TEAM_CHANGED", "PRIORITY_CHANGED", "CATEGORY_CHANGED", "SUBJECT_CHANGED"] as const;
export type TicketEventType = (typeof ticketEventTypes)[number];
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

export const ticketSorts = ["newest", "oldest", "priority"] as const;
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
