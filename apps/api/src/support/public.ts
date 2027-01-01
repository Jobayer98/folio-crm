// Support's public interface. Other contexts import only from here.
export { ticketCreatedEvent, ticketStatusChangedEvent, type TicketCreatedPayloadV1, type TicketStatusChangedPayloadV1 } from "./events.js";
// The public API sends a new ticket to the workspace's own webhooks.
export { SupportReports } from "./report.js";
export { Tickets, type StoredTicket } from "./tickets.js";
