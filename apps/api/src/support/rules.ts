import { ticketSubjectLimit, ticketTransitions, type TicketPriority, type TicketStatus } from "@folio/contracts/tickets";
import type { TicketEventType } from "@folio/database/schema/support";

// Decisions about tickets, without a database: what may change into what, and what an event does to a ticket.

/** Days a resolved ticket waits for the customer before it closes (BR-SUP-002; `[OPEN]` until the owner sets it). */
export const AUTO_CLOSE_DAYS = 7;
const DAY_MS = 86_400_000;

/** BR-SUP-001: the number as people say it. */
export const ticketNumber = (value: number) => `T-${value}`;

export const closesAt = (resolvedAt: Date) => new Date(resolvedAt.getTime() + AUTO_CLOSE_DAYS * DAY_MS);

/** Whether a member may change the status by hand (BR-SUP-002). */
export const canMove = (from: TicketStatus, to: TicketStatus) => ticketTransitions[from].includes(to);

/** A New ticket opens when someone takes it; any other keeps its status. */
export const afterAssignment = (status: TicketStatus, assignee: string | null): TicketStatus => (status === "NEW" && assignee !== null ? "OPEN" : status);

/** A New ticket opens with the first reply to the customer. */
export const afterMemberReply = (status: TicketStatus): TicketStatus => (status === "NEW" ? "OPEN" : status);

/** What the customer writing again does: a ticket that waited opens, a closed one stays closed and gets a successor. */
export function afterCustomerMessage(status: TicketStatus): TicketStatus | "FOLLOW_UP" {
  if (status === "CLOSED") return "FOLLOW_UP";
  return status === "PENDING" || status === "RESOLVED" ? "OPEN" : status;
}

/** A conversation's subject as a ticket's: one line of at most 200 characters, or null when nothing is left. */
export function subjectFrom(text: string): string | null {
  const line = text.replace(/[\p{Cc}\p{Cs}\s]+/gu, " ").trim();
  return Array.from(line).slice(0, ticketSubjectLimit).join("").trim() || null;
}

/**
 * Whether an inbox that creates tickets does so for this conversation (BR-SUP-006): the customer wrote after the setting
 * was turned on and after the mailbox was connected. Without the second, the history a new mailbox brings in would
 * become tickets.
 */
export function startsTicket(times: { enabledAt: Date | null; accountSince: Date; receivedAt: Date | null }): boolean {
  if (!times.enabledAt || !times.receivedAt) return false;
  return times.receivedAt >= times.enabledAt && times.receivedAt >= times.accountSince;
}

/** The fields of a ticket a member changes. */
export interface TicketFields {
  subject: string;
  status: TicketStatus;
  priority: TicketPriority;
  category: string | null;
  assigneeMembershipId: string | null;
  teamId: string | null;
}
export interface TicketChange {
  type: TicketEventType;
  from: string | null;
  to: string | null;
}
export type PlannedChange = { next: TicketFields; events: TicketChange[] } | { refused: "TICKET_CLOSED" | "INVALID_TRANSITION" };

const eventOf = {
  subject: "SUBJECT_CHANGED",
  priority: "PRIORITY_CHANGED",
  category: "CATEGORY_CHANGED",
  teamId: "TEAM_CHANGED",
  assigneeMembershipId: "ASSIGNED",
  status: "STATUS_CHANGED",
} as const satisfies Record<keyof TicketFields, TicketEventType>;

/** What differs between two states of a ticket, one entry per field, the status last. */
export function changesBetween(before: TicketFields, after: TicketFields): TicketChange[] {
  return (Object.keys(eventOf) as Array<keyof TicketFields>)
    .filter((field) => before[field] !== after[field])
    .map((field) => ({ type: eventOf[field], from: before[field], to: after[field] }));
}

/**
 * A member's change of a ticket (BR-SUP-002). The assignment counts before the status, so one request can take a New
 * ticket and resolve it. A value equal to the stored one is no change, also on a closed ticket, which takes no other.
 */
export function planChange(current: TicketFields, wanted: { [K in keyof TicketFields]?: TicketFields[K] | undefined }): PlannedChange {
  const pick = <K extends keyof TicketFields>(field: K): TicketFields[K] => (wanted[field] === undefined ? current[field] : (wanted[field] as TicketFields[K]));
  const assigneeMembershipId = pick("assigneeMembershipId");
  const next: TicketFields = {
    subject: pick("subject"),
    priority: pick("priority"),
    category: pick("category"),
    teamId: pick("teamId"),
    assigneeMembershipId,
    status: assigneeMembershipId === current.assigneeMembershipId ? current.status : afterAssignment(current.status, assigneeMembershipId),
  };
  const status = pick("status");
  if (current.status === "CLOSED") return changesBetween(current, { ...next, status }).length ? { refused: "TICKET_CLOSED" } : { next: current, events: [] };
  if (status !== current.status && status !== next.status) {
    if (!canMove(next.status, status)) return { refused: "INVALID_TRANSITION" };
    next.status = status;
  }
  return { next, events: changesBetween(current, next) };
}
