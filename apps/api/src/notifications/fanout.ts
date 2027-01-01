import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readNotificationRetention } from "@folio/config/env";
import { mandatoryNotificationKinds, notificationPreferences, notifications, type NotificationKind } from "@folio/database/schema/notifications";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { conversationAssignedEvent, messageReceivedEvent } from "../communication/public.js";
import { exportReadyEvent, importFinishedEvent } from "../data-transfer/public.js";
import { taskAssignedEvent } from "../engagement/public.js";
import { connectionAttentionEvent, webhookPausedEvent } from "../integrations/public.js";
import { leadAssignedEvent } from "../leads/public.js";
import { Database, ErasurePurgers, EventHandlers, Participants, Purges, Signals, WorkRefused, type StoredEvent, type Transaction } from "../platform/public.js";
import { dealAssignedEvent } from "../sales/public.js";
import { quoteStatusChangedEvent } from "../sales-operations/public.js";
import { isActiveMember, membersWithPermission } from "../tenancy/public.js";

class InvalidEvent extends WorkRefused {
  readonly code = "INVALID_EVENT";
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown, name: string) => {
  if (typeof value !== "string" || !uuid.test(value)) throw new InvalidEvent(`The event's ${name} is not an ID.`);
  return value.toLowerCase();
};
const optionalId = (value: unknown, name: string) => (value === null || value === undefined ? null : id(value, name));

/** Kinds that report the end of the recipient's own job: telling them is the point, so BR-NTF-002's self rule skips them. */
const ownJobKinds: readonly NotificationKind[] = ["IMPORT_FINISHED", "EXPORT_READY"];

/** What gives rise to a notification; `eventId` keeps a repeat from adding a second row. */
export interface NotificationCause {
  workspaceId: string;
  eventId: string;
  actorKind: StoredEvent["actorKind"];
  /** The acting member, connection or rule; null for the system. */
  actorId: string | null;
}

export interface Delivery {
  kind: NotificationKind;
  recipients: string[];
  subject: { type: string; id: string };
  jobId?: string | null;
}

export const NOTIFICATIONS_ERASURE = "notifications.workspace";

/**
 * Turns events into notifications (BR-NTF-001 to 007) in the worker. Each handler runs in the consumer's unit of work
 * with its processed marker, so a redelivered event adds nothing (BR-NTF-006). Rows of one bulk job and kind collapse
 * into one counted row. After commit, each recipient's open pages get a signal.
 */
@Injectable()
export class NotificationFanout implements OnModuleInit {
  private readonly retention = readNotificationRetention(process.env);

