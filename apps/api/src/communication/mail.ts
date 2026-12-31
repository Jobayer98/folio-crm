import { createHash } from "node:crypto";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import { cleanFileName } from "@folio/contracts/files";
import {
  channelAccounts as accounts,
  conversationLinks as links,
  conversationParticipants as participants,
  conversations,
  inboxChannels,
  messageAttachments,
  messages,
} from "@folio/database/schema/communication";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { InboundRejected, type InboundDelivery, type Transaction } from "../platform/public.js";
import { memberActor } from "../tenancy/public.js";
import type { MailAddress, MailAttachment, MailboxMessage } from "./adapters.js";
import { assignNew } from "./assignment.js";
import { messageReceived } from "./events.js";
import { cleanHtml } from "./html.js";
import { type MatchedPerson, linkTo, peopleByAddress, peopleSeenBy } from "./matching.js";

/** The inbound ledger's source for mailbox messages; each row is one message of one account. */
export const MAIL_SOURCE = "communication.mail";

/** Plain-text bodies are kept up to this many bytes and marked truncated beyond (BR-COM-013, `[OPEN]` until measured). */
const TEXT_BYTES = 196_608;
const SUBJECT_CHARS = 500;
const NAME_CHARS = 200;
const HEADER_CHARS = 998;
const REFERENCES = 50;
const RECIPIENTS = 250;
/** Files one received email is kept with; the original stays in the mailbox. */
const ATTACHMENTS = 50;
const ADDRESS = /^[^@\s]{1,64}@[^@\s]{1,252}$/;
/** Control characters and lone surrogates, except tab and line breaks. */
const CONTROL = /(?![\t\n\r])[\p{Cc}\p{Cs}]/gu;

/** HTML compresses well: a cleaned body of 1 MiB usually fits one ledger row this way. */
const packed = (html: string) => brotliCompressSync(html, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).toString("base64");
const unpacked = (value: string) => brotliDecompressSync(Buffer.from(value, "base64"), { maxOutputLength: 1_048_576 }).toString("utf8");

/** A message as Folio keeps it: bounded, addresses lower case, HTML cleaned. */
export interface NormalizedMail {
  externalId: string;
  threadId: string | null;
  rfcMessageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  subject: string;
  sentAt: string;
  text: string;
  truncated: boolean;
  /** The cleaned HTML, compressed, in base64. Uncleaned HTML never reaches the database, not even the ledger. */
  html?: string;
  attachments?: MailAttachment[];
  sent: boolean;
}

/** The account a message arrived on, as resolution needs it. */
export interface MailAccount {
  id: string;
  workspaceId: string;
  kind: "PERSONAL" | "SHARED";
  /** The member a personal mailbox belongs to; null for a shared one. */
  ownerMembershipId: string | null;
  address: string;
  status: "ACTIVE" | "PAUSED" | "DISCONNECTED";
}

const clip = (value: string, chars: number) => Array.from(value.replace(CONTROL, "")).slice(0, chars).join("").trim();
const header = (value: string | undefined) => {
  const cleaned = value ? clip(value.replace(/^<|>$/g, ""), HEADER_CHARS) : "";
  return cleaned === "" ? null : cleaned;
};
function address(input: MailAddress | undefined): MailAddress | null {
  const value = input?.address.trim().toLowerCase() ?? "";
  if (value.length > 254 || !ADDRESS.test(value)) return null;
  const name = input?.name ? clip(input.name, NAME_CHARS) : "";
  return name ? { address: value, name } : { address: value };
}

/** The files as they are kept: names a file can have, with their ending even when they are cut. */
export function normalizeAttachments(found: readonly MailAttachment[]): MailAttachment[] {
  return found.slice(0, ATTACHMENTS).flatMap(({ externalId, name, size }) => {
    // A cut ID would name nothing, so such a file is left out.
    if (externalId === "" || externalId.length > 1024) return [];
    const whole = cleanFileName(name.replace(/\p{Cs}/gu, ""));
    const characters = Array.from(whole);
    const ending = /\.[A-Za-z0-9]{1,10}$/.exec(whole)?.[0] ?? "";
    const kept = characters.length > NAME_CHARS ? characters.slice(0, NAME_CHARS - ending.length).join("") + ending : whole;
    return [{ externalId, name: kept || "Attachment", size: Number.isSafeInteger(size) && size > 0 ? size : 0 }];
  });
}

