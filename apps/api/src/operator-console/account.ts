import { operatorSessions as sessions, operators } from "@folio/database/schema/operator-console";
import type { OperatorPreferences, OperatorProfile } from "@folio/contracts/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, gt, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { hashPassword, verifyPassword } from "../auth/public.js";
import { OperatorDatabase, apiError, notFound, type Transaction } from "../platform/public.js";
import type { Source } from "./http.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import { IDLE, type OperatorContext } from "./sign-in.js";

const now = sql`statement_timestamp()`;
const own = (operator: OperatorContext) => ({ type: "operator" as const, id: operator.id, label: operator.name });

/** What operators do with their own account. Email, role and status are not theirs to change (BR-OPS-011). */
@Injectable()
export class OperatorAccount {
  constructor(
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  /** Saves name and job title when nobody changed the account since `version` was read (BR-OPS-009). */
  update(operator: OperatorContext, { version, name, jobTitle }: OperatorProfile, source: Source): Promise<void> {
    const entry: LogEntry = { actor: operator, source, action: "operator.update", resource: own(operator) };
    return this.log.attempt(entry, () =>
      this.database.run(async (tx) => {
        const before = await this.lock(tx, operator.id);
        if (before.version !== version) throw apiError(409, "VERSION_CONFLICT", "Your account was changed meanwhile. Reload the page and try again.");
        if (before.name === name && before.jobTitle === jobTitle) return;
        await tx.update(operators).set({ name, jobTitle, version: version + 1 }).where(eq(operators.id, operator.id));
        await writeLog(tx, "SUCCESS", { ...entry, before: { name: before.name, jobTitle: before.jobTitle }, after: { name, jobTitle } });
      }),
    );
  }

  /** Replaces the password after checking the present one, and ends every other session. */
  changePassword(operator: OperatorContext, current: string, password: string, source: Source): Promise<void> {
    const entry: LogEntry = { actor: operator, source, action: "operator.change-password", resource: own(operator) };
    return this.log.attempt(entry, async () => {
      const [found] = await this.database.run((tx) => tx.select({ passwordHash: operators.passwordHash }).from(operators).where(eq(operators.id, operator.id)));
      const wrong = () => apiError(400, "INVALID_INPUT", "Check the details and try again.", { currentPassword: "That is not your current password." });
      if (!found?.passwordHash || !(await verifyPassword(found.passwordHash, current))) throw wrong();
      const passwordHash = await hashPassword(password);
      await this.database.run(async (tx) => {
        // Changed elsewhere while this one was being checked.
        if ((await this.lock(tx, operator.id)).passwordHash !== found.passwordHash) throw wrong();
        await tx.update(operators).set({ passwordHash, version: sql`${operators.version} + 1` }).where(eq(operators.id, operator.id));
        await tx
          .update(sessions)
          .set({ revokedAt: now })
          .where(and(eq(sessions.operatorId, operator.id), ne(sessions.id, operator.sessionId), isNull(sessions.revokedAt)));
        await writeLog(tx, "SUCCESS", { ...entry, after: { password: "changed" } });
      });
    });
  }

  async preferences(operator: OperatorContext, preferences: OperatorPreferences, source: Source): Promise<void> {
    await this.database.run(async (tx) => {
      await tx.update(operators).set({ preferences: { ...preferences } }).where(eq(operators.id, operator.id));
      await writeLog(tx, "SUCCESS", { actor: operator, source, action: "operator.set-preferences", resource: own(operator), before: { ...operator.preferences }, after: { ...preferences } });
    });
  }

  /** Sessions that still open the console, the most recently used first. */
  async sessions(operator: OperatorContext) {
    const rows = await this.database.run((tx) =>
      tx
        .select({ id: sessions.id, ip: sessions.ip, device: sessions.device, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt })
        .from(sessions)
        .where(and(eq(sessions.operatorId, operator.id), live))
        .orderBy(desc(sessions.lastSeenAt), desc(sessions.id)),
    );
    return {
      data: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString(), lastSeenAt: row.lastSeenAt.toISOString(), current: row.id === operator.sessionId })),
    };
  }

  /** Ends one of the operator's own sessions. One that is already over changes nothing; anyone else's does not exist. */
  async endSession(operator: OperatorContext, sessionId: string, source: Source): Promise<void> {
    await this.database.run(async (tx) => {
      const mine = and(eq(sessions.id, sessionId), eq(sessions.operatorId, operator.id));
      const [found] = await tx.select({ id: sessions.id }).from(sessions).where(mine);
      if (!found) throw notFound();
      const [ended] = await tx.update(sessions).set({ revokedAt: now }).where(and(mine, isNull(sessions.revokedAt))).returning({ id: sessions.id });
      if (ended) await writeLog(tx, "SUCCESS", { actor: operator, source, action: "session.revoke", resource: { type: "session", id: sessionId, label: operator.name } });
    });
  }

  private async lock(tx: Transaction, id: string) {
    const [row] = await tx.select().from(operators).where(eq(operators.id, id)).for("update");
    if (!row) throw notFound();
    return row;
  }
}

/** A confirmed session that is neither ended, too old nor idle. */
export const live = and(isNotNull(sessions.confirmedAt), isNull(sessions.revokedAt), gt(sessions.expiresAt, now), gt(sessions.lastSeenAt, sql`${now} - ${IDLE}::interval`));
