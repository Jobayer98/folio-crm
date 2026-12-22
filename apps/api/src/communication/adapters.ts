import { defineKind } from "../platform/public.js";

/** An address as the adapter read it: `address` in lower case, `name` as the sender wrote it. */
export interface MailAddress {
  address: string;
  name?: string | undefined;
}

/** One email as a provider's adapter hands it to Folio. Bodies are as received; Folio bounds and cleans them. */
export interface MailboxMessage {
  /** The provider's ID for this message in this mailbox. */
  externalId: string;
  /** The provider's thread ID, used when the headers name no stored message. */
  threadId?: string | undefined;
  /** The RFC 5322 Message-ID, without angle brackets. */
  rfcMessageId?: string | undefined;
  inReplyTo?: string | undefined;
  references?: readonly string[] | undefined;
  from: MailAddress;
  to: readonly MailAddress[];
  cc: readonly MailAddress[];
  subject: string;
  /** ISO 8601. */
  sentAt: string;
  text: string;
  html?: string | undefined;
  /** True when the mailbox's owner sent it, such as a message in Sent. */
  sent: boolean;
}

/** One page of a mailbox's changes, oldest first; `more` says another page follows from `cursor`. */
export interface MailboxChanges {
  messages: readonly MailboxMessage[];
  cursor: string;
  more: boolean;
}

/**
 * Reading a mailbox at its provider. Called outside any transaction. Throws `GrantRefused` when the
 * provider refuses the grant itself and `ProviderUnavailable` for a failure that may pass.
 */
export interface InboundSync {
  /** Changes since `cursor`; with no cursor, the messages since `since`. */
  changes(accessToken: string, mailbox: { address: string }, cursor: string | null, since: Date): Promise<MailboxChanges>;
}

/** A mailbox provider's adapter, registered by its module next to its Integrations provider of the same code. */
export interface MailboxAdapter {
  inbound: InboundSync;
}
export const MailboxAdapters = defineKind<MailboxAdapter>("mailbox-adapter", { owner: "communication" });
