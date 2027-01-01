import type { TicketStatus } from "@folio/contracts/tickets";
import { outbox, type Transaction } from "../platform/public.js";

/** EVT-support.ticket-created.v1: a ticket was created, by a member, a support inbox or a customer who wrote again. */
export const ticketCreatedEvent = { type: "support.ticket-created", version: 1 } as const;
export interface TicketCreatedPayloadV1 {
  ticketId: string;
}

/** EVT-support.ticket-status-changed.v1: a ticket has another status. Its first status is not a change. */
export const ticketStatusChangedEvent = { type: "support.ticket-status-changed", version: 1 } as const;
export interface TicketStatusChangedPayloadV1 {
  ticketId: string;
  from: TicketStatus;
  to: TicketStatus;
}

/** EVT-support.business-hours-changed.v1: open tickets are due at other times now. */
export const businessHoursChangedEvent = { type: "support.business-hours-changed", version: 1 } as const;
export async function businessHoursChanged(tx: Transaction, actorMembershipId: string) {
  await outbox.add(tx, { ...businessHoursChangedEvent, payload: {}, actorMembershipId });
}

export async function ticketCreated(tx: Transaction, payload: TicketCreatedPayloadV1, actorMembershipId: string | null) {
  await outbox.add(tx, { ...ticketCreatedEvent, payload: { ...payload }, actorMembershipId });
}

export async function ticketStatusChanged(tx: Transaction, payload: TicketStatusChangedPayloadV1, actorMembershipId: string | null) {
  await outbox.add(tx, { ...ticketStatusChangedEvent, payload: { ...payload }, actorMembershipId });
}
