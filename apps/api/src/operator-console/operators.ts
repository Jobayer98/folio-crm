import { readOperatorEmailDomains } from "@folio/config/env";
import { operatorRoles as roles, operatorSessions as sessions, operatorTokens as tokens, operators } from "@folio/database/schema/operator-console";
import {
  operatorListLimit, operatorPermissions, type OperatorInvite, type OperatorListFilter, type OperatorListPage, type OperatorRoleChange, type OperatorSessionsPage, type OperatorStateChange,
} from "@folio/contracts/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { OperatorDatabase, apiError, notFound, outbox, textMatch, toCsv, type Transaction } from "../platform/public.js";
import { live } from "./account.js";
import { administer, assertMayGive, assertMayWeaken, assertNotLastSuperAdmin, forbidden, lockOther, roleOf, type Administrator } from "./administration.js";
import type { Source } from "./http.js";
import { countRows, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import { NO_AUTHENTICATOR, endSessions, endTokens, type OperatorContext } from "./sign-in.js";
import { SUPER_ADMIN } from "./super-admin.js";

const now = sql`statement_timestamp()`;
const openSessions = sql<number>`(select count(*)::int from ${sessions} where ${sessions.operatorId} = ${operators.id} and ${live})`;
// Old sessions are removed after a while; the last sign-in stays.
const lastActive = sql<string | null>`greatest(${operators.lastSignInAt}, (select max(${sessions.lastSeenAt}) from ${sessions} where ${sessions.operatorId} = ${operators.id} and ${sessions.confirmedAt} is not null))`;
const columns = {
  id: operators.id,
  name: operators.name,
  email: operators.email,
  jobTitle: operators.jobTitle,
  roleId: operators.roleId,
  roleName: roles.name,
  permissions: roles.permissions,
  status: operators.status,
  locked: sql<boolean>`${operators.lockedAt} is not null`,
  codeSet: sql<boolean>`${operators.totpConfirmedAt} is not null`,
  sessions: openSessions,
  lastActiveAt: lastActive.mapWith(operators.lastSignInAt),
  createdAt: operators.createdAt,
  version: operators.version,
};
interface Row {
  id: string;
  name: string;
  email: string;
  jobTitle: string | null;
  roleId: string;
  roleName: string;
  permissions: string[];
  status: "INVITED" | "ACTIVE" | "SUSPENDED";
  locked: boolean;
  codeSet: boolean;
  sessions: number;
  lastActiveAt: Date | null;
  createdAt: Date;
  version: number;
}
const summary = ({ roleId, roleName, permissions: _held, lastActiveAt, createdAt, ...row }: Row) => ({
  ...row,
  role: { id: roleId, name: roleName },
  lastActiveAt: lastActiveAt?.toISOString() ?? null,
  createdAt: createdAt.toISOString(),
});

const matching = ({ search, roleId, status }: OperatorListFilter): SQL | undefined =>
  and(
    search ? textMatch(search, [sql`${operators.name}`, sql`${operators.email}`]).contains : undefined,
    roleId ? inArray(operators.roleId, roleId) : undefined,
    status ? inArray(operators.status, status) : undefined,
  );
const orders = { name: sql`lower(${operators.name})`, role: sql`lower(${roles.name})`, status: sql`${operators.status}`, active: lastActive };
function order(sort: OperatorListFilter["sort"]): SQL[] {
  const by = orders[sort.replace("-", "") as keyof typeof orders];
  // Someone who was never here comes after everyone who was, whichever way.
  return [sort.startsWith("-") ? sql`${by} desc nulls last` : sql`${by} asc nulls last`, sql`lower(${operators.name})`, sql`${operators.id}`];
}

/** The people who run the platform: who they are, and how they are invited, given roles, suspended and recovered (BR-OPS-011). */
@Injectable()
export class Operators {
  private readonly domains = readOperatorEmailDomains(process.env);

  constructor(
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  async list(filter: OperatorListPage) {
    const { limit, offset } = pageOf(filter);
    return this.database.run(async (tx) => {
      const where = matching(filter);
      const counted = await countRows(tx, operators, where);
      const rows: Row[] = await this.read(tx).where(where).orderBy(...order(filter.sort)).limit(limit).offset(offset);
      return { data: rows.map(summary), ...counted };
    });
  }

  /** The same people as CSV, and the record that they were taken out, in one transaction (BR-OPS-010). */
  async export(filter: OperatorListFilter, actor: OperatorContext, source: Source) {
    return this.database.run(async (tx) => {
      const found: Row[] = await this.read(tx).where(matching(filter)).orderBy(...order(filter.sort)).limit(operatorListLimit + 1);
      const rows = found.slice(0, operatorListLimit);
      const complete = rows.length === found.length;
      const { sort: _order, ...used } = filter;
      await writeLog(tx, "SUCCESS", { actor, source, action: "operator.export", details: { rows: rows.length, complete, filters: used } });
      const head = ["Name", "Email", "Job title", "Role", "Status", "Locked", "Sign-in code", "Open sessions", "Last active (UTC)", "Added (UTC)", "ID"];
      const body = rows.map((row) => [
        row.name, row.email, row.jobTitle ?? "", row.roleName, row.status, row.locked ? "yes" : "no", row.codeSet ? "on" : "off", String(row.sessions), row.lastActiveAt?.toISOString() ?? "", row.createdAt.toISOString(), row.id,
      ]);
      return { csv: toCsv([head, ...body]), rows: rows.length, complete };
    });
  }

  async counts() {
    const active = sql`${operators.status} = 'ACTIVE'`;
    const of = (condition: SQL) => sql<number>`count(*) filter (where ${condition})::int`;
    const [people] = await this.database.run((tx) =>
      tx
        .select({
          active: of(active),
          invited: of(sql`${operators.status} = 'INVITED'`),
          suspended: of(sql`${operators.status} = 'SUSPENDED'`),
          activeSuperAdmins: of(sql`${active} and ${roles.builtIn} and ${roles.name} = ${SUPER_ADMIN}`),
          activeWithoutCode: of(sql`${active} and ${operators.totpConfirmedAt} is null`),
          roles: sql<number>`(select count(*)::int from ${roles})`,
          sessions: sql<number>`(select count(*)::int from ${sessions} join ${operators} o on o.id = ${sessions.operatorId} where ${live} and o.status = 'ACTIVE')`,
        })
        .from(operators)
        .innerJoin(roles, eq(roles.id, operators.roleId)),
    );
    if (!people) throw notFound();
    return { data: people };
  }

  get(id: string) {
    return this.database.run((tx) => this.detail(tx, id));
  }

  /** Invites someone new. The worker makes the link and sends it (BR-OPS-011). */
  invite({ name, email, roleId }: OperatorInvite, actor: OperatorContext, source: Source) {
    const entry: LogEntry = { actor, source, action: "operator.invite" };
    return this.log.attempt(entry, () =>
      this.database.run(async (tx) => {
        const caller = await administer(tx, actor);
        this.assertDomain(email);
        const role = await this.giveable(tx, caller, roleId);
        const [taken] = await tx.select({ id: operators.id }).from(operators).where(eq(operators.email, email));
        if (taken) throw apiError(409, "EMAIL_IN_USE", "This person is already an administrator or invited.", { email: "This person is already an administrator or invited." });
        const [created] = await tx.insert(operators).values({ name, email, roleId }).returning({ id: operators.id });
        if (!created) throw notFound();
        await this.sendInvitation(tx, created.id);
        await writeLog(tx, "SUCCESS", { ...entry, resource: { type: "operator", id: created.id, label: name }, after: { role: role.name, status: "INVITED" } });
        return this.detail(tx, created.id);
      }),
    );
  }

  async resendInvitation(id: string, actor: OperatorContext, source: Source): Promise<void> {
    await this.change(id, undefined, { actor, source, action: "operator.resend-invitation" }, async (tx, target) => {
      if (target.status !== "INVITED") throw apiError(409, "INVITATION_NOT_PENDING", "There is no open invitation for this administrator.");
      // The old link ends now and not only once the worker has made the new one.
      await endTokens(tx, target.id, "INVITE");
      await this.sendInvitation(tx, target.id);
      return {};
    });
  }

  changeRole(id: string, { version, roleId, reason }: OperatorRoleChange, actor: OperatorContext, source: Source) {
    return this.change(id, version, { actor, source, action: "operator.change-role", reason }, async (tx, target, caller) => {
      assertMayWeaken(caller, target);
      if (target.roleId === roleId) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { roleId: "Choose a different role." });
      const role = await this.giveable(tx, caller, roleId);
      await assertNotLastSuperAdmin(tx, target);
      const before = await roleOf(tx, target.roleId);
      await this.save(tx, target.id, { roleId });
      return { before: { role: before?.name }, after: { role: role.name } };
    });
  }

  /** Closes the console to someone at once: sessions and links end with the change (BR-OPS-004). */
  suspend(id: string, { version, reason }: OperatorStateChange, actor: OperatorContext, source: Source) {
    return this.change(id, version, { actor, source, action: "operator.suspend", reason }, async (tx, target, caller) => {
      assertMayWeaken(caller, target);
      if (target.status === "SUSPENDED") throw wrongState("This administrator is suspended already.");
      await assertNotLastSuperAdmin(tx, target);
      await this.save(tx, target.id, { status: "SUSPENDED" });
      await endSessions(tx, target.id);
      await endTokens(tx, target.id, "INVITE");
      await endTokens(tx, target.id, "RESET");
      return { before: { status: target.status }, after: { status: "SUSPENDED" } };
    });
  }

  /** Someone who never accepted the invitation goes back to being invited, and needs a new link. */
  restore(id: string, { version, reason }: OperatorStateChange, actor: OperatorContext, source: Source) {
    return this.change(id, version, { actor, source, action: "operator.restore", reason }, async (tx, target) => {
      if (target.status !== "SUSPENDED") throw wrongState("This administrator is not suspended.");
      const status = target.passwordHash ? "ACTIVE" : "INVITED";
      await this.save(tx, target.id, { status });
      return { before: { status: target.status }, after: { status } };
    });
  }

  unlock(id: string, { version, reason }: OperatorStateChange, actor: OperatorContext, source: Source) {
    return this.change(id, version, { actor, source, action: "operator.unlock", reason }, async (tx, target, caller) => {
      if (!caller.superAdmin) throw forbidden("Only a Super Admin can unlock an administrator.");
      if (!target.lockedAt) throw wrongState("This administrator is not locked.");
      await this.save(tx, target.id, { lockedAt: null, failedCount: 0 });
      return { before: { locked: true }, after: { locked: false } };
    });
  }

  /** Removes the authenticator, for someone who lost it. Their password stays, and an email tells them (BR-OPS-011). */
  resetCode(id: string, { version, reason }: OperatorStateChange, actor: OperatorContext, source: Source) {
    return this.change(id, version, { actor, source, action: "operator.reset-code", reason }, async (tx, target, caller) => {
      assertMayWeaken(caller, target);
      if (!target.totpConfirmedAt) throw apiError(409, "CODE_NOT_SET", "This administrator has no authenticator to reset.");
      await this.save(tx, target.id, NO_AUTHENTICATOR);
      await endSessions(tx, target.id);
      await outbox.add(tx, { type: "operator-console.code-reset", version: 1, payload: { operatorId: target.id }, actorMembershipId: null });
      return { after: { totp: "changed" } };
    });
  }

  /** Every session that opens the console now. */
  async sessions({ search, operatorId, sort, ...page }: OperatorSessionsPage, actor: OperatorContext) {
    const { limit, offset } = pageOf(page);
    const where = and(
      live,
      eq(operators.status, "ACTIVE"),
      operatorId ? inArray(sessions.operatorId, operatorId) : undefined,
      search ? textMatch(search, [sql`${operators.name}`, sql`${operators.email}`]).contains : undefined,
    );
    return this.database.run(async (tx) => {
      const counted = await countRows(tx, sql`${sessions} join ${operators} on ${operators.id} = ${sessions.operatorId}`, where);
      const rows = await tx
        .select({
          id: sessions.id,
          operator: { id: operators.id, name: operators.name, email: operators.email, role: roles.name },
          ip: sessions.ip,
          device: sessions.device,
          createdAt: sessions.createdAt,
          lastSeenAt: sessions.lastSeenAt,
        })
        .from(sessions)
        .innerJoin(operators, eq(operators.id, sessions.operatorId))
        .innerJoin(roles, eq(roles.id, operators.roleId))
        .where(where)
        .orderBy(sort === "seen" ? asc(sessions.lastSeenAt) : sql`${sessions.lastSeenAt} desc`, asc(sessions.id))
        .limit(limit)
        .offset(offset);
      return {
        data: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString(), lastSeenAt: row.lastSeenAt.toISOString(), current: row.id === actor.sessionId })),
        ...counted,
      };
    });
  }

  /** Ends one session of anybody. One that is already over changes nothing. */
  async endSession(sessionId: string, actor: OperatorContext, source: Source): Promise<void> {
    await this.database.run(async (tx) => {
      await administer(tx, actor);
      const [found] = await tx.select({ name: operators.name }).from(sessions).innerJoin(operators, eq(operators.id, sessions.operatorId)).where(eq(sessions.id, sessionId));
      if (!found) throw notFound();
      const [ended] = await tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt))).returning({ operatorId: sessions.operatorId });
      if (ended) await writeLog(tx, "SUCCESS", { actor, source, action: "session.revoke", resource: { type: "session", id: sessionId, label: found.name }, details: { operatorId: ended.operatorId } });
    });
  }

  /** One change of somebody else's account, with its entry in the same transaction. */
  private change(
    id: string,
    version: number | undefined,
    entry: LogEntry,
    work: (tx: Transaction, target: typeof operators.$inferSelect, caller: Administrator) => Promise<Pick<LogEntry, "before" | "after">>,
  ) {
    const about: LogEntry = { ...entry, details: { operatorId: id } };
    return this.log.attempt(about, () =>
      this.database.run(async (tx) => {
        const caller = await administer(tx, entry.actor as OperatorContext);
        const target = await lockOther(tx, caller, id, version);
        const facts = await work(tx, target, caller);
        await writeLog(tx, "SUCCESS", { ...entry, ...facts, resource: { type: "operator", id, label: target.name } });
        return this.detail(tx, id);
      }),
    );
  }

  private save(tx: Transaction, id: string, values: Partial<typeof operators.$inferInsert>) {
    return tx.update(operators).set({ ...values, version: sql`${operators.version} + 1` }).where(eq(operators.id, id));
  }

  private sendInvitation(tx: Transaction, operatorId: string) {
    return outbox.add(tx, { type: "operator-console.operator-invited", version: 1, payload: { operatorId }, actorMembershipId: null });
  }

  /** A role that exists and that the caller may give (BR-OPS-012). */
  private async giveable(tx: Transaction, caller: Administrator, roleId: string) {
    const role = await roleOf(tx, roleId);
    if (!role) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { roleId: "This role no longer exists." });
    assertMayGive(caller, role.permissions);
    if (role.id === caller.superAdminRoleId && !caller.superAdmin) throw forbidden("Only a Super Admin can give the role Super Admin.");
    return role;
  }

  /** The whole domain must match: a subdomain is another domain. */
  private assertDomain(email: string): void {
    if (this.domains === null || this.domains.includes(email.slice(email.lastIndexOf("@") + 1))) return;
    const allowed = this.domains.map((domain) => `@${domain}`).join(", ");
    throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { email: allowed ? `Only ${allowed} addresses can be invited.` : "No email domain is allowed yet. It is set on the server." });
  }

  private read(tx: Transaction) {
    return tx.select(columns).from(operators).innerJoin(roles, eq(roles.id, operators.roleId)).$dynamic();
  }

  private async detail(tx: Transaction, id: string) {
    const [row]: Row[] = await this.read(tx).where(eq(operators.id, id));
    if (!row) throw notFound();
    const [link] =
      row.status === "INVITED"
        ? await tx.select({ expiresAt: tokens.expiresAt }).from(tokens).where(and(eq(tokens.operatorId, id), eq(tokens.kind, "INVITE"), isNull(tokens.consumedAt))).limit(1)
        : [];
    return { data: { ...summary(row), permissions: operatorPermissions.filter((permission) => row.permissions.includes(permission)), invitationExpiresAt: link?.expiresAt.toISOString() ?? null } };
  }
}

const wrongState = (message: string) => apiError(409, "INVALID_TRANSITION", message);
