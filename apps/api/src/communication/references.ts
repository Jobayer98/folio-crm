import { channelAccounts as accounts, conversationLinks as links, conversations, inboxes, messages } from "@folio/database/schema/communication";
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { findActiveContactIdsByEmail } from "../customers/public.js";
import type { Transaction } from "../platform/public.js";
import { can, type ActorContext } from "../tenancy/public.js";
import { conversationScope, visibleConversation } from "./scope.js";

/**
 * `linkedRecord`: the lead or contact a conversation was linked to first, or null. For the system: no visibility
 * applies, so the caller checks what it may do with the record.
 */
export async function linkedRecord(tx: Transaction, workspaceId: string, conversationId: string, type: "LEAD" | "CONTACT"): Promise<string | null> {
  const column = type === "LEAD" ? links.leadId : links.contactId;
  const [row] = await tx
    .select({ id: column })
    .from(links)
    .where(and(eq(links.workspaceId, workspaceId), eq(links.conversationId, conversationId), isNotNull(column)))
    .orderBy(asc(links.createdAt), asc(links.id))
    .limit(1);
  return row?.id ?? null;
}

/** What a module above needs to know of a conversation to act on it by itself. */
export interface ConversationFacts {
  subject: string;
  inboxId: string | null;
  assigneeMembershipId: string | null;
  /** The contact who asks: see `askingContact`. */
  contactId: string | null;
  /** When the customer last wrote. */
  receivedAt: Date | null;
  /** When its mailbox was connected: mail from before that is history. */
  accountSince: Date;
}

/**
 * Of the linked contacts, first linked first, the one who last wrote. An email links everyone it names at the same
 * moment, so the first link may be somebody in copy; it counts only when the writer is not a linked contact.
 */
export const askingContact = (linked: readonly string[], writers: readonly string[]): string | null => linked.find((id) => writers.includes(id)) ?? linked[0] ?? null;

/** `conversationFacts`: for the system, without visibility; the caller checks what it may do and whom it tells. */
export async function conversationFacts(tx: Transaction, workspaceId: string, conversationId: string): Promise<ConversationFacts | null> {
  const [row] = await tx
    .select({ subject: conversations.subject, inboxId: conversations.inboxId, assigneeMembershipId: conversations.assigneeMembershipId, accountSince: accounts.createdAt })
    .from(conversations)
    .innerJoin(accounts, and(eq(accounts.workspaceId, conversations.workspaceId), eq(accounts.id, conversations.channelAccountId)))
    .where(and(eq(conversations.workspaceId, workspaceId), eq(conversations.id, conversationId)));
  if (!row) return null;
  const [latest] = await tx
    .select({ sentAt: messages.sentAt, from: messages.fromAddress })
    .from(messages)
    .where(and(eq(messages.workspaceId, workspaceId), eq(messages.conversationId, conversationId), eq(messages.direction, "INBOUND")))
    .orderBy(desc(messages.sentAt))
    .limit(1);
  const linked = await tx
    .select({ id: links.contactId })
    .from(links)
    .where(and(eq(links.workspaceId, workspaceId), eq(links.conversationId, conversationId), isNotNull(links.contactId)))
    .orderBy(asc(links.createdAt), asc(links.id));
  const writers = latest?.from ? await findActiveContactIdsByEmail(tx, workspaceId, [latest.from]) : [];
  const contactId = askingContact(linked.flatMap((link) => link.id ?? []), writers.map((writer) => writer.id));
  return { ...row, contactId, receivedAt: latest?.sentAt ?? null };
}

/** `lockConversation`: 404 unless the member sees the conversation. It stays as it is until the unit of work ends. */
export async function lockConversation(tx: Transaction, actor: ActorContext, conversationId: string): Promise<void> {
  await visibleConversation(tx, actor, conversationId, true);
}

/** `visibleConversationIds`: those of `ids` the member can open (BR-COM-006). */
export async function visibleConversationIds(tx: Transaction, actor: ActorContext, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0 || !can(actor, "conversations.read")) return new Set();
  const rows = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.workspaceId, actor.workspaceId), inArray(conversations.id, [...ids]), await conversationScope(tx, actor)));
  return new Set(rows.map((row) => row.id));
}

/** Whether the workspace has this inbox. If so, it cannot be deleted before the caller's unit of work ends. */
export async function inboxExists(tx: Transaction, workspaceId: string, inboxId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: inboxes.id })
    .from(inboxes)
    .where(and(eq(inboxes.workspaceId, workspaceId), eq(inboxes.id, inboxId)))
    .for("key share");
  return Boolean(row);
}
