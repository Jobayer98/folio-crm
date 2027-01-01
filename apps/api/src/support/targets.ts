import { randomUUID } from "node:crypto";
import { tickets } from "@folio/database/schema/support";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, gt, isNotNull, lte, or, sql } from "drizzle-orm";
import { NotificationFanout } from "../notifications/public.js";
import { Database, EventHandlers, FeatureAccess, Jobs, failureCode, log, type StoredEvent, type Transaction } from "../platform/public.js";
import { teamManagers, workspaceSettings, workspaceTimezoneChangedEvent } from "../tenancy/public.js";
import { clocksOf, columnsOf, isTold, reschedule, takeAlerts, type Alert } from "./clocks.js";
import { businessHoursChangedEvent } from "./events.js";
import { clockRules } from "./sla-rules.js";
import { recordMissed, type TicketRow } from "./store.js";
import { TICKET_SUBJECT } from "./subjects.js";

const EVERY_SECONDS = 30;
const WORKSPACES = 100;
const BATCH = 100;
const REWORK = 500;

/** Watches the targets of open tickets (BR-SUP-004), and works them out again when the business hours change. */
@Injectable()
export class TicketTargets implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
    @Inject(NotificationFanout) private readonly notifications: NotificationFanout,
  ) {}

  onModuleInit() {
    this.jobs.every({ name: "support.ticket-targets", everySeconds: EVERY_SECONDS, run: () => this.round() });
    const handle = (tx: Transaction, event: StoredEvent) => this.rework(tx, event);
    this.handlers.register({ name: "support.hours-changed", ...businessHoursChangedEvent, handle });
    this.handlers.register({ name: "support.timezone-changed", ...workspaceTimezoneChangedEvent, handle });
  }

  async round(): Promise<void> {
    let after: string | null = null;
    for (;;) {
      const page: Array<{ workspaceId: string }> = await this.database.run({ systemJob: "ticket-sla" }, (tx) =>
        tx
          .selectDistinct({ workspaceId: tickets.workspaceId })
          .from(tickets)
          .where(and(lte(tickets.nextAlertAt, sql`now()`), after === null ? undefined : gt(tickets.workspaceId, after)))
          .orderBy(asc(tickets.workspaceId))
          .limit(WORKSPACES),
      );
      for (const { workspaceId } of page) {
        try {
          while (await this.alert(workspaceId));
        } catch (error) {
          log.warn("The ticket targets of a workspace were not checked.", { workspaceId, errorCode: failureCode(error) });
        }
      }
      if (page.length < WORKSPACES) return;
      after = page.at(-1)?.workspaceId ?? null;
    }
  }

  /** Handles one batch; true when another may follow. A ticket someone is changing right now waits for the next round. */
  private alert(workspaceId: string): Promise<boolean> {
    return this.database.run({ workspaceId }, async (tx) => {
      const { status, suspended, reactivatedAt } = await workspaceSettings(tx, workspaceId);
      if (status !== "ACTIVE") return false;
      const due = await tx
        .select()
        .from(tickets)
        .where(and(eq(tickets.workspaceId, workspaceId), lte(tickets.nextAlertAt, sql`now()`)))
        .orderBy(asc(tickets.nextAlertAt), asc(tickets.id))
        .limit(BATCH)
        .for("update", { skipLocked: true });
      if (due.length === 0) return false;
      const rules = await clockRules(tx, workspaceId);
      const workspace = { suspended, reactivatedAt, open: await this.access.isOpen(workspaceId, "support", tx) };
      for (const ticket of due) {
        // By the hours as they are now: new ones may not have reached this ticket yet.
        const { clocks, alerts } = takeAlerts(reschedule(clocksOf(ticket), rules.calendar), rules.now);
        await tx.update(tickets).set(columnsOf(clocks)).where(and(eq(tickets.workspaceId, workspaceId), eq(tickets.id, ticket.id)));
        await recordMissed(tx, ticket, alerts.filter(({ kind }) => kind === "BREACH").map(({ target }) => target));
        for (const alert of alerts) if (isTold(alert.at, workspace)) await this.tell(tx, ticket, alert);
      }
      return due.length === BATCH;
    });
  }

  private async tell(tx: Transaction, { workspaceId, id, assigneeMembershipId, teamId }: TicketRow, { kind }: Alert) {
    const managers = teamId ? await teamManagers(tx, workspaceId, teamId) : [];
    await this.notifications.notify(
      tx,
      { workspaceId, eventId: randomUUID(), actorKind: "SYSTEM", actorId: null },
      { kind: kind === "BREACH" ? "SLA_BREACHED" : "SLA_WARNING", recipients: [...(assigneeMembershipId ? [assigneeMembershipId] : []), ...managers], subject: { type: TICKET_SUBJECT, id } },
    );
  }

  /** Every running clock with a target gets its due time by the hours in force. Correct when repeated. */
  private async rework(tx: Transaction, { workspaceId }: StoredEvent) {
    if (!workspaceId) return;
    let after: string | null = null;
    for (;;) {
      const page: TicketRow[] = await tx
        .select()
        .from(tickets)
        .where(
          and(
            eq(tickets.workspaceId, workspaceId),
            or(
              and(isNotNull(tickets.firstResponseRunningSince), isNotNull(tickets.firstResponseTargetMinutes)),
              and(isNotNull(tickets.resolutionRunningSince), isNotNull(tickets.resolutionTargetMinutes)),
            ),
            after === null ? undefined : gt(tickets.id, after),
          ),
        )
        .orderBy(asc(tickets.id))
        .limit(REWORK)
        .for("update");
      if (page.length === 0) return;
      const { calendar } = await clockRules(tx, workspaceId);
      const next = page.map((ticket) => {
        const columns = columnsOf(reschedule(clocksOf(ticket), calendar));
        return { id: ticket.id, fd: columns.firstResponseDueAt, fw: columns.firstResponseWarnAt, rd: columns.resolutionDueAt, rw: columns.resolutionWarnAt, na: columns.nextAlertAt };
      });
      await tx.execute(sql`
        update ${tickets} set first_response_due_at = n.fd, first_response_warn_at = n.fw, resolution_due_at = n.rd, resolution_warn_at = n.rw, next_alert_at = n.na
        from jsonb_to_recordset(${JSON.stringify(next)}::jsonb) as n(id uuid, fd timestamptz, fw timestamptz, rd timestamptz, rw timestamptz, na timestamptz)
        where ${tickets.workspaceId} = ${workspaceId} and ${tickets.id} = n.id`);
      if (page.length < REWORK) return;
      after = page.at(-1)?.id ?? null;
    }
  }
}
