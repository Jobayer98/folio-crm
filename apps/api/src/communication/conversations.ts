import type { LinkConversationInput } from "@folio/contracts/communication";
import {
  channelAccounts as accounts,
  conversationLinks as links,
  conversationParticipants as participants,
  conversations,
  inboxMembers,
} from "@folio/database/schema/communication";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { companyIdsByDomain, assertVisible as assertCustomersVisible, summaries as customerSummaries } from "../customers/public.js";
import { assertVisible as assertLeadsVisible, summaries as leadSummaries } from "../leads/public.js";
import { Database, notFound, type Transaction } from "../platform/public.js";
import { can, type ActorContext } from "../tenancy/public.js";
import type { ConversationLinkView } from "./types.js";

type LinkRow = typeof links.$inferSelect;

const view = (row: LinkRow): ConversationLinkView => ({
  id: row.id,
  recordType: row.contactId ? "CONTACT" : row.leadId ? "LEAD" : "COMPANY",
  recordId: (row.contactId ?? row.leadId ?? row.companyId) as string,
  origin: row.origin,
  createdAt: row.createdAt.toISOString(),
});

/**
 * Whether the actor may see one conversation (BR-COM-006): its account is theirs, it is a shared account's and they
 * are an Owner or Admin, they are a member of its inbox, or it is linked to a record they can see. Anything else is
 * 404, as if it did not exist.
 */
export async function visibleConversation(tx: Transaction, actor: ActorContext, conversationId: string) {
  const [row] = await tx
    .select({ id: conversations.id, inboxId: conversations.inboxId, matched: conversations.matched, kind: accounts.kind, owner: accounts.ownerMembershipId, accountAddress: accounts.address })
    .from(conversations)
    .innerJoin(accounts, and(eq(accounts.workspaceId, conversations.workspaceId), eq(accounts.id, conversations.channelAccountId)))
    .where(and(eq(conversations.workspaceId, actor.workspaceId), eq(conversations.id, conversationId)));
  if (!row) throw notFound();
  if (row.owner === actor.membershipId) return row;
  if (row.kind === "SHARED" && can(actor, "inboxes.manage")) return row;
  if (row.inboxId) {
    const [member] = await tx
      .select({ inboxId: inboxMembers.inboxId })
      .from(inboxMembers)
      .where(and(eq(inboxMembers.workspaceId, actor.workspaceId), eq(inboxMembers.inboxId, row.inboxId), eq(inboxMembers.membershipId, actor.membershipId)));
    if (member) return row;
  }
  const linked = await tx.select().from(links).where(and(eq(links.workspaceId, actor.workspaceId), eq(links.conversationId, conversationId)));
  const contactIds = linked.flatMap((link) => link.contactId ?? []);
  const companyIds = linked.flatMap((link) => link.companyId ?? []);
  const leadIds = linked.flatMap((link) => link.leadId ?? []);
  if (contactIds.length || companyIds.length) {
    const found = await customerSummaries(tx, actor, { contactIds, companyIds });
    if ([...found.contacts.values(), ...found.companies.values()].some((summary) => !summary.restricted)) return row;
  }
  if (leadIds.length && [...(await leadSummaries(tx, actor, leadIds)).values()].some((summary) => !summary.restricted)) return row;
  throw notFound();
}

/** Manual links and company suggestions for a conversation (BR-COM-005). */
@Injectable()
export class ConversationLinks {
  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * `linkConversation`: links a conversation the actor can see to a contact, lead or company they can see; either
   * missing from their view answers 404. Linking an unmatched conversation takes it out of the unmatched list. Linking
   * the same record again changes nothing and answers the existing link with `created: false`.
   */
  link(actor: ActorContext, conversationId: string, input: LinkConversationInput) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const conversation = await visibleConversation(tx, actor, conversationId);
      if (input.recordType === "CONTACT") await assertCustomersVisible(tx, actor, { contactIds: [input.recordId] });
      if (input.recordType === "COMPANY") await assertCustomersVisible(tx, actor, { companyIds: [input.recordId] });
      if (input.recordType === "LEAD") await assertLeadsVisible(tx, actor, [input.recordId]);
      const record =
        input.recordType === "CONTACT" ? { contactId: input.recordId } : input.recordType === "LEAD" ? { leadId: input.recordId } : { companyId: input.recordId };
      const [created] = await tx
        .insert(links)
        .values({ workspaceId: actor.workspaceId, conversationId, origin: "MANUAL", createdByMembershipId: actor.membershipId, ...record })
        .onConflictDoNothing()
        .returning();
      if (!created) {
        const column = input.recordType === "CONTACT" ? links.contactId : input.recordType === "LEAD" ? links.leadId : links.companyId;
        const [existing] = await tx
          .select()
          .from(links)
          .where(and(eq(links.workspaceId, actor.workspaceId), eq(links.conversationId, conversationId), eq(column, input.recordId)));
        if (!existing) throw new Error("A link that conflicts exists.");
        return { created: false, link: view(existing) };
      }
      if (!conversation.matched) {
        await tx
          .update(conversations)
          .set({ matched: true, version: sql`${conversations.version} + 1`, updatedAt: sql`statement_timestamp()` })
          .where(and(eq(conversations.workspaceId, actor.workspaceId), eq(conversations.id, conversationId)));
      }
      await append(tx, { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: actor.membershipId }, {
        action: "conversation.linked",
        entityType: "conversation",
        entityId: conversationId,
        changes: { recordType: input.recordType, recordId: input.recordId },
      });
      return { created: true, link: view(created) };
    });
  }

  /** `unlinkConversation`: removes one link. The conversation stays; without links it is seen only through its inbox or account. */
  unlink(actor: ActorContext, conversationId: string, linkId: string) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await visibleConversation(tx, actor, conversationId);
      const [removed] = await tx
        .delete(links)
        .where(and(eq(links.workspaceId, actor.workspaceId), eq(links.conversationId, conversationId), eq(links.id, linkId)))
        .returning();
      if (!removed) throw notFound();
      const gone = view(removed);
      await append(tx, { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: actor.membershipId }, {
        action: "conversation.unlinked",
        entityType: "conversation",
        entityId: conversationId,
        changes: { recordType: gone.recordType, recordId: gone.recordId },
      });
    });
  }

  /**
   * `suggestedCompanies`: companies whose domain is exactly a participant's, among those the actor can see and not yet
   * linked (BR-COM-005). Only suggested: a member links one by hand.
   */
  suggestedCompanies(actor: ActorContext, conversationId: string) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const conversation = await visibleConversation(tx, actor, conversationId);
      const rows = await tx
        .select({ address: participants.address })
        .from(participants)
        .where(and(eq(participants.workspaceId, actor.workspaceId), eq(participants.conversationId, conversationId)));
      const domains = rows.flatMap((row) => (row.address === conversation.accountAddress ? [] : [row.address.slice(row.address.lastIndexOf("@") + 1)]));
      const linked = await tx
        .select({ companyId: links.companyId })
        .from(links)
        .where(and(eq(links.workspaceId, actor.workspaceId), eq(links.conversationId, conversationId)));
      const already = new Set(linked.flatMap((row) => row.companyId ?? []));
      const found = (await companyIdsByDomain(tx, actor.workspaceId, domains)).filter((row) => !already.has(row.id));
      if (found.length === 0) return [];
      const visible = await customerSummaries(tx, actor, { companyIds: found.map((row) => row.id) });
      return found.filter((row) => visible.companies.get(row.id)?.restricted === false).map((row) => row.id);
    });
  }
}
