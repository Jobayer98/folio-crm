import { request, type Schema } from "../tenancy/public";

export type Ticket = Schema["Ticket"];
export type TicketDetail = Schema["TicketDetail"];
export type TicketEvent = Schema["TicketEvent"];
export type TicketStatus = Ticket["status"];
export type TicketPriority = Ticket["priority"];
export type TicketPage = Schema["TicketListResponse"];
export type CreateTicketBody = Schema["CreateTicketInput"];
export type CreateConversationTicketBody = Schema["CreateConversationTicketInput"];
export type TicketChanges = Omit<Schema["UpdateTicketInput"], "expectedVersion">;
export type TicketClock = NonNullable<Ticket["resolution"]>;
export type SupportSettings = Schema["SupportSettings"];
export type SaveSlaPolicyBody = Schema["SaveSlaPolicyInput"];
export type SaveBusinessHoursBody = Schema["SaveBusinessHoursInput"];
export type InboxTicketSettings = Schema["InboxTicketSettings"];

const at = (workspaceId: string, path: string) => `/api/v1/workspaces/${workspaceId}${path}`;

/** Support tickets through the shared workspace transport. */
export const ticketsApi = {
  list: (workspaceId: string, query: Record<string, string>, cursor: string | null, signal?: AbortSignal) =>
    request<TicketPage>(at(workspaceId, `/tickets?${new URLSearchParams({ ...query, ...(cursor ? { cursor } : {}) })}`), { signal }),
  get: (workspaceId: string, ticketId: string, signal?: AbortSignal) =>
    request<Schema["TicketDetailResponse"]>(at(workspaceId, `/tickets/${ticketId}`), { signal }).then((r) => r.data),
  create: (workspaceId: string, body: CreateTicketBody) => request<Schema["TicketResponse"]>(at(workspaceId, "/tickets"), { method: "POST", body }).then((r) => r.data),
  /** Answers the ticket the conversation already has, if there is one. */
  createFromConversation: (workspaceId: string, conversationId: string, body: CreateConversationTicketBody) =>
    request<Schema["TicketResponse"]>(at(workspaceId, `/conversations/${conversationId}/ticket`), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, { id, version }: Pick<Ticket, "id" | "version">, changes: TicketChanges) =>
    request<Schema["TicketResponse"]>(at(workspaceId, `/tickets/${id}`), { method: "PATCH", body: { expectedVersion: version, ...changes } }).then((r) => r.data),
  inboxSettings: (workspaceId: string, inboxId: string, signal?: AbortSignal) =>
    request<Schema["InboxTicketSettingsResponse"]>(at(workspaceId, `/inboxes/${inboxId}/tickets`), { signal }).then((r) => r.data),
  saveInboxSettings: (workspaceId: string, inboxId: string, body: Schema["SaveInboxTicketSettingsInput"]) =>
    request<Schema["InboxTicketSettingsResponse"]>(at(workspaceId, `/inboxes/${inboxId}/tickets`), { method: "PUT", body }).then((r) => r.data),
  supportSettings: (workspaceId: string, signal?: AbortSignal) => request<Schema["SupportSettingsResponse"]>(at(workspaceId, "/support/settings"), { signal }).then((r) => r.data),
  saveTargets: (workspaceId: string, body: SaveSlaPolicyBody) =>
    request<Schema["SupportSettingsResponse"]>(at(workspaceId, "/support/settings/targets"), { method: "PUT", body }).then((r) => r.data),
  saveBusinessHours: (workspaceId: string, body: SaveBusinessHoursBody) =>
    request<Schema["SupportSettingsResponse"]>(at(workspaceId, "/support/settings/business-hours"), { method: "PUT", body }).then((r) => r.data),
};