  constructor(
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(Signals) private readonly signals: Signals,
    @Inject(Purges) private readonly purges: Purges,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Database) private readonly database: Database,
  ) {}

  onModuleInit() {
    const on = (name: string, event: { type: string; version: number }, plan: (tx: Transaction, event: StoredEvent, payload: Record<string, unknown>) => Promise<Delivery>) =>
      this.handlers.register({
        name,
        ...event,
        handle: async (tx, stored) => {
          if (!stored.workspaceId) throw new InvalidEvent("A notification event without a workspace.");
          const payload = (stored.payload ?? {}) as Record<string, unknown>;
          const actorId = stored.actorKind === "MEMBER" ? stored.actorMembershipId : stored.actorId;
          await this.notify(tx, { workspaceId: stored.workspaceId, eventId: stored.id, actorKind: stored.actorKind, actorId }, await plan(tx, stored, payload));
        },
      });
    on("notifications.lead-assigned", leadAssignedEvent, async (_tx, _e, p) => ({
      kind: "LEAD_ASSIGNED",
      recipients: [id(p.toMembershipId, "toMembershipId")],
      subject: { type: "lead", id: id(p.leadId, "leadId") },
      jobId: optionalId(p.jobId, "jobId"),
    }));
    on("notifications.deal-assigned", dealAssignedEvent, async (_tx, _e, p) => ({
      kind: "DEAL_ASSIGNED",
      recipients: [id(p.toMembershipId, "toMembershipId")],
      subject: { type: "deal", id: id(p.dealId, "dealId") },
      jobId: optionalId(p.jobId, "jobId"),
    }));
    on("notifications.task-assigned", taskAssignedEvent, async (_tx, _e, p) => ({
      kind: "TASK_ASSIGNED",
      recipients: [id(p.assigneeMembershipId, "assigneeMembershipId")],
      subject: { type: "task", id: id(p.taskId, "taskId") },
      jobId: optionalId(p.jobId, "jobId"),
    }));
    on("notifications.import-finished", importFinishedEvent, async (_tx, _e, p) => ({
      kind: "IMPORT_FINISHED",
      recipients: [id(p.createdByMembershipId, "createdByMembershipId")],
      subject: { type: "import", id: id(p.importJobId, "importJobId") },
    }));
    on("notifications.export-ready", exportReadyEvent, async (_tx, _e, p) => ({
      kind: "EXPORT_READY",
      recipients: [id(p.createdByMembershipId, "createdByMembershipId")],
      subject: { type: "export", id: id(p.exportId, "exportId") },
    }));
    on("notifications.connection-attention", connectionAttentionEvent, async (tx, e, p) => ({
      kind: "INTEGRATION_ATTENTION",
      recipients: await membersWithPermission(tx, e.workspaceId as string, "integrations.manage"),
      subject: { type: "integration", id: id(p.connectionId, "connectionId") },
    }));
    // The same kind as a failing connection: both are integrations that stopped, and neither can be turned off.
    on("notifications.webhook-paused", webhookPausedEvent, async (tx, e, p) => ({
      kind: "INTEGRATION_ATTENTION",
      recipients: await membersWithPermission(tx, e.workspaceId as string, "integrations.manage"),
      subject: { type: "webhook", id: id(p.webhookId, "webhookId") },
    }));

    on("notifications.conversation-assigned", conversationAssignedEvent, async (_tx, _e, p) => ({
      kind: "CONVERSATION_ASSIGNED",
      recipients: p.toMembershipId === null ? [] : [id(p.toMembershipId, "toMembershipId")],
      subject: { type: "conversation", id: id(p.conversationId, "conversationId") },
    }));
    // A reply on an assigned conversation tells its assignee; the first message of a new one comes with its assignment.
    on("notifications.conversation-reply", messageReceivedEvent, async (_tx, _e, p) => ({
      kind: "CONVERSATION_REPLY",
      recipients: p.newConversation === true || p.assigneeMembershipId == null ? [] : [id(p.assigneeMembershipId, "assigneeMembershipId")],
      subject: { type: "conversation", id: id(p.conversationId, "conversationId") },
    }));
    // What the customer or the calendar decided concerns the deal's owner; sending and replacing are the team's own work.
    on("notifications.quote-status-changed", quoteStatusChangedEvent, async (_tx, _e, p) => ({
      kind: "QUOTE_STATUS_CHANGED",
      recipients: ["ACCEPTED", "DECLINED", "EXPIRED"].includes(String(p.to)) && p.dealOwnerMembershipId != null ? [id(p.dealOwnerMembershipId, "dealOwnerMembershipId")] : [],
      subject: { type: "quote", id: id(p.quoteId, "quoteId") },
    }));

    this.purges.register({ name: "notifications.retention", purgeExpired: (limit) => this.purgeExpired(limit) });
    this.participants.register(ErasurePurgers, {
      name: NOTIFICATIONS_ERASURE,
      impl: { name: NOTIFICATIONS_ERASURE, prepare: async () => {}, purge: (tx, workspaceId, limit) => this.erase(tx, workspaceId, limit) },
    });
  }

  /**
   * `notify`: tells the recipients who are active members and want this kind, in the caller's unit of work. The acting
   * member is left out, unless the kind reports the end of their own job.
   */
  async notify(tx: Transaction, cause: NotificationCause, delivery: Delivery) {
    const { workspaceId } = cause;
    const mandatory = mandatoryNotificationKinds.includes(delivery.kind);
    const self = cause.actorKind === "MEMBER" && !ownJobKinds.includes(delivery.kind) ? cause.actorId : null;
    const candidates = [...new Set(delivery.recipients)].filter((recipient) => recipient !== self);
    if (candidates.length === 0) return;
    const off = mandatory
      ? new Set<string>()
      : new Set(
          (
            await tx
              .select({ membershipId: notificationPreferences.membershipId })
              .from(notificationPreferences)
              .where(
                and(
                  eq(notificationPreferences.workspaceId, workspaceId),
                  eq(notificationPreferences.kind, delivery.kind),
                  eq(notificationPreferences.enabled, false),
                  inArray(notificationPreferences.membershipId, candidates),
                ),
              )
          ).map((row) => row.membershipId),
        );
    const recipients: string[] = [];
    for (const recipient of candidates) {
      if (off.has(recipient)) continue;
      if (await isActiveMember(tx, { workspaceId }, recipient)) recipients.push(recipient);
    }
    if (recipients.length === 0) return;
    for (const recipient of recipients) {
      const row = {
        workspaceId,
        recipientMembershipId: recipient,
        kind: delivery.kind,
        subjectType: delivery.subject.type,
        subjectId: delivery.subject.id,
        actorKind: cause.actorKind,
        actorId: cause.actorId,
        jobId: delivery.jobId ?? null,
        eventId: cause.eventId,
      };
      if (delivery.jobId) {
        // BR-NTF-002: one row per job and kind; each further record raises the count and makes it new and unread again.
        await tx
          .insert(notifications)
          .values(row)
          .onConflictDoUpdate({
            target: [notifications.workspaceId, notifications.recipientMembershipId, notifications.kind, notifications.jobId],
            targetWhere: isNotNull(notifications.jobId),
            set: { itemCount: sql`${notifications.itemCount} + 1`, readAt: null, createdAt: sql`statement_timestamp()` },
          });
      } else {
        await tx.insert(notifications).values(row).onConflictDoNothing();
      }
    }
    this.signals.publish(workspaceId, recipients, { topic: "notifications" });
  }

  /** BR-NTF-005: read rows after `NOTIFICATION_READ_DAYS`, unread ones after `NOTIFICATION_UNREAD_DAYS`. */
  private purgeExpired(limit: number) {
    return this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      const old = tx
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          sql`(${notifications.readAt} is not null and ${notifications.createdAt} < now() - make_interval(days => ${this.retention.readDays}))
            or (${notifications.readAt} is null and ${notifications.createdAt} < now() - make_interval(days => ${this.retention.unreadDays}))`,
        )
        .limit(limit);
      return (await tx.delete(notifications).where(inArray(notifications.id, old))).rowCount ?? 0;
    });
  }

  /** A workspace's erasure removes its notifications and preferences. */
  private async erase(tx: Transaction, workspaceId: string, limit: number) {
    let removed = 0;
    for (const table of [notifications, notificationPreferences]) {
      if (removed >= limit) break;
      const deleted = await tx.execute(
        sql`delete from ${table} where ctid = any(array(select ctid from ${table} where workspace_id = ${workspaceId} limit ${limit - removed}))`,
      );
      removed += deleted.rowCount ?? 0;
    }
    return removed;
  }
}

