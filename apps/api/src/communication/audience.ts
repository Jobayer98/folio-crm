import { channelAccounts as accounts, conversations, inboxMembers } from "@folio/database/schema/communication";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import { NotificationSubjects, Participants, Signals, type Transaction } from "../platform/public.js";
import { membersWithPermission, type ActorContext } from "../tenancy/public.js";
import { conversationScope } from "./scope.js";

/**
 * Live updates and notification subjects for conversations. A change is announced to the members who work the
 * conversation: its mailbox's owner, its assignee, its inbox's members and, for a shared mailbox, those who manage
 * inboxes. A member who sees it only through a linked record finds the change on their next load. A signal names the
 * conversation's ID only.
 */
@Injectable()
export class ConversationAudience implements OnModuleInit {
  constructor(
    @Inject(Signals) private readonly signals: Signals,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    // Names conversations in notifications (BR-NTF-003): only those the reader can see now (BR-COM-006).
    this.participants.register(NotificationSubjects, {
      name: "communication.conversation",
      impl: {
        type: "conversation",
        describe: async (tx: Transaction, reader: ActorContext, ids: readonly string[]) => {
          if (ids.length === 0) return [];
          const rows = await tx
            .select({ id: conversations.id, subject: conversations.subject })
            .from(conversations)
            .where(and(eq(conversations.workspaceId, reader.workspaceId), inArray(conversations.id, [...ids]), await conversationScope(tx, reader)));
          return rows.map((row) => ({ id: row.id, title: row.subject || "(no subject)", href: `/inbox?conversation=${row.id}` }));
        },
      },
    });
  }

  /** Publishes, after the caller's unit of work commits, that these conversations changed. */
  async announce(tx: Transaction, workspaceId: string, conversationIds: readonly string[]) {
    const ids = [...new Set(conversationIds)];
    if (ids.length === 0) return;
    const rows = await tx
      .select({ inboxId: conversations.inboxId, assignee: conversations.assigneeMembershipId, kind: accounts.kind, owner: accounts.ownerMembershipId })
      .from(conversations)
      .innerJoin(accounts, and(eq(accounts.workspaceId, conversations.workspaceId), eq(accounts.id, conversations.channelAccountId)))
      .where(and(eq(conversations.workspaceId, workspaceId), inArray(conversations.id, ids)));
    const recipients = new Set<string>();
    for (const row of rows) {
      if (row.owner) recipients.add(row.owner);
      if (row.assignee) recipients.add(row.assignee);
    }
    const inboxIds = [...new Set(rows.flatMap((row) => row.inboxId ?? []))];
    if (inboxIds.length) {
      const members = await tx
        .select({ id: inboxMembers.membershipId })
        .from(inboxMembers)
        .where(and(eq(inboxMembers.workspaceId, workspaceId), inArray(inboxMembers.inboxId, inboxIds)));
      for (const member of members) recipients.add(member.id);
    }
    if (rows.some((row) => row.kind === "SHARED")) for (const id of await membersWithPermission(tx, workspaceId, "inboxes.manage")) recipients.add(id);
    this.signals.publish(workspaceId, [...recipients], { topic: "conversation", ids });
  }
}
