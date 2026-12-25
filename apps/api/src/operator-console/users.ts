import { type OperatorPage, type OperatorUserFilter, type OperatorUserPage, operatorListLimit } from "@folio/contracts/operator-console";
import {
  operatorAuditLogs as logs, operatorBusinessMembers as members, operatorBusinesses as businesses, operatorUserSecurityEvents as events, operatorUserSessions as sessions, operatorUsers as users,
} from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, asc, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { disableAccount, enableAccount, endAccountSession, endAccountSessions, resendVerification, unlockAccount } from "../auth/public.js";
import { Database, OperatorDatabase, endOfDay, notFound, startOfDay, textMatch, toCsv, type Transaction } from "../platform/public.js";
import type { Source } from "./http.js";
import { countRows, entriesOf, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogActor, type LogEntry } from "./log.js";
import type { OperatorContext } from "./sign-in.js";
import type { OperatorUser } from "./users-types.js";

const RECENT_DAYS = 30;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = typeof users.$inferSelect;
const summary = ({ id, name, email, status, verified, businesses, sessions, createdAt, lastActiveAt }: Row) => ({
  id, name, email, status, verified, businesses, sessions, registeredAt: createdAt.toISOString(), lastActiveAt: lastActiveAt?.toISOString() ?? null,
});

const memberOf = { none: sql`${users.businesses} = 0`, one: sql`${users.businesses} = 1`, several: sql`${users.businesses} > 1` };
const matching = ({ search, status, verified, businesses, from, to }: OperatorUserFilter): SQL | undefined =>
  and(
    search ? (uuid.test(search) ? eq(users.id, search) : textMatch(search, [sql`${users.name}`, sql`${users.email}`]).contains) : undefined,
    status ? inArray(users.status, status) : undefined,
    verified ? inArray(users.verified, verified.map((value) => value === "yes")) : undefined,
    businesses ? or(...businesses.map((value) => memberOf[value])) : undefined,
    from ? gte(users.createdAt, startOfDay(from, "UTC")) : undefined,
    to ? lt(users.createdAt, endOfDay(to, "UTC")) : undefined,
  );
const orders = {
  name: sql`lower(${users.name})`,
  status: sql`${users.status}`,
  verified: sql`${users.verified}`,
  businesses: sql`${users.businesses}`,
  registered: sql`${users.createdAt}`,
  active: sql`${users.lastActiveAt}`,
};
function order(sort: OperatorUserFilter["sort"]): SQL[] {
  const by = orders[sort.replace("-", "") as keyof typeof orders];
  // Someone who was never active comes last, whichever way.
  return [sort.startsWith("-") ? sql`${by} desc nulls last` : sql`${by} asc nulls last`, sql`${users.id}`];
}

/** Everyone who can sign in to the CRM, and what an operator may do to their account (BR-OPS-017, BR-OPS-018). */
@Injectable()
export class Users {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(Database) private readonly database: Database,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  async list(filter: OperatorUserPage) {
    const { limit, offset } = pageOf(filter);
    return this.console.run(async (tx) => {
      const where = matching(filter);
      const counted = await countRows(tx, sql`${users}`, where);
      const rows = await tx.select().from(users).where(where).orderBy(...order(filter.sort)).limit(limit).offset(offset);
      return { data: rows.map(summary), ...counted };
    });
  }

  /** The same rows as CSV, and the record that they were taken out, in one transaction (BR-OPS-010). */
  async export(filter: OperatorUserFilter, actor: LogActor, source: Source) {
    return this.console.run(async (tx) => {
      const found = await tx.select().from(users).where(matching(filter)).orderBy(...order(filter.sort)).limit(operatorListLimit + 1);
      const rows = found.slice(0, operatorListLimit);
      const complete = rows.length === found.length;
      const { sort: _order, ...filters } = filter;
      await writeLog(tx, "SUCCESS", { actor, source, action: "user.export", details: { rows: rows.length, complete, filters } });
      const head = ["User", "User ID", "Email", "Status", "Email verified", "Businesses", "Registered (UTC)", "Last active (UTC)"];
      const body = rows.map(summary).map((row) => [row.name, row.id, row.email, row.status, row.verified ? "yes" : "no", String(row.businesses), row.registeredAt, row.lastActiveAt ?? ""]);
      return { csv: toCsv([head, ...body]), rows: rows.length, complete };
    });
  }

  async counts() {
    const of = (condition: SQL) => sql<number>`count(*) filter (where ${condition})::int`;
    const [found] = await this.console.run((tx) =>
      tx
        .select({
          all: sql<number>`count(*)::int`,
          activeRecently: of(sql`${users.lastActiveAt} > statement_timestamp() - make_interval(days => ${RECENT_DAYS})`),
          locked: of(sql`${users.status} = 'LOCKED'`),
          disabled: of(sql`${users.status} = 'DISABLED'`),
          unverified: of(sql`not ${users.verified}`),
        })
        .from(users),
    );
    if (!found) throw notFound();
    return { data: found };
  }