/**
 * The adapter's message, bounded and cleaned; null when it can't be kept at all (no usable sender or ID). The text is
 * cut at a code point boundary within `TEXT_BYTES`.
 */
export function normalizeMail(message: MailboxMessage): NormalizedMail | null {
  const from = address(message.from);
  const externalId = clip(message.externalId, 255);
  const sentAt = new Date(message.sentAt);
  if (!from || externalId === "" || Number.isNaN(sentAt.getTime())) return null;
  const list = (entries: readonly MailAddress[]) => entries.flatMap((entry) => address(entry) ?? []).slice(0, RECIPIENTS);
  const text = message.text.replace(/\r\n?/g, "\n").replace(CONTROL, "");
  let kept = Buffer.from(text).subarray(0, TEXT_BYTES).toString("utf8");
  // A cut inside a multi-byte character leaves a replacement character at the end.
  if (Buffer.byteLength(text) > TEXT_BYTES) kept = kept.replace(/\uFFFD$/, "");
  const threadId = message.threadId ? clip(message.threadId, 255) : "";
  const html = message.html ? cleanHtml(message.html.replace(CONTROL, "")) : null;
  const attachments = Array.isArray(message.attachments) ? normalizeAttachments(message.attachments) : [];
  return {
    externalId,
    threadId: threadId === "" ? null : threadId,
    rfcMessageId: header(message.rfcMessageId),
    inReplyTo: header(message.inReplyTo),
    references: (message.references ?? []).flatMap((entry) => header(entry) ?? []).slice(-REFERENCES),
    from,
    to: list(message.to),
    cc: list(message.cc),
    subject: clip(message.subject, SUBJECT_CHARS),
    sentAt: sentAt.toISOString(),
    text: kept,
    truncated: Buffer.byteLength(text) > TEXT_BYTES,
    ...(html ? { html: packed(html) } : {}),
    ...(attachments.length ? { attachments } : {}),
    sent: message.sent,
  };
}

/** The inbound ledger's limit on one row's body. */
const PAYLOAD_BYTES = 262_144;
const encoded = (mail: NormalizedMail) => Buffer.from(JSON.stringify(mail));

