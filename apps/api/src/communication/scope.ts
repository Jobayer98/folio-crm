import { channelAccounts as accounts, conversationLinks as links, conversations, inboxMembers } from "@folio/database/schema/communication";
import { and, eq, exists, inArray, or, sql, type SQL } from "drizzle-orm";
import { visibleCustomerIds } from "../customers/public.js";
import { visibleLeadIds } from "../leads/public.js";
import { notFound, type Transaction } from "../platform/public.js";
import { can, type ActorContext } from "../tenancy/public.js";

/**
 * `conversationScope` (BR-COM-006): the condition on `conversations` for what the actor may see, ANDed into the caller's
 * query in the same unit of work. A conversation is visible when its mailbox is the actor's own, its inbox counts them
 * as a member, it belongs to a shared mailbox and they manage inboxes, or it is linked to a contact, lead or company they
 * can see. Another member's personal mailbox is therefore seen only through links. Lists, counts, reads, notification
 * subjects and links all apply it.
 */
export async function conversationScope(tx: Transaction, actor: ActorContext): Promise<SQL> {
  const customers = await visibleCustomerIds(tx, actor);
  const { leadIds } = await visibleLeadIds(tx, actor);
  const own = tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.workspaceId, actor.workspaceId), eq(accounts.ownerMembershipId, actor.membershipId)));
  const memberOf = tx
    .select({ id: inboxMembers.inboxId })
    .from(inboxMembers)
    .where(and(eq(inboxMembers.workspaceId, actor.workspaceId), eq(inboxMembers.membershipId, actor.membershipId)));
  const shared = can(actor, "inboxes.manage")
    ? inArray(
        conversations.channelAccountId,
        tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.workspaceId, actor.workspaceId), eq(accounts.kind, "SHARED"))),
      )
    : undefined;
  const linked = tx
    .select({ one: sql`1` })
    .from(links)
    .where(
      and(
        eq(links.workspaceId, conversations.workspaceId),
        eq(links.conversationId, conversations.id),
        or(inArray(links.contactId, customers.contactIds), inArray(links.leadId, leadIds), inArray(links.companyId, customers.companyIds)),
      ),
    );
  return or(inArray(conversations.channelAccountId, own), inArray(conversations.inboxId, memberOf), shared, exists(linked)) as SQL;
}

/** A conversation as the scope check and the commands on it need it. */
export interface ScopedConversation {
  id: string;
  inboxId: string | null;
  matched: boolean;
  status: "OPEN" | "PENDING" | "CLOSED";
  assigneeMembershipId: string | null;
  version: number;
  channelAccountId: string;
  kind: "PERSONAL" | "SHARED";
  owner: string | null;
  accountAddress: string;
}

/**
 * One conversation the actor may see (BR-COM-006), or 404 as if it did not exist. With `lock`, the row is locked for
 * the rest of the unit of work, so a command decides on the state it changes.
 */
export async function visibleConversation(tx: Transaction, actor: ActorContext, conversationId: string, lock = false): Promise<ScopedConversation> {
  const scope = await conversationScope(tx, actor);
  const query = tx
    .select({
      id: conversations.id,
      inboxId: conversations.inboxId,
      matched: conversations.matched,
      status: conversations.status,
      assigneeMembershipId: conversations.assigneeMembershipId,
      version: conversations.version,
      channelAccountId: conversations.channelAccountId,
      kind: accounts.kind,
      owner: accounts.ownerMembershipId,
      accountAddress: accounts.address,
    })
    .from(conversations)
    .innerJoin(accounts, and(eq(accounts.workspaceId, conversations.workspaceId), eq(accounts.id, conversations.channelAccountId)))
    .where(and(eq(conversations.workspaceId, actor.workspaceId), eq(conversations.id, conversationId), scope));
  const [row] = lock ? await query.for("update", { of: conversations }) : await query;
  if (!row) throw notFound();
  return row;
}

/**
 * Whether the actor works the conversation, not only reads it (BR-COM-007): a member of its inbox, its personal
 * mailbox's owner, or, for a shared mailbox, a member who manages inboxes. Someone who sees it only through a linked
 * record may read it, add notes and link it, but not assign it or change its status.
 */
export async function worksOn(tx: Transaction, actor: ActorContext, conversation: ScopedConversation): Promise<boolean> {
  if (conversation.owner === actor.membershipId) return true;
  if (conversation.kind === "SHARED" && can(actor, "inboxes.manage")) return true;
  if (!conversation.inboxId) return false;
  const [member] = await tx
    .select({ inboxId: inboxMembers.inboxId })
    .from(inboxMembers)
    .where(and(eq(inboxMembers.workspaceId, actor.workspaceId), eq(inboxMembers.inboxId, conversation.inboxId), eq(inboxMembers.membershipId, actor.membershipId)));
  return Boolean(member);
}
