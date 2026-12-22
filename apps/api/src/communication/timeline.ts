import { conversationLinks as links, conversations, messages } from "@folio/database/schema/communication";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { TimelineSources, type TimelineEmail, type TimelineSource, type TimelineTargets } from "../engagement/public.js";
import { Participants, type Transaction } from "../platform/public.js";
import { can, type ActorContext } from "../tenancy/public.js";
import { microseconds } from "./cursor.js";
import { conversationScope } from "./scope.js";

const PREVIEW = 200;

/**
 * Emails on record timelines: those of conversations linked to the record or to a record its timeline is composed from,
 * inside the reader's conversation scope (BR-COM-006). Internal notes stay in the inbox (BR-COM-009).
 */
@Injectable()
export class ConversationTimeline implements OnModuleInit, TimelineSource {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(TimelineSources, { name: "communication.emails", impl: this });
  }

  async emails(tx: Transaction, actor: ActorContext, targets: TimelineTargets, after: { value: string; id: string } | undefined, limit: number): Promise<TimelineEmail[]> {
    if (!can(actor, "conversations.read")) return [];
    const { root } = targets;
    const contactIds = [...targets.contactIds, ...(root.type === "contact" ? [root.id] : [])];
    const leadIds = [...targets.leadIds, ...(root.type === "lead" ? [root.id] : [])];
    const about = or(
      contactIds.length ? inArray(links.contactId, contactIds) : undefined,
      leadIds.length ? inArray(links.leadId, leadIds) : undefined,
      root.type === "company" ? eq(links.companyId, root.id) : undefined,
    );
    if (!about) return [];
    const linked = tx
      .select({ id: links.conversationId })
      .from(links)
      .where(and(eq(links.workspaceId, actor.workspaceId), about));
    const rows = await tx
      .select({
        id: messages.id,
        position: microseconds(messages.sentAt),
        conversationId: messages.conversationId,
        direction: messages.direction,
        subject: messages.subject,
        text: sql<string>`left(${messages.bodyText}, ${PREVIEW * 4})`,
        fromAddress: messages.fromAddress,
        fromName: messages.fromName,
        to: messages.toAddresses,
        sentAt: messages.sentAt,
      })
      .from(messages)
      .innerJoin(conversations, and(eq(conversations.workspaceId, messages.workspaceId), eq(conversations.id, messages.conversationId)))
      .where(
        and(
          eq(messages.workspaceId, actor.workspaceId),
          eq(messages.visibility, "EXTERNAL"),
          inArray(messages.conversationId, linked),
          await conversationScope(tx, actor),
          after
            ? or(
                sql`${messages.sentAt} < ${after.value}::timestamptz`,
                and(sql`${messages.sentAt} = ${after.value}::timestamptz`, sql`${messages.id} > ${after.id}::uuid`),
              )
            : undefined,
        ),
      )
      .orderBy(desc(messages.sentAt), asc(messages.id))
      .limit(limit);
    return rows.map((row) => ({
      id: row.id,
      position: row.position,
      conversationId: row.conversationId,
      direction: row.direction,
      subject: row.subject,
      preview: Array.from(row.text.replace(/\s+/g, " ").trim()).slice(0, PREVIEW).join(""),
      correspondent:
        row.direction === "INBOUND"
          ? row.fromAddress
            ? { address: row.fromAddress, name: row.fromName }
            : null
          : row.to[0]
            ? { address: row.to[0], name: null }
            : null,
      occurredAt: row.sentAt.toISOString(),
    }));
  }
}
