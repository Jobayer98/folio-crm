import { tickets } from "@folio/database/schema/support";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, eq, isNull, sql } from "drizzle-orm";
import { ConversationObservers, conversationFacts, type ConversationFacts, type ConversationObserver } from "../communication/public.js";
import { companyOfContact } from "../customers/public.js";
import { FeatureAccess, Participants, type Transaction } from "../platform/public.js";
import { isActiveMember } from "../tenancy/public.js";
import { inboxSetting } from "./inbox-tickets.js";
import { afterAssignment, afterCustomerMessage, afterMemberReply, startsTicket, subjectFrom } from "./rules.js";
import { changeTicket, insertTicket, latestOfConversation, type TicketActor, type TicketRow } from "./store.js";

const NO_SUBJECT = "(no subject)";

/** Keeps tickets in step with their conversations: replies, reopening, successors, and support inboxes. */
@Injectable()
export class TicketConversations implements OnModuleInit, ConversationObserver {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
  ) {}

  onModuleInit() {
    this.participants.register(ConversationObservers, { name: "support.tickets", impl: this });
  }

  async onPublicReply(tx: Transaction, reply: { workspaceId: string; conversationId: string; authorMembershipId: string | null }) {
    const ticket = await latestOfConversation(tx, reply.workspaceId, reply.conversationId);
    if (!ticket || ticket.status === "CLOSED") return;
    await tx
      .update(tickets)
      .set({ firstRespondedAt: sql`statement_timestamp()` })
      .where(and(eq(tickets.workspaceId, ticket.workspaceId), eq(tickets.id, ticket.id), isNull(tickets.firstRespondedAt)));
    const actor: TicketActor = reply.authorMembershipId ? { kind: "MEMBER", membershipId: reply.authorMembershipId } : { kind: "SYSTEM" };
    await changeTicket(tx, ticket, { ...ticket, status: afterMemberReply(ticket.status) }, actor);
  }

  async onInboundMessage(tx: Transaction, { workspaceId, conversationId }: { workspaceId: string; conversationId: string }) {
    const ticket = await latestOfConversation(tx, workspaceId, conversationId);
    if (!ticket) return this.start(tx, workspaceId, conversationId);
    const status = afterCustomerMessage(ticket.status);
    if (status === "FOLLOW_UP") await this.followUp(tx, ticket, conversationId);
    else await changeTicket(tx, ticket, { ...ticket, status }, { kind: "CUSTOMER" });
  }

  /** A support inbox's mail from an unknown sender has no requester; it gets its ticket now that there is one. */
  async onContactLinked(tx: Transaction, { workspaceId, conversationId }: { workspaceId: string; conversationId: string }) {
    if (!(await latestOfConversation(tx, workspaceId, conversationId))) await this.start(tx, workspaceId, conversationId);
  }

  /** BR-SUP-006: the first ticket of a conversation in an inbox that creates them. */
  private async start(tx: Transaction, workspaceId: string, conversationId: string) {
    const facts = await conversationFacts(tx, workspaceId, conversationId);
    if (!facts?.inboxId || !facts.contactId) return;
    const setting = await inboxSetting(tx, workspaceId, facts.inboxId);
    if (!setting || !startsTicket({ ...facts, enabledAt: setting.enabledAt }) || !(await this.access.isOpen(workspaceId, "support", tx))) return;
    const assigneeMembershipId = await this.active(tx, workspaceId, facts.assigneeMembershipId);
    await insertTicket(
      tx,
      workspaceId,
      {
        subject: subjectFrom(facts.subject) ?? NO_SUBJECT,
        status: afterAssignment("NEW", assigneeMembershipId),
        priority: setting.defaultPriority,
        category: null,
        assigneeMembershipId,
        teamId: setting.teamId,
        requesterContactId: facts.contactId,
        companyId: await companyOfContact(tx, workspaceId, facts.contactId),
        conversationId,
        previousTicketId: null,
      },
      { kind: "SYSTEM" },
    );
  }

  /**
   * BR-SUP-002: the customer wrote after the ticket closed. The new one is about the same person and thing, so it keeps
   * the requester, category and team; how urgent it is starts anew.
   */
  private async followUp(tx: Transaction, closed: TicketRow, conversationId: string) {
    const { workspaceId, requesterContactId, category, teamId } = closed;
    if (!(await this.access.isOpen(workspaceId, "support", tx))) return;
    const facts = await conversationFacts(tx, workspaceId, conversationId);
    const assigneeMembershipId = await this.assigneeOf(tx, closed, facts);
    await insertTicket(
      tx,
      workspaceId,
      {
        subject: closed.subject,
        status: afterAssignment("NEW", assigneeMembershipId),
        priority: "NORMAL",
        category,
        assigneeMembershipId,
        teamId,
        requesterContactId,
        companyId: await companyOfContact(tx, workspaceId, requesterContactId),
        conversationId,
        previousTicketId: closed.id,
      },
      { kind: "CUSTOMER" },
    );
  }

  /** Whoever works the conversation now, else whoever had the ticket. */
  private async assigneeOf(tx: Transaction, closed: TicketRow, facts: ConversationFacts | null) {
    return (await this.active(tx, closed.workspaceId, facts?.assigneeMembershipId ?? null)) ?? this.active(tx, closed.workspaceId, closed.assigneeMembershipId);
  }

  /** BR-SUP-007: an inactive member gets no ticket. */
  private async active(tx: Transaction, workspaceId: string, membershipId: string | null) {
    return membershipId && (await isActiveMember(tx, { workspaceId }, membershipId)) ? membershipId : null;
  }
}
