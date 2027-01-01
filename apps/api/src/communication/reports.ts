import { Inject, Injectable } from "@nestjs/common";
import { channelAccounts as accounts, conversations, messages } from "@folio/database/schema/communication";
import { and, eq, gte, sql } from "drizzle-orm";
import { Database, endOfDay, startOfDay } from "../platform/public.js";
import { isAdministrator, workloadOf, workspaceSettings, type ActorContext } from "../tenancy/public.js";
import { conversationScope } from "./scope.js";

/** Conversations' part of the team report (BR-ANL-015). */
@Injectable()
export class ConversationReports {
  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * Each member's median minutes from a conversation's first incoming message to the first answer sent after it, for
   * the conversations whose first answer was theirs and went out in the period. An answer sent from a personal mailbox
   * outside the app is its owner's; one from a shared mailbox without a known author is nobody's. Notes and messages
   * that were not sent do not answer. Only conversations the actor can see now count, except for Owners
   * and Admins, for whom every one does, also those in personal mailboxes they cannot open (BR-ANL-016). A member
   * without any is absent.
   */
  firstResponses(actor: ActorContext, members: readonly string[], period: { from: string; to: string }): Promise<Map<string, number>> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { timezone } = await workspaceSettings(tx, actor.workspaceId);
      const start = startOfDay(period.from, timezone);
      const asked = tx
        .select({ at: sql<Date | null>`min(${messages.sentAt})`.as("asked_at") })
        .from(messages)
        .where(and(eq(messages.workspaceId, conversations.workspaceId), eq(messages.conversationId, conversations.id), eq(messages.direction, "INBOUND")))
        .as("asked");
      const answered = tx
        .select({ at: sql<Date>`${messages.sentAt}`.as("answered_at"), author: sql<string | null>`${messages.authorMembershipId}`.as("answer_author") })
        .from(messages)
        .where(
          and(
            eq(messages.workspaceId, conversations.workspaceId),
            eq(messages.conversationId, conversations.id),
            eq(messages.direction, "OUTBOUND"),
            eq(messages.visibility, "EXTERNAL"),
            // Mail read from a mailbox has no sending state: it was sent.
            sql`coalesce(${messages.status}, 'SENT') in ('SENT', 'DELIVERED')`,
            sql`${messages.sentAt} >= ${asked.at}`,
          ),
        )
        .orderBy(messages.sentAt, messages.id)
        .limit(1)
        .as("answered");
      const member = sql<string>`coalesce(${answered.author}, ${accounts.ownerMembershipId})`;
      const rows = await tx
        .select({
          member,
          minutes: sql<number>`round((percentile_cont(0.5) within group (order by extract(epoch from ${answered.at} - ${asked.at})) / 60)::numeric, 1)::float8`,
        })
        .from(conversations)
        .innerJoin(accounts, and(eq(accounts.workspaceId, conversations.workspaceId), eq(accounts.id, conversations.channelAccountId)))
        .innerJoinLateral(asked, sql`true`)
        .innerJoinLateral(answered, sql`true`)
        .where(
          and(
            eq(conversations.workspaceId, actor.workspaceId),
            // An answer in the period makes the latest message at least that recent; older conversations leave early.
            gte(conversations.lastMessageAt, start),
            sql`${answered.at} >= ${start} and ${answered.at} < ${endOfDay(period.to, timezone)}`,
            workloadOf(members, member),
            isAdministrator(actor) ? undefined : await conversationScope(tx, actor),
          ),
        )
        .groupBy(member);
      return new Map(rows.map((row) => [row.member, row.minutes]));
    });
  }
}