  get(id: string): Promise<{ data: OperatorUser }> {
    return this.console.run(async (tx) => {
      const row = await this.row(tx, id);
      const [found] = await tx.select({ memberships: sql<number>`count(*)::int` }).from(members).where(eq(members.userId, id));
      const { lockedAt, disabledAt, disabledReason } = row;
      return {
        data: {
          ...summary(row),
          memberships: found?.memberships ?? 0,
          lockedAt: lockedAt?.toISOString() ?? null,
          disabled: disabledAt && disabledReason ? { at: disabledAt.toISOString(), reason: disabledReason } : null,
        },
      };
    });
  }

  async memberships(id: string, query: OperatorPage) {
    const { limit, offset } = pageOf(query);
    return this.console.run(async (tx) => {
      await this.row(tx, id);
      const where = eq(members.userId, id);
      const counted = await countRows(tx, sql`${members}`, where);
      const rows = await tx
        .select({ id: members.id, business: { id: businesses.id, name: businesses.name, status: businesses.status }, role: members.role, status: members.status, joinedAt: members.joinedAt })
        .from(members)
        .innerJoin(businesses, eq(businesses.id, members.businessId))
        .where(where)
        .orderBy(asc(members.status), sql`lower(${businesses.name})`, asc(members.id))
        .limit(limit)
        .offset(offset);
      return { data: rows.map((row) => ({ ...row, joinedAt: row.joinedAt.toISOString() })), ...counted };
    });
  }

  async sessions(id: string, query: OperatorPage) {
    const { limit, offset } = pageOf(query);
    return this.console.run(async (tx) => {
      await this.row(tx, id);
      const where = eq(sessions.userId, id);
      const counted = await countRows(tx, sql`${sessions}`, where);
      const rows = await tx.select().from(sessions).where(where).orderBy(desc(sessions.lastSeenAt), asc(sessions.id)).limit(limit).offset(offset);
      return { data: rows.map(({ userId: _user, startedAt, lastSeenAt, ...row }) => ({ ...row, startedAt: startedAt.toISOString(), lastSeenAt: lastSeenAt.toISOString() })), ...counted };
    });
  }

  async securityEvents(id: string, query: OperatorPage) {
    const { limit, offset } = pageOf(query);
    return this.console.run(async (tx) => {
      await this.row(tx, id);
      const where = eq(events.userId, id);
      const counted = await countRows(tx, sql`${events}`, where);
      const rows = await tx.select().from(events).where(where).orderBy(sql`${events.occurredAt} desc nulls last`, sql`${events.id} desc nulls last`).limit(limit).offset(offset);
      return { data: rows.map(({ userId: _user, occurredAt, ...row }) => ({ ...row, occurredAt: occurredAt.toISOString() })), ...counted };
    });
  }

  async audit(id: string, query: OperatorPage) {
    return this.console.run(async (tx) => {
      await this.row(tx, id);
      return entriesOf(tx, and(eq(logs.resourceId, id), eq(logs.resourceType, "user")), query);
    });
  }

  async disable(id: string, reason: string, actor: OperatorContext, source: Source) {
    await this.change(id, { actor, source, action: "user.disable", reason }, async (tx) => ({ after: { status: "DISABLED" }, details: { sessionsEnded: await disableAccount(tx, id, reason) } }));
    return this.get(id);
  }

  async enable(id: string, reason: string, actor: OperatorContext, source: Source) {
    await this.change(id, { actor, source, action: "user.enable", reason }, async (tx) => {
      await enableAccount(tx, id);
      return { before: { status: "DISABLED" } };
    });
    return this.get(id);
  }

  async unlock(id: string, reason: string, actor: OperatorContext, source: Source) {
    await this.change(id, { actor, source, action: "user.unlock", reason }, async (tx) => {
      await unlockAccount(tx, id);
      return { before: { locked: true }, after: { locked: false } };
    });
    return this.get(id);
  }

  async endSessions(id: string, reason: string, actor: OperatorContext, source: Source) {
    await this.change(id, { actor, source, action: "user.end-sessions", reason }, async (tx) => {
      const sessionsEnded = await endAccountSessions(tx, id);
      return sessionsEnded ? { details: { sessionsEnded } } : null;
    });
    return this.get(id);
  }

  async endSession(id: string, sessionId: string, actor: OperatorContext, source: Source): Promise<void> {
    await this.change(id, { actor, source, action: "user.end-session" }, async (tx) => ((await endAccountSession(tx, id, sessionId)) ? { details: { sessionId } } : null));
  }

  async resendVerification(id: string, actor: OperatorContext, source: Source): Promise<void> {
    await this.change(id, { actor, source, action: "user.resend-verification" }, async (tx) => {
      await resendVerification(tx, id);
      return {};
    });
  }

  /** Identity makes the change; its log entry commits with it or not at all. `null` means that nothing changed. */
  private async change(id: string, facts: Pick<LogEntry, "actor" | "source" | "action" | "reason">, work: (tx: Transaction) => Promise<Pick<LogEntry, "before" | "after" | "details"> | null>) {
    const { name } = await this.console.run((tx) => this.row(tx, id));
    const entry: LogEntry = { ...facts, resource: { type: "user", id, label: name } };
    await this.log.attempt(entry, () =>
      this.database.run({}, async (tx) => {
        const done = await work(tx);
        if (done) await writeLog(tx, "SUCCESS", { ...entry, ...done });
      }),
    );
  }

  private async row(tx: Transaction, id: string): Promise<Row> {
    const [row] = await tx.select().from(users).where(eq(users.id, id));
    if (!row) throw notFound();
    return row;
  }
}
