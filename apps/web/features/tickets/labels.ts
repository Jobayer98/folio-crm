import { ApiFailure, failureMessage, failureReference } from "../tenancy/public";
import type { Ticket, TicketEvent, TicketPriority, TicketStatus } from "./api";
import type { TicketView } from "./filters";

export const ticketsDescription = "Customer problems after the sale. Replies go out through the linked conversation.";

export const ticketStatus: Record<TicketStatus, { label: string; tone: "info" | "accent" | "warning" | "success" | "neutral" }> = {
  NEW: { label: "New", tone: "info" },
  OPEN: { label: "Open", tone: "accent" },
  PENDING: { label: "Pending", tone: "warning" },
  RESOLVED: { label: "Resolved", tone: "success" },
  CLOSED: { label: "Closed", tone: "neutral" },
};

export const ticketPriority: Record<TicketPriority, { label: string; tone: "outline" | "neutral" | "warning" | "danger" }> = {
  LOW: { label: "Low", tone: "outline" },
  NORMAL: { label: "Normal", tone: "neutral" },
  HIGH: { label: "High", tone: "warning" },
  URGENT: { label: "Urgent", tone: "danger" },
};
export const priorityOptions = (["URGENT", "HIGH", "NORMAL", "LOW"] as const).map((value) => ({ value, label: ticketPriority[value].label }));

/** Statuses as a filter; the first is what a list shows by itself. */
export const statusOptions = [
  { value: "ACTIVE", label: "New, open or pending" },
  ...(["NEW", "OPEN", "PENDING", "RESOLVED", "CLOSED"] as const).map((value) => ({ value, label: ticketStatus[value].label })),
  { value: "ALL", label: "Any status" },
];

export const viewLabel: Record<TicketView, string> = { mine: "Mine and unassigned", team: "My teams", open: "All open", resolved: "Resolved", closed: "Closed" };

/** What a view says when it holds nothing. */
export const emptyView: Record<TicketView, { title: string; text: string }> = {
  mine: { title: "No open tickets", text: "New tickets from support inboxes and from conversations show here." },
  team: { title: "No open tickets for your teams", text: "Tickets given to a team you belong to show here." },
  open: { title: "No open tickets", text: "New tickets from support inboxes and from conversations show here." },
  resolved: { title: "No resolved tickets", text: "A resolved ticket waits here for the customer before it closes." },
  closed: { title: "No closed tickets", text: "Closed tickets stay here for reference." },
};

/** The button that moves a ticket to a status by hand. */
export const moveLabel: Record<TicketStatus, string> = { NEW: "", OPEN: "Set to open", PENDING: "Wait for customer", RESOLVED: "Resolve", CLOSED: "Close ticket" };

/** The person who asked, as this member may know them. */
export const requesterName = ({ requester }: Ticket) => requester.name ?? (requester.restricted ? "A contact you can't see" : "Unnamed contact");

/** One line of the history, such as "Priority changed from Normal to High". */
export function eventText(event: TicketEvent, categoryLabel: (key: string | null) => string | null): string {
  const between = (name: string, value: (raw: string | null, given: string | null) => string) =>
    `${name} changed from ${value(event.from, event.fromName)} to ${value(event.to, event.toName)}`;
  switch (event.type) {
    case "CREATED":
      return "Ticket created";
    case "ASSIGNED":
      return event.to ? `Assigned to ${event.toName ?? "a former member"}` : `Unassigned from ${event.fromName ?? "a former member"}`;
    case "TEAM_CHANGED":
      return event.to ? `Given to team ${event.toName ?? "that was deleted"}` : `Taken from team ${event.fromName ?? "that was deleted"}`;
    case "STATUS_CHANGED":
      return between("Status", (raw) => ticketStatus[raw as TicketStatus]?.label ?? "none");
    case "PRIORITY_CHANGED":
      return between("Priority", (raw) => ticketPriority[raw as TicketPriority]?.label ?? "none");
    case "CATEGORY_CHANGED":
      return between("Category", (raw) => categoryLabel(raw) ?? "none");
    case "TARGET_MISSED":
      return event.to === "FIRST_RESPONSE" ? "Target for the first reply missed" : "Target for the solution missed";
    case "SUBJECT_CHANGED":
      return `Subject changed to “${event.to ?? ""}”`;
  }
}

/** Who caused a change. */
export const eventActor = ({ actorKind, actorName }: TicketEvent) =>
  actorKind === "CUSTOMER" ? "The customer" : actorKind === "SYSTEM" ? "Folio" : (actorName ?? "Former member");

const messages: Record<string, string> = {
  VERSION_CONFLICT: "Someone else changed this ticket. The latest version is shown; try again.",
  TICKET_CLOSED: "This ticket is closed and no longer changes. If the customer writes again, a new ticket starts.",
  INVALID_TRANSITION: "The ticket changed meanwhile and can't move to this status.",
  CONVERSATION_HAS_TICKET: "This conversation already has a ticket that you can't see. Ask an owner or admin.",
  CONTACT_ARCHIVED: "This contact is archived. Restore it or choose another one.",
  NOT_FOUND: "This ticket is no longer available, or you can no longer see it.",
};

/** A failed ticket command in words, with its reference; null without a failure. */
export function ticketFailure(error: unknown): { message: string; requestId?: string | undefined; tone: "warning" | "danger" } | null {
  if (!error) return null;
  const refusal = error instanceof ApiFailure ? error : undefined;
  const detail = refusal?.code === "INVALID_INPUT" ? Object.values(refusal.details)[0] : undefined;
  return {
    message: (refusal && messages[refusal.code]) ?? detail ?? failureMessage(error),
    requestId: failureReference(error),
    tone: refusal && refusal.status < 500 ? "warning" : "danger",
  };
}