/** The largest `n` in `0..count` for which `fits(n)` holds, given that it holds for 0 and fails beyond some point. */
function largest(count: number, fits: (n: number) => boolean) {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * The ledger row's body for a kept message. JSON escaping and long recipient lists can pass the ledger's 256 KiB even
 * within the field bounds: then the HTML goes first, since the text says the same, then the text is cut, and only if
 * that is not enough are the recipients' names, then the recipients that do not fit and last the files dropped. One
 * message can never stop a mailbox's sync. Without text, recipients and files, the remaining bounded fields always fit.
 */
export function mailPayload(mail: NormalizedMail): Buffer {
  const whole = encoded(mail);
  if (whole.length <= PAYLOAD_BYTES) return whole;
  if (mail.html) {
    const { html: _dropped, ...rest } = mail;
    return mailPayload(rest);
  }
  const chars = Array.from(mail.text);
  const withText = (base: NormalizedMail, n: number) => ({ ...base, text: chars.slice(0, n).join(""), truncated: mail.truncated || n < chars.length });
  const fits = (base: NormalizedMail) => encoded(withText(base, 0)).length <= PAYLOAD_BYTES;
  let base = mail;
  if (!fits(base)) {
    const unnamed = (entries: readonly MailAddress[]) => entries.map((entry) => ({ address: entry.address }));
    base = { ...mail, to: unnamed(mail.to), cc: unnamed(mail.cc) };
    if (!fits(base)) {
      const named = base;
      const first = (n: number) => ({ ...named, to: named.to.slice(0, n), cc: named.cc.slice(0, Math.max(0, n - named.to.length)) });
      if (mail.attachments && !fits(first(0))) {
        const { attachments: _dropped, ...rest } = mail;
        return mailPayload(rest);
      }
      base = first(largest(named.to.length + named.cc.length, (n) => fits(first(n))));
    }
  }
  const kept = base;
  return encoded(withText(kept, largest(chars.length, (n) => encoded(withText(kept, n)).length <= PAYLOAD_BYTES)));
}

/** The ledger's ID for one message of one account: provider IDs are unique only within a mailbox. */
export const ledgerId = (accountId: string, externalId: string) =>
  `mail:${createHash("sha256").update(`${accountId}\n${externalId}`).digest("hex")}`;

/** Every address but the account's own: the people the mail is with. */
const externalAddresses = (account: MailAccount, mail: NormalizedMail) =>
  [...new Set([mail.from, ...mail.to, ...mail.cc].map((entry) => entry.address))].filter((entry) => entry !== account.address);

/** What resolution found (BR-COM-003): the matched records, and the conversation the message continues, if any. */
interface Resolution {
  people: MatchedPerson[];
  conversationId: string | null;
}

/**
 * The active contacts and leads the message is with (BR-COM-003): for a shared mailbox all of them, for a personal one
 * only those its owner can see. An owner who is no longer active matches nobody.
 */
async function matchPeople(tx: Transaction, account: MailAccount, mail: NormalizedMail): Promise<MatchedPerson[]> {
  const addresses = externalAddresses(account, mail);
  if (account.kind === "SHARED") return peopleByAddress(tx, account.workspaceId, addresses);
  const owner = account.ownerMembershipId ? await memberActor(tx, account, account.ownerMembershipId) : null;
  return owner ? peopleSeenBy(tx, owner, addresses) : [];
}

/**
 * BR-COM-003 and 004: who the message is with, and which stored conversation of the account it continues: by `In-Reply-To` or `References`, then the provider's
 * thread ID, then a stored reply to it, since messages are not always processed in the order they were written.
 */
async function resolve(tx: Transaction, account: MailAccount, mail: NormalizedMail): Promise<Resolution> {
  const people = await matchPeople(tx, account, mail);
  const named = [...new Set([...(mail.inReplyTo ? [mail.inReplyTo] : []), ...mail.references])];
  let conversationId: string | null = null;
  if (named.length) {
    const [earlier] = await tx
      .select({ conversationId: messages.conversationId })
      .from(messages)
      .where(and(eq(messages.workspaceId, account.workspaceId), eq(messages.channelAccountId, account.id), inArray(messages.rfcMessageId, named)))
      .orderBy(desc(messages.sentAt))
      .limit(1);
    conversationId = earlier?.conversationId ?? null;
  }
  if (!conversationId && mail.threadId) {
    const [thread] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.workspaceId, account.workspaceId), eq(conversations.channelAccountId, account.id), eq(conversations.externalThreadId, mail.threadId)))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(1);
    conversationId = thread?.id ?? null;
  }
  if (!conversationId && mail.rfcMessageId) {
    const [answer] = await tx
      .select({ conversationId: messages.conversationId })
      .from(messages)
      .where(and(eq(messages.workspaceId, account.workspaceId), eq(messages.channelAccountId, account.id), eq(messages.inReplyTo, mail.rfcMessageId)))
      .orderBy(messages.sentAt)
      .limit(1);
    conversationId = answer?.conversationId ?? null;
  }
  return { people, conversationId };
}

/** Whether the account already holds this message (BR-COM-004): a repeat changes nothing. */
async function stored(tx: Transaction, account: MailAccount, externalId: string) {
  const [row] = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.workspaceId, account.workspaceId), eq(messages.channelAccountId, account.id), eq(messages.externalMessageId, externalId)));
  return Boolean(row);
}

/**
 * A message Folio sent comes back from the mailbox's Sent folder. It is the stored one, known by the Message-ID Folio
 * gave it: only the provider's ID is added.
 */
