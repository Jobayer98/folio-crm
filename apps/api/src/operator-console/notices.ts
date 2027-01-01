import { type OperatorNoticesRead, type OperatorPermission, type OperatorPreferences, defaultPreferences } from "@folio/contracts/operator-console";
import type { SettingsValues } from "@folio/contracts/platform-settings";
import {
  type OperatorNoticeKind, operatorBusinessLives as lives, operatorBusinesses as businesses, operatorDisputes as disputes, operatorNoticeKinds, operatorNotifications as notifications, operatorPayments as payments, operatorRoles, operatorSubscriptions as subscriptions, operators, supportAccessRequests as accessRequests, supportRequests as tickets,
} from "@folio/database/schema/operator-console";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql, type SQL } from "drizzle-orm";
import { EventHandlers, HealthRecords, JobBoard, Jobs, OperatorDatabase, Purges, failureCode, log, outbox, settingsIn, type StoredEvent, type Transaction } from "../platform/public.js";
import { workspaceReactivatedEvent, workspaceSuspendedEvent } from "../tenancy/public.js";
import { decisionOf, decisionSubject, stateAt } from "./access-rules.js";
import type { OperatorContext } from "./sign-in.js";
import { accessDecided } from "./support-access.js";

const EVERY_SECONDS = 60;
/** What happened longer ago is not news any more, also after the workers were away. */
const NEWS_DAYS = 3;
const SHOWN = 30;
const KEPT_DAYS = 90;
const BATCH = 200;
const DAY_MS = 86_400_000;
/** So long before the last day for an answer to a dispute, staff are reminded. */
const REMINDER_DAYS = 2;
/** The summary of a week comes on Monday from this hour on, in UTC. */
const SUMMARY_HOUR = 7;

/** What an operator must be allowed to see to get a notice (BR-OPS-044). */
const permissionFor: Record<OperatorNoticeKind, OperatorPermission> = {
  NEW_BUSINESS: "businesses.view",
  PAYMENT_FAILED: "billing.view",
  BUSINESS_SUSPENDED: "businesses.view",
  BUSINESS_REACTIVATED: "businesses.view",
  INCIDENT: "operations.view",
  DEAD_JOB: "operations.view",
  WEEKLY_SUMMARY: "businesses.view",
  UNASSIGNED_TICKET: "support.view",
  DISPUTE: "billing.view",
  DISPUTE_DUE: "billing.view",
  ACCESS_DECISION: "support.view",
};
/** The kinds that can also come by email, and the choice behind each. */
const preferenceFor: Partial<Record<OperatorNoticeKind, keyof OperatorPreferences>> = { INCIDENT: "incidents", DISPUTE: "disputes", DISPUTE_DUE: "disputes", ACCESS_DECISION: "accessDecisions", WEEKLY_SUMMARY: "weeklySummary" };
/** The switch of the platform settings that decides whether a kind exists at all (BR-OPS-044). */
export const noticeSwitch: Record<OperatorNoticeKind, keyof SettingsValues["notifications"]> = {
  NEW_BUSINESS: "newBusiness",
  PAYMENT_FAILED: "paymentFailed",
  BUSINESS_SUSPENDED: "suspensions",
  BUSINESS_REACTIVATED: "suspensions",
  INCIDENT: "incidents",
  DEAD_JOB: "deadJobs",
  WEEKLY_SUMMARY: "weeklySummary",
  UNASSIGNED_TICKET: "unassignedTickets",
  DISPUTE: "disputes",
  DISPUTE_DUE: "disputes",
  ACCESS_DECISION: "accessDecisions",
};
export const noticeEmailDue = { type: "operator-console.notice-email-due", version: 1 } as const;

const kindsOf = ({ permissions }: Pick<OperatorContext, "permissions">) => operatorNoticeKinds.filter((kind) => permissions.has(permissionFor[kind]));

export interface Fact {
  kind: OperatorNoticeKind;
  /** The same for the same thing, however often it is found. */
  subject: string;
  businessId?: string;
  /** Only for this operator, whom it concerns; else for everybody who may see it. */
  operatorId?: string;
}

