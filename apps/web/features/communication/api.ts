import { request, type Schema } from "../tenancy/public";

export type ChannelAccount = Schema["ChannelAccountView"];
export type MailboxProvider = Schema["MailboxProvider"];
export type Inbox = Schema["InboxView"];
export type ConversationListItem = Schema["ConversationListItem"];
export type ConversationDetail = Schema["ConversationDetail"];
export type ConversationMessage = Schema["ConversationMessage"];
export type ConversationCounts = Schema["ConversationCounts"];
export type SendingAccount = Schema["SendingAccount"];
export type QueuedEmail = Schema["QueuedEmail"];
export type MessageTemplate = Schema["MessageTemplate"];
export type ConversationStatus = ConversationDetail["status"];
export type LinkedRecordType = Schema["LinkConversationInput"]["recordType"];

/** One list's filter, as the server reads it; empty values are left out of the address. */
export interface ConversationFilter {
  inboxId?: string | undefined;
  accountId?: string | undefined;
  status?: string | undefined;
  assignee?: "me" | "none" | undefined;
  matched?: "true" | "false" | undefined;
  q?: string | undefined;
  recordType?: LinkedRecordType | "DEAL" | undefined;
  recordId?: string | undefined;
}

const at = (workspaceId: string, rest: string) => `/api/v1/workspaces/${workspaceId}${rest}`;