async function adopted(tx: Transaction, account: MailAccount, mail: NormalizedMail) {
  if (!mail.sent || !mail.rfcMessageId) return false;
  const rows = await tx
    .update(messages)
    .set({ externalMessageId: sql`coalesce(${messages.externalMessageId}, ${mail.externalId})` })
    .where(
      and(
        eq(messages.workspaceId, account.workspaceId),
        eq(messages.channelAccountId, account.id),
        eq(messages.rfcMessageId, mail.rfcMessageId),
        sql`${messages.status} is not null`,
      ),
    )
    .returning({ id: messages.id });
  return rows.length > 0;
}

/**
 * Decides, before anything about the message is written, whether it is kept. A personal account's message with no
 * contact or lead its owner can see that continues no stored thread is private: only an empty ledger row records it, so its content is never written.
 */
export async function classifyMail(tx: Transaction, account: MailAccount, mail: NormalizedMail): Promise<"STORED" | "KEEP" | "PRIVATE"> {
  if (await stored(tx, account, mail.externalId)) return "STORED";
  if (account.kind === "SHARED") return "KEEP";
  const found = await resolve(tx, account, mail);
  return found.people.length || found.conversationId ? "KEEP" : "PRIVATE";
}

/** The account of a ledger row, in the row's workspace. */
async function accountOf(tx: Transaction, delivery: InboundDelivery): Promise<MailAccount | undefined> {
  if (!delivery.targetId) return undefined;
  const [row] = await tx
    .select({ id: accounts.id, workspaceId: accounts.workspaceId, kind: accounts.kind, ownerMembershipId: accounts.ownerMembershipId, address: accounts.address, status: accounts.status })
    .from(accounts)
    .where(and(eq(accounts.workspaceId, delivery.workspaceId), eq(accounts.id, delivery.targetId)));
  return row;
}

/**
 * The ledger's processor for one message (BR-COM-003 to 005, 007), in the delivery's unit of work: the conversation,
 * its participants, the message, a new conversation's automatic links and default assignment, and the
 * `message-received` event commit together. Resolution runs again here, against the data as it is now; a message that
 * has become private is refused and its payload deleted at once. Returns the conversation, whether the
 * message was sent from the mailbox, and the files still to be fetched, or undefined for a repeat.
 */
