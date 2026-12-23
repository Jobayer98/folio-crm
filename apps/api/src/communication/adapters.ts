import { defineKind } from "../platform/public.js";

/** An address as the adapter read it: `address` in lower case, `name` as the sender wrote it. */
export interface MailAddress {
  address: string;
  name?: string | undefined;
}

/** A file of a received email as its provider names it. */
export interface MailAttachment {
  externalId: string;
  name: string;
  size: number;
}

/** The provider holds the file, but it is larger than the adapter reads. */
export class AttachmentTooLarge extends Error {}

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
  /** Its files, without pictures that are part of its layout. "ASK": `InboundSync.attachments` names them. */
  attachments?: readonly MailAttachment[] | "ASK" | undefined;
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
  /** The files of a message whose `attachments` is "ASK". Called only for a message that Folio keeps. */
  attachments?(accessToken: string, mailbox: { address: string }, messageId: string): Promise<readonly MailAttachment[]>;
  /** One file's bytes, or null when the mailbox no longer has it. Also throws `AttachmentTooLarge`. */
  attachment?(accessToken: string, mailbox: { address: string }, messageId: string, attachmentId: string): Promise<Buffer | null>;
}

/** A file sent with an email. */
export interface MailFile {
  name: string;
  type: string;
  content: Buffer;
}

/** One email for a provider to send, as plain text. */
export interface OutboundMail {
  /** The same for every attempt at this message: the provider's idempotency key, where it has one. */
  key: string;
  /** Sent as the Message-ID, without angle brackets. */
  rfcMessageId: string;
  /** True when an earlier attempt may have reached the provider: look the message up by its Message-ID before sending. */
  retry: boolean;
  from: MailAddress;
  to: readonly string[];
  cc: readonly string[];
  subject: string;
  text: string;
  inReplyTo?: string | undefined;
  references?: readonly string[] | undefined;
  threadId?: string | undefined;
  attachments?: readonly MailFile[] | undefined;
}

/** The provider refused the message itself, such as an address it rejects. Sending it unchanged fails again. */
export class SendRefused extends Error {}

/** Sending from a mailbox. Called outside any transaction. Throws `GrantRefused`, `ProviderUnavailable` or `SendRefused`. */
export interface OutboundSend {
  /** Bytes of files one email may carry in all, before encoding. Left out when the adapter sends none. */
  readonly maxAttachmentBytes?: number | undefined;
  /** `externalId` is left out when the provider does not say it: the copy in Sent brings it with a later sync. */
  send(accessToken: string, mail: OutboundMail): Promise<{ externalId?: string | undefined; threadId?: string | undefined }>;
}

/** A mailbox provider's adapter, registered by its module next to its Integrations provider of the same code. */
export interface MailboxAdapter {
  inbound: InboundSync;
  outbound?: OutboundSend | undefined;
}
export const MailboxAdapters = defineKind<MailboxAdapter>("mailbox-adapter", { owner: "communication" });
