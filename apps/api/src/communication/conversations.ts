import type { LinkConversationInput } from "@folio/contracts/communication";
import { conversationLinks as links, conversationParticipants as participants, conversations } from "@folio/database/schema/communication";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { assertVisible as assertCustomersVisible } from "../customers/public.js";
import { assertVisible as assertLeadsVisible } from "../leads/public.js";
import { Database, Participants, notFound } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { ConversationAudience } from "./audience.js";
import { suggestions } from "./inbox.js";
import { tellObservers } from "./observers.js";
import { visibleConversation } from "./scope.js";
import type { ConversationLinkView } from "./types.js";

type LinkRow = typeof links.$inferSelect;

const view = (row: LinkRow): ConversationLinkView => ({
  id: row.id,
  recordType: row.contactId ? "CONTACT" : row.leadId ? "LEAD" : "COMPANY",
  recordId: (row.contactId ?? row.leadId ?? row.companyId) as string,
  origin: row.origin,
  createdAt: row.createdAt.toISOString(),
});

/** Manual links and company suggestions for a conversation (BR-COM-005). */
@Injectable()
export class ConversationLinks {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ConversationAudience) private readonly audience: ConversationAudience,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  /**
   * `linkConversation`: links a conversation the actor can see to a contact, lead or company they can see; either
   * missing from their view answers 404. Linking an unmatched conversation takes it out of the unmatched list. Linking
   * the same record again changes nothing and answers the existing link with `created: false`.
   */
  link(actor: ActorContext, conversationId: string, input: LinkConversationInput) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const conversation = await visibleConversation(tx, actor, conversationId, true);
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
      if (input.recordType === "CONTACT") await tellObservers(this.participants, (observer) => observer.onContactLinked(tx, { workspaceId: actor.workspaceId, conversationId }));
      await this.audience.announce(tx, actor.workspaceId, [conversationId]);
      return { created: true, link: view(created) };
    });
  }

  /** `unlinkConversation`: removes one link. The conversation stays; without links it is seen only through its inbox or account. */
  unlink(actor: ActorContext, conversationId: string, linkId: string) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await visibleConversation(tx, actor, conversationId, true);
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
      await this.audience.announce(tx, actor.workspaceId, [conversationId]);
    });
  }

  /** The IDs of the companies suggested for a conversation (BR-COM-005); the detail view names them. */
  suggestedCompanies(actor: ActorContext, conversationId: string) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const conversation = await visibleConversation(tx, actor, conversationId);
      const rows = await tx
        .select({ address: participants.address })
        .from(participants)
        .where(and(eq(participants.workspaceId, actor.workspaceId), eq(participants.conversationId, conversationId)));
      return (await suggestions(tx, actor, conversation, rows.map((row) => row.address))).map((company) => company.id);
    });
  }
}