export async function storeMail(tx: Transaction, delivery: InboundDelivery): Promise<{ conversationId: string; attachmentIds: string[]; sent: boolean } | undefined> {
  if (!delivery.payload || delivery.payload.length === 0) throw new InboundRejected("DISCARDED_PRIVATE", { discardPayload: true });
  const account = await accountOf(tx, delivery);
  if (!account) throw new InboundRejected("ACCOUNT_NOT_FOUND", { discardPayload: true });
  if (account.status === "DISCONNECTED") throw new InboundRejected("ACCOUNT_DISCONNECTED", { discardPayload: true });
  const mail = JSON.parse(delivery.payload.toString("utf8")) as NormalizedMail;
  // One message of a mailbox at a time: two of a new thread stored together would each start a conversation.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`communication.mail:${account.id}`}, 0))`);
  if (await stored(tx, account, mail.externalId)) return undefined;
  if (await adopted(tx, account, mail)) return undefined;
  const found = await resolve(tx, account, mail);
  const matched = found.people.length > 0;
  if (!matched && !found.conversationId && account.kind === "PERSONAL") throw new InboundRejected("DISCARDED_PRIVATE", { discardPayload: true });

  const sentAt = new Date(mail.sentAt);
  let conversationId = found.conversationId;
  let inboxId: string | null = null;
  let assignee: string | null = null;
  const newConversation = !conversationId;
  if (conversationId) {
    // A reply joins its thread, which stays kept even if nobody in it matches any more (BR-COM-004). New inbound mail
    // reopens a pending or closed conversation (BR-COM-007).
    await tx
      .update(conversations)
      .set({
        lastMessageAt: sql`greatest(${conversations.lastMessageAt}, ${sentAt.toISOString()}::timestamptz)`,
        ...(mail.sent ? {} : { status: "OPEN" as const }),
        version: sql`${conversations.version} + 1`,
        updatedAt: sql`statement_timestamp()`,
      })
      .where(and(eq(conversations.workspaceId, account.workspaceId), eq(conversations.id, conversationId)));
    const [current] = await tx
      .select({ inboxId: conversations.inboxId, assignee: conversations.assigneeMembershipId })
      .from(conversations)
      .where(and(eq(conversations.workspaceId, account.workspaceId), eq(conversations.id, conversationId)));
    inboxId = current?.inboxId ?? null;
    assignee = current?.assignee ?? null;
  } else {
    const [feeds] = await tx
      .select({ inboxId: inboxChannels.inboxId })
      .from(inboxChannels)
      .where(and(eq(inboxChannels.workspaceId, account.workspaceId), eq(inboxChannels.channelAccountId, account.id)));
    const [created] = await tx
      .insert(conversations)
      .values({
        workspaceId: account.workspaceId,
        channelAccountId: account.id,
        inboxId: feeds?.inboxId ?? null,
        subject: mail.subject,
        matched,
        lastMessageAt: sentAt,
        externalThreadId: mail.threadId,
      })
      .returning({ id: conversations.id });
    if (!created) throw new Error("A conversation insert returns its row.");
    conversationId = created.id;
    inboxId = feeds?.inboxId ?? null;
    assignee = await assignNew(tx, account.workspaceId, conversationId, inboxId);
  }

  const roles = [
    { role: "FROM" as const, entries: [mail.from] },
    { role: "TO" as const, entries: mail.to },
    { role: "CC" as const, entries: mail.cc },
  ].flatMap(({ role, entries }) => entries.map((entry) => ({ role, ...entry })));
  const seen = new Set<string>();
  const rows = roles.filter((entry) => !seen.has(entry.address) && seen.add(entry.address));
  if (rows.length) {
    await tx
      .insert(participants)
      .values(rows.map((entry) => ({ workspaceId: account.workspaceId, conversationId: conversationId as string, address: entry.address, role: entry.role, displayName: entry.name ?? null })))
      .onConflictDoNothing();
  }

  const [message] = await tx.insert(messages).values({
    workspaceId: account.workspaceId,
    conversationId,
    channelAccountId: account.id,
    direction: mail.sent ? "OUTBOUND" : "INBOUND",
    visibility: "EXTERNAL",
    externalMessageId: mail.externalId,
    rfcMessageId: mail.rfcMessageId,
    inReplyTo: mail.inReplyTo,
    fromAddress: mail.from.address,
    fromName: mail.from.name ?? null,
    toAddresses: mail.to.map((entry) => entry.address),
    ccAddresses: mail.cc.map((entry) => entry.address),
    sentAt,
    subject: mail.subject,
    bodyText: mail.text,
    bodyHtml: mail.html ? unpacked(mail.html) : null,
    truncated: mail.truncated,
  }).returning({ id: messages.id });
  if (!message) throw new Error("A message insert returns its row.");

  const files = mail.attachments ?? [];
  const waiting = files.length
    ? await tx
        .insert(messageAttachments)
        .values(
          files.map((file, position) => ({
            workspaceId: account.workspaceId,
            messageId: message.id,
            position,
            name: file.name,
            size: file.size,
            externalId: file.externalId,
            state: "WAITING" as const,
            nextAttemptAt: sql`statement_timestamp() + interval '1 minute'`,
          })),
        )
        .returning({ id: messageAttachments.id })
    : [];

  // BR-COM-005: only a new conversation is linked by itself. A link opens the whole thread to the record's readers, so
  // a record that matches later is suggested to those who can already read it. Companies are only ever suggested.
  if (newConversation && matched) {
    await tx
      .insert(links)
      .values(found.people.map((person) => ({ workspaceId: account.workspaceId, conversationId: conversationId as string, origin: "AUTO" as const, ...linkTo(person) })))
      .onConflictDoNothing();
  }
  if (!mail.sent) {
    const [state] = await tx
      .select({ matched: conversations.matched })
      .from(conversations)
      .where(and(eq(conversations.workspaceId, account.workspaceId), eq(conversations.id, conversationId)));
    await messageReceived(tx, { conversationId, messageId: message.id, inboxId, matched: state?.matched ?? matched, assigneeMembershipId: assignee, newConversation });
  }
  return { conversationId, attachmentIds: waiting.map((row) => row.id), sent: mail.sent };
}