/** The Monday of the last whole week, once its summary is due. */
export function summaryWeek(now: Date): string {
  const time = now.getTime() - SUMMARY_HOUR * 3_600_000;
  const sinceMonday = (new Date(time).getUTCDay() + 6) % 7;
  return new Date(time - (sinceMonday + 7) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Tells operators what happened (BR-OPS-044). The worker looks every minute for what is new, so nothing that was missed
 * stays untold; a thing that anybody was told about is not told again, also not to an operator who came later.
 */
@Injectable()
export class Notices implements OnModuleInit {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(HealthRecords) private readonly records: HealthRecords,
    @Inject(JobBoard) private readonly board: JobBoard,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(Purges) private readonly purges: Purges,
  ) {}

  onModuleInit() {
    this.jobs.every({ name: "operator-console.notices", everySeconds: EVERY_SECONDS, run: () => this.round() });
    this.handlers.register({ name: "operator.business-suspended", ...workspaceSuspendedEvent, handle: (_tx, event) => this.changed("BUSINESS_SUSPENDED", event) });
    this.handlers.register({ name: "operator.business-reactivated", ...workspaceReactivatedEvent, handle: (_tx, event) => this.changed("BUSINESS_REACTIVATED", event) });
    this.handlers.register({ name: "operator.access-decided", ...accessDecided, handle: (_tx, event) => this.decided(event) });
    this.purges.register({ name: "operator-console.notices", purgeExpired: (limit) => this.purge(limit) });
  }

  /** Each source by itself: while one cannot be read, the others are still told. */
  async round(now = new Date()): Promise<void> {
    if (!this.console.configured) return;
    const since = new Date(now.getTime() - NEWS_DAYS * DAY_MS);
    const sources: Record<string, () => Promise<Fact[]>> = {
      businesses: () => this.console.run((tx) => newBusinesses(tx, since)),
      payments: () => this.console.run(failedPayments),
      disputes: () => this.console.run((tx) => awaitedAnswers(tx, now)),
      reminders: () => this.console.run((tx) => answersDue(tx, now)),
      incidents: async () => {
        const { rows } = await this.console.run((tx) => this.records.incidents(tx, { offset: 0, limit: BATCH }));
        return rows.filter((row) => !row.resolvedAt || row.startedAt > since.toISOString()).map(({ id }) => ({ kind: "INCIDENT", subject: id }));
      },
      tickets: () => this.console.run((tx) => untakenTickets(tx, since)),
      jobs: () => this.deadJobs(since),
      summary: async () => [{ kind: "WEEKLY_SUMMARY", subject: summaryWeek(now) }],
    };
    for (const [source, read] of Object.entries(sources)) {
      try {
        const facts = await read();
        if (facts.length > 0) await this.console.run((tx) => raise(tx, facts));
      } catch (error) {
        log.warn("Administrators could not be told what is new.", { handler: source, errorCode: failureCode(error) });
      }
    }
  }

  async list(operator: Pick<OperatorContext, "id" | "permissions">) {
    const mine = and(eq(notifications.operatorId, operator.id), inArray(notifications.kind, kindsOf(operator)));
    return this.console.run(async (tx) => {
      const rows = await tx.select().from(notifications).where(mine).orderBy(sql`${notifications.createdAt} desc nulls last`, sql`${notifications.id} desc nulls last`).limit(SHOWN);
      const unread = await tx.$count(notifications, and(mine, isNull(notifications.readAt)));
      const ids = rows.flatMap(({ businessId }) => businessId ?? []);
      const names = new Map(ids.length ? (await tx.select({ id: businesses.id, name: businesses.name }).from(businesses).where(inArray(businesses.id, ids))).map(({ id, name }) => [id, name]) : []);
      const titles = await this.records.titles(tx, rows.filter(({ kind }) => kind === "INCIDENT").map(({ subject }) => subject));
      const disputed = rows.filter(({ kind }) => isDispute(kind)).map(({ subject }) => disputeOf(subject));
      const invoices = new Map(disputed.length ? (await tx.select({ id: disputes.id, invoiceId: disputes.invoiceId }).from(disputes).where(inArray(disputes.id, disputed))).map(({ id, invoiceId }) => [id, invoiceId]) : []);
      return {
        data: {
          unread,
          items: rows.map(({ id, kind, subject, businessId, createdAt, readAt }) => ({
            id,
            kind,
            target: kind === "UNASSIGNED_TICKET" ? subject : kind === "ACCESS_DECISION" ? (decisionOf(subject)?.requestId ?? null) : isDispute(kind) ? (invoices.get(disputeOf(subject)) ?? null) : businessId ?? (kind === "INCIDENT" ? subject : null),
            // Null once the business was erased.
            label: businessId ? (names.get(businessId) ?? null) : kind === "INCIDENT" ? (titles.get(subject) ?? null) : kind === "DEAD_JOB" ? (subject.split(" ")[1] ?? null) : subject,
            createdAt: createdAt.toISOString(),
            readAt: readAt?.toISOString() ?? null,
          })),
        },
      };
    });
  }

  /** Marks the operator's own notices only. One that is read, or somebody else's, stays as it is. */
  async read(operator: Pick<OperatorContext, "id" | "permissions">, { id, until }: OperatorNoticesRead): Promise<void> {
    // The answer cut the time to milliseconds, so the newest one shown is a little later than it says.
    const which = id ? eq(notifications.id, id) : lt(notifications.createdAt, new Date(Date.parse(until as string) + 1));
    await this.console.run((tx) =>
      tx
        .update(notifications)
        .set({ readAt: sql`statement_timestamp()` })
        .where(and(eq(notifications.operatorId, operator.id), inArray(notifications.kind, kindsOf(operator)), isNull(notifications.readAt), which)),
    );
  }

  private async changed(kind: "BUSINESS_SUSPENDED" | "BUSINESS_REACTIVATED", event: StoredEvent): Promise<void> {
    const { id: subject, workspaceId: businessId } = event;
    if (!this.console.configured || !businessId) return;
    await this.console.run((tx) => raise(tx, [{ kind, subject, businessId }]));
  }

  /** For the operator who asked, and nobody else. */
  private async decided({ payload, workspaceId: businessId }: StoredEvent): Promise<void> {
    const { requestId, decision } = (payload ?? {}) as { requestId?: unknown; decision?: unknown };
    if (!this.console.configured || !businessId || typeof requestId !== "string" || (decision !== "ACTIVE" && decision !== "DENIED")) return;
    await this.console.run(async (tx) => {
      const [request] = await tx.select({ operatorId: accessRequests.operatorId }).from(accessRequests).where(and(eq(accessRequests.id, requestId), eq(accessRequests.workspaceId, businessId)));
      if (request) await raise(tx, [{ kind: "ACCESS_DECISION", subject: decisionSubject(requestId, decision), businessId, operatorId: request.operatorId }]);
    });
  }

  /** One notice a day for each kind of job: when a provider is away, hundreds of the same kind die together. */
  private async deadJobs(since: Date): Promise<Fact[]> {
    const { jobs } = await this.board.read(undefined, ["dead"]);
    const subjects = jobs.flatMap(({ queue, name, finishedAt }) => (finishedAt && finishedAt > since ? `${queue} ${name} ${finishedAt.toISOString().slice(0, 10)}` : []));
    return [...new Set(subjects)].map((subject) => ({ kind: "DEAD_JOB", subject }));
  }

  private async purge(limit: number): Promise<number> {
    if (!this.console.configured) return 0;
    return this.console.run(async (tx) => {
      const old = tx.select({ id: notifications.id }).from(notifications).where(lt(notifications.createdAt, sql`now() - make_interval(days => ${KEPT_DAYS})`)).limit(limit);
      return (await tx.delete(notifications).where(inArray(notifications.id, old))).rowCount ?? 0;
    });
  }
}

const untold = (kind: OperatorNoticeKind, subject: ReturnType<typeof sql>) => sql`not exists (select 1 from ${notifications} where ${notifications.kind} = ${kind} and ${notifications.subject} = ${subject})`;

async function newBusinesses(tx: Transaction, since: Date): Promise<Fact[]> {
  const rows = await tx
    .select({ id: lives.id })
    .from(lives)
    .where(and(isNull(lives.erasedAt), sql`${lives.registeredAt} > ${since.toISOString()}::timestamptz`, untold("NEW_BUSINESS", sql`${lives.id}::text`)))
    .orderBy(asc(lives.registeredAt), asc(lives.id))
    .limit(BATCH);
  return rows.map(({ id }) => ({ kind: "NEW_BUSINESS", subject: id, businessId: id }));
}

/** Questions of customers that nobody has taken yet. */
async function untakenTickets(tx: Transaction, since: Date): Promise<Fact[]> {
  const rows = await tx
    .select({ id: tickets.id, businessId: tickets.workspaceId })
    .from(tickets)
    .where(and(eq(tickets.status, "OPEN"), isNull(tickets.assigneeId), sql`${tickets.createdAt} > ${since.toISOString()}::timestamptz`, untold("UNASSIGNED_TICKET", sql`${tickets.id}::text`)))
    .orderBy(asc(tickets.createdAt), asc(tickets.id))
    .limit(BATCH);
  return rows.map(({ id, businessId }) => ({ kind: "UNASSIGNED_TICKET", subject: id, businessId }));
}

/** A failed payment starts a time of grace. Its end tells one failure from the next one of the same business. */
async function failedPayments(tx: Transaction): Promise<Fact[]> {
  const subject = sql<string>`${subscriptions.businessId}::text || ' ' || extract(epoch from ${subscriptions.graceEndsAt})::bigint::text`;
  const rows = await tx
    .select({ businessId: subscriptions.businessId, subject })
    .from(subscriptions)
    .where(and(eq(subscriptions.state, "PAST_DUE"), untold("PAYMENT_FAILED", subject)))
    .orderBy(asc(subscriptions.graceEndsAt), asc(subscriptions.businessId))
    .limit(BATCH);
  return rows.map((row) => ({ kind: "PAYMENT_FAILED", ...row }));
}

/**
 * Disputes and questions of banks that wait for an answer, however long they are known: without one the money is lost.
 * The state is part of the subject, so a question that becomes a dispute is told again.
 */
async function awaitedAnswers(tx: Transaction, now: Date): Promise<Fact[]> {
  return (await waiting(tx, now, untold("DISPUTE", disputeSubject))).map((row) => ({ kind: "DISPUTE", ...row }));
}
/** Those whose last day is near. Whoever heard of one only within these days needs no second notice. */
async function answersDue(tx: Transaction, now: Date): Promise<Fact[]> {
  const lead = sql`make_interval(days => ${REMINDER_DAYS})`;
  const toldBefore = sql`exists (select 1 from ${notifications} where ${notifications.kind} = 'DISPUTE' and ${notifications.subject} = ${disputeSubject} and ${notifications.createdAt} < ${disputes.respondBy} - ${lead})`;
  const near = sql`${disputes.respondBy} <= ${now.toISOString()}::timestamptz + ${lead}`;
  return (await waiting(tx, now, and(near, toldBefore, untold("DISPUTE_DUE", disputeSubject)))).map((row) => ({ kind: "DISPUTE_DUE", ...row }));
}
const disputeSubject = sql<string>`${disputes.id}::text || ' ' || ${disputes.state}`;
const waiting = (tx: Transaction, now: Date, which: SQL | undefined) =>
  tx
    .select({ businessId: payments.businessId, subject: disputeSubject })
    .from(disputes)
    .innerJoin(payments, eq(payments.id, disputes.paymentId))
    .where(and(inArray(disputes.state, ["OPEN", "INQUIRY"]), gt(disputes.respondBy, now), which))
    .orderBy(asc(disputes.respondBy), asc(disputes.id))
    .limit(BATCH);
export const isDispute = (kind: OperatorNoticeKind) => kind === "DISPUTE" || kind === "DISPUTE_DUE";
const disputeOf = (subject: string) => subject.split(" ")[0] ?? "";

/** The dispute behind a notice, as long as it is in the state that was told and still waits for an answer. */
export async function awaitedDispute(tx: Transaction, subject: string) {
  const [found] = await tx.select().from(disputes).where(and(eq(disputes.id, disputeOf(subject)), gt(disputes.respondBy, sql`now()`)));
  return found && subject.endsWith(` ${found.state}`) ? found : undefined;
}

/** The request behind a notice of its decision; undefined once the business was erased, or when the approved access is over again. */
export async function decidedAccess(tx: Transaction, subject: string) {
  const decided = decisionOf(subject);
  if (!decided) return undefined;
  const [found] = await tx
    .select({ id: accessRequests.id, number: accessRequests.number, state: accessRequests.state, expiresAt: accessRequests.expiresAt, businessName: businesses.name })
    .from(accessRequests)
    .innerJoin(businesses, eq(businesses.id, accessRequests.workspaceId))
    .where(eq(accessRequests.id, decided.requestId));
  if (!found || stateAt(found, new Date()) !== decided.decision) return undefined;
  return { id: found.id, number: found.number, businessName: found.businessName, decision: decided.decision };
}

/**
 * Gives each active operator who may see it one notice of each fact that nobody was told about yet. A kind that is
 * switched off reaches nobody, and by email neither.
 */
export async function raise(tx: Transaction, facts: readonly Fact[]): Promise<void> {
  const { values: switches } = await settingsIn(tx, "notifications");
  const wanted = facts.filter(({ kind }) => switches[noticeSwitch[kind]]);
  if (wanted.length === 0) return;
  const told = new Set(
    (await tx.select({ kind: notifications.kind, subject: notifications.subject }).from(notifications).where(inArray(notifications.subject, wanted.map(({ subject }) => subject)))).map(({ kind, subject }) => `${kind} ${subject}`),
  );
  const fresh = wanted.filter(({ kind, subject }) => !told.has(`${kind} ${subject}`));
  if (fresh.length === 0) return;
  const people = await tx
    .select({ id: operators.id, permissions: operatorRoles.permissions, preferences: operators.preferences })
    .from(operators)
    .innerJoin(operatorRoles, eq(operatorRoles.id, operators.roleId))
    .where(eq(operators.status, "ACTIVE"))
    .orderBy(desc(operators.createdAt));
  for (const { kind, subject, businessId, operatorId } of fresh) {
    const receivers = people.filter(({ id, permissions }) => (operatorId === undefined || id === operatorId) && permissions.includes(permissionFor[kind]));
    if (receivers.length === 0) continue;
    // Two workers may find the same thing at once: the second adds nothing, and so asks for no email.
    const added = await tx
      .insert(notifications)
      .values(receivers.map(({ id }) => ({ operatorId: id, kind, subject, businessId: businessId ?? null })))
      .onConflictDoNothing()
      .returning({ id: notifications.id, operatorId: notifications.operatorId });
    const preference = preferenceFor[kind];
    if (!preference) continue;
    for (const notice of added) {
      const { preferences } = people.find(({ id }) => id === notice.operatorId) ?? {};
      if ({ ...defaultPreferences, ...preferences }[preference]) await outbox.add(tx, { ...noticeEmailDue, payload: { noticeId: notice.id }, actorMembershipId: null });
    }
  }
}

/** The notice behind an email, as long as its operator may still get it and the kind is still switched on. */
export async function noticeFor(tx: Transaction, noticeId: string) {
  const [found] = await tx
    .select({ kind: notifications.kind, subject: notifications.subject, email: operators.email, status: operators.status, permissions: operatorRoles.permissions })
    .from(notifications)
    .innerJoin(operators, eq(operators.id, notifications.operatorId))
    .innerJoin(operatorRoles, eq(operatorRoles.id, operators.roleId))
    .where(eq(notifications.id, noticeId));
  if (found?.status !== "ACTIVE" || !found.permissions.includes(permissionFor[found.kind])) return undefined;
  const { values: switches } = await settingsIn(tx, "notifications");
  if (!switches[noticeSwitch[found.kind]]) return undefined;
  return { ...found, permissions: new Set(found.permissions as OperatorPermission[]) };
}
