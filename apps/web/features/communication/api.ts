import { request, type Schema } from "../tenancy/public";

export type ChannelAccount = Schema["ChannelAccountView"];
export type MailboxProvider = Schema["MailboxProvider"];
export type Inbox = Schema["InboxView"];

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
};