export const communicationApi = {
  providers: (workspaceId: string, signal?: AbortSignal) =>
    request<Schema["MailboxProviderListResponse"]>(at(workspaceId, "/channel-accounts/providers"), { signal }).then((r) => r.data),
  accounts: (workspaceId: string, signal?: AbortSignal) =>
    request<Schema["ChannelAccountListResponse"]>(at(workspaceId, "/channel-accounts"), { signal }).then((r) => r.data),
  connect: (workspaceId: string, body: Schema["StartMailboxConnectionInput"]) =>
    request<Schema["MailboxConnectionStartResponse"]>(at(workspaceId, "/channel-accounts/connect"), { method: "POST", body }).then((r) => r.data),
  /** Pause, resume or disconnect one mailbox at the version the member saw. */
  act: (workspaceId: string, accountId: string, action: "pause" | "resume" | "disconnect", expectedVersion: number) =>
    request<Schema["ChannelAccountResponse"]>(at(workspaceId, `/channel-accounts/${accountId}/${action}`), {
      method: "POST",
      body: { expectedVersion },
    }).then((r) => r.data),
  inboxes: (workspaceId: string, signal?: AbortSignal) =>
    request<Schema["InboxListResponse"]>(at(workspaceId, "/inboxes"), { signal }).then((r) => r.data),
  createInbox: (workspaceId: string, body: Schema["CreateInboxInput"]) =>
    request<Schema["InboxResponse"]>(at(workspaceId, "/inboxes"), { method: "POST", body }).then((r) => r.data),
  updateInbox: (workspaceId: string, inboxId: string, body: Schema["UpdateInboxInput"]) =>
    request<Schema["InboxResponse"]>(at(workspaceId, `/inboxes/${inboxId}`), { method: "PATCH", body }).then((r) => r.data),
  deleteInbox: (workspaceId: string, inboxId: string) => request<void>(at(workspaceId, `/inboxes/${inboxId}`), { method: "DELETE" }),
  setMembers: (workspaceId: string, inboxId: string, body: Schema["SetInboxMembersInput"]) =>
    request<Schema["InboxResponse"]>(at(workspaceId, `/inboxes/${inboxId}/members`), { method: "PUT", body }).then((r) => r.data),
  setChannels: (workspaceId: string, inboxId: string, body: Schema["SetInboxChannelsInput"]) =>
    request<Schema["InboxResponse"]>(at(workspaceId, `/inboxes/${inboxId}/channels`), { method: "PUT", body }).then((r) => r.data),
  conversations: (workspaceId: string, filter: ConversationFilter, cursor: string | null, signal?: AbortSignal) => {
    const query = new URLSearchParams({ limit: "25" });
    for (const [name, value] of Object.entries(filter)) if (value) query.set(name, value);
    if (cursor) query.set("cursor", cursor);
    return request<Schema["ConversationListResponse"]>(at(workspaceId, `/conversations?${query}`), { signal });
  },
  counts: (workspaceId: string, scope: Pick<ConversationFilter, "inboxId" | "accountId">, signal?: AbortSignal) => {
    const query = new URLSearchParams();
    if (scope.inboxId) query.set("inboxId", scope.inboxId);
    if (scope.accountId) query.set("accountId", scope.accountId);
    const rest = query.toString() ? `?${query}` : "";
    return request<Schema["ConversationCountsResponse"]>(at(workspaceId, `/conversations/counts${rest}`), { signal }).then((r) => r.data);
  },
  conversation: (workspaceId: string, conversationId: string, signal?: AbortSignal) =>
    request<Schema["ConversationResponse"]>(at(workspaceId, `/conversations/${conversationId}`), { signal }).then((r) => r.data),
  earlierMessages: (workspaceId: string, conversationId: string, before: string) =>
    request<Schema["ConversationMessagePage"]>(at(workspaceId, `/conversations/${conversationId}/messages?${new URLSearchParams({ before })}`)),
  assign: (workspaceId: string, conversationId: string, body: Schema["AssignConversationInput"]) =>
    request<Schema["ConversationResponse"]>(at(workspaceId, `/conversations/${conversationId}/assign`), { method: "POST", body }).then((r) => r.data),
  setStatus: (workspaceId: string, conversationId: string, body: Schema["SetConversationStatusInput"]) =>
    request<Schema["ConversationResponse"]>(at(workspaceId, `/conversations/${conversationId}/status`), { method: "POST", body }).then((r) => r.data),
  addNote: (workspaceId: string, conversationId: string, body: Schema["AddConversationNoteInput"]) =>
    request<Schema["ConversationMessageResponse"]>(at(workspaceId, `/conversations/${conversationId}/notes`), { method: "POST", body }).then((r) => r.data),
  createLead: (workspaceId: string, conversationId: string, body: Schema["CreateLeadInput"]) =>
    request<Schema["ConversationLeadResponse"]>(at(workspaceId, `/conversations/${conversationId}/create-lead`), { method: "POST", body }).then((r) => r.data),
  link: (workspaceId: string, conversationId: string, body: Schema["LinkConversationInput"]) =>
    request<Schema["ConversationLinkResponse"]>(at(workspaceId, `/conversations/${conversationId}/links`), { method: "POST", body }).then((r) => r.data),
  sendingAccounts: (workspaceId: string, signal?: AbortSignal) =>
    request<Schema["SendingAccountListResponse"]>(at(workspaceId, "/channel-accounts/sending"), { signal }).then((r) => r.data),
  reply: (workspaceId: string, conversationId: string, body: Schema["SendReplyInput"], idempotencyKey: string) =>
    request<Schema["QueuedEmailResponse"]>(at(workspaceId, `/conversations/${conversationId}/messages`), { method: "POST", body, idempotencyKey }).then((r) => r.data),
  startEmail: (workspaceId: string, body: Schema["SendNewEmailInput"], idempotencyKey: string) =>
    request<Schema["QueuedEmailResponse"]>(at(workspaceId, "/conversations"), { method: "POST", body, idempotencyKey }).then((r) => r.data),
  retry: (workspaceId: string, messageId: string) =>
    request<Schema["QueuedEmailResponse"]>(at(workspaceId, `/messages/${messageId}/retry`), { method: "POST" }).then((r) => r.data),
  templates: (workspaceId: string, signal?: AbortSignal) =>
    request<Schema["MessageTemplateListResponse"]>(at(workspaceId, "/message-templates"), { signal }).then((r) => r.data),
  createTemplate: (workspaceId: string, body: Schema["CreateTemplateInput"]) =>
    request<Schema["MessageTemplateResponse"]>(at(workspaceId, "/message-templates"), { method: "POST", body }).then((r) => r.data),
  updateTemplate: (workspaceId: string, templateId: string, body: Schema["UpdateTemplateInput"]) =>
    request<Schema["MessageTemplateResponse"]>(at(workspaceId, `/message-templates/${templateId}`), { method: "PATCH", body }).then((r) => r.data),
  deleteTemplate: (workspaceId: string, templateId: string) => request<void>(at(workspaceId, `/message-templates/${templateId}`), { method: "DELETE" }),
  renderTemplate: (workspaceId: string, templateId: string, body: Schema["RenderTemplateInput"]) =>
    request<Schema["RenderedTemplateResponse"]>(at(workspaceId, `/message-templates/${templateId}/render`), { method: "POST", body }).then((r) => r.data),
  unlink: (workspaceId: string, conversationId: string, linkId: string) =>
    request<void>(at(workspaceId, `/conversations/${conversationId}/links/${linkId}`), { method: "DELETE" }),
};
