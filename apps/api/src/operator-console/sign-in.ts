import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { operatorRoles, operatorSessions as sessions, operatorTokens as tokens, operators } from "@folio/database/schema/operator-console";
import { defaultPreferences, type OperatorPermission, type OperatorPreferences } from "@folio/contracts/operator-console";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { hashPassword, verifyPassword } from "../auth/public.js";
import { OperatorDatabase, apiError, outbox, settingsIn, type Transaction } from "../platform/public.js";
import { AuthenticatorKeys } from "./authenticator-keys.js";
import { denied, signInAgain, type Source } from "./http.js";
import { UNKNOWN_ACCOUNT, writeLog, type LogActor } from "./log.js";
import { base32, matchTotp, newTotpKey, totpUri } from "./totp.js";

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const secret = () => randomBytes(32).toString("base64url");

/** `[OPEN]` starting values: the time for the code step, and what locks. How long a session lasts is a setting. */
const CODE_STEP = "10 minutes";
const CODE_TRIES = 3;
const LOCK_AFTER = 8;

const now = sql`statement_timestamp()`;
/** When a session ends because nobody used it. The time was fixed when it started; 30 minutes for one from before that. */
export const idleUntil = sql`${sessions.lastSeenAt} + make_interval(mins => coalesce(${sessions.idleMinutes}, 30))`;

/** The signed-in operator, read again for every request. */
export interface OperatorContext extends LogActor {
  id: string;
  role: string;
  email: string;
  jobTitle: string | null;
  sessionId: string;
  version: number;
  preferences: OperatorPreferences;
  permissions: ReadonlySet<OperatorPermission>;
}

export interface StartedSession {
  token: string;
  expiresAt: Date;
}
/** What the sign-in page shows next: the code of a known authenticator, or its set-up. */
export type NextStep = "code" | "enrol";

const account = {
  id: operators.id,
  email: operators.email,
  name: operators.name,
  jobTitle: operators.jobTitle,
  role: operatorRoles.name,
  status: operators.status,
  lockedAt: operators.lockedAt,
  passwordHash: operators.passwordHash,
  confirmedAt: operators.totpConfirmedAt,
};

/**
 * Operators' sign-in: the password, then a code from their authenticator (BR-OPS-002). Every change of an account and
 * its sessions first locks the operator's row, so two requests for one account follow each other.
 */
@Injectable()
export class SignIn {
  private dummyHash?: Promise<string>;

  constructor(
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
    @Inject(AuthenticatorKeys) private readonly keys: AuthenticatorKeys,
  ) {}

  /** The password step. Every refusal reads the same and takes as long as checking a password. */
  async login(email: string, password: string, source: Source): Promise<StartedSession & { step: NextStep }> {
    const [found] = await this.database.run((tx) => tx.select(account).from(operators).innerJoin(operatorRoles, eq(operatorRoles.id, operators.roleId)).where(eq(operators.email, email)));
    this.dummyHash ??= hashPassword(secret());
    const matches = await verifyPassword(found?.passwordHash ?? (await this.dummyHash), password);
    const started = await this.database.run(async (tx) => {
      const actor = found ?? UNKNOWN_ACCOUNT;
      const refuse = async (cause: string) => void (await writeLog(tx, "FAILURE", { actor, source, action: "session.start", details: { cause } }));
      if (!found) return refuse("unknown account");
      const [current] = await tx.select().from(operators).where(eq(operators.id, found.id)).for("update");
      if (current?.status !== "ACTIVE") return refuse("not active");
      if (current.lockedAt) return refuse("locked");
      if (!matches) {
        await refuse("wrong password");
        await this.countFailure(tx, found, source);
        return undefined;
      }
      // The password was replaced while this one was being checked.
      if (current.passwordHash !== found.passwordHash) return refuse("wrong password");
      return this.startCodeStep(tx, found.id, current.totpConfirmedAt !== null, source);
    });
    // Failures commit before the caller hears of them.
    if (!started) throw denied();
    return started;
  }

  /** A new key for an account that has no confirmed one. Shown once; it counts when a first code confirms it. */
  async enrol(token: string | undefined): Promise<{ secret: string; uri: string }> {
    return this.database.run(async (tx) => {
      const { operator } = await this.codeStep(tx, token);
      if (operator.totpConfirmedAt) throw apiError(409, "CODE_ALREADY_SET", "This account already has an authenticator.");
      const key = newTotpKey();
      try {
        const sealed = this.keys.seal(operator.id, key);
        await tx.update(operators).set({ ...sealed, totpLastStep: null }).where(eq(operators.id, operator.id));
        return { secret: base32(key), uri: totpUri(key, operator.email) };
      } finally {
        key.fill(0);
      }
    });
  }

  /**
   * The code step. The right code ends the half-open session and starts the real one with a new secret; the third
   * wrong one ends it, and the password is asked again.
   */
  async verify(token: string | undefined, code: string, source: Source): Promise<StartedSession> {
    const outcome = await this.database.run(async (tx) => {
      const { operator, session, actor } = await this.codeStep(tx, token);
      const key = this.keys.open(operator);
      if (!key) throw apiError(409, "CODE_NOT_SET", "Set up your authenticator first.");
      const step = matchTotp(key, code, operator.totpLastStep);
      key.fill(0);
      if (step === null) {
        const failures = session.codeFailures + 1;
        await writeLog(tx, "FAILURE", { actor, source, action: "session.start", details: { cause: "wrong code" } });
        const locked = await this.countFailure(tx, actor, source);
        const over = locked || failures >= CODE_TRIES;
        await tx.update(sessions).set({ codeFailures: failures, ...(over ? { revokedAt: now } : {}) }).where(eq(sessions.id, session.id));
        return { left: over ? 0 : CODE_TRIES - failures };
      }
      const enrolling = operator.totpConfirmedAt === null;
      await tx
        .update(operators)
        .set({ totpLastStep: step, failedCount: 0, lastSignInAt: now, ...(enrolling ? { totpConfirmedAt: now } : {}) })
        .where(eq(operators.id, operator.id));
      await tx.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, session.id));
      if (enrolling) await writeLog(tx, "SUCCESS", { actor, source, action: "operator.enrol", resource: resource(actor), after: { totp: "changed" } });
      const { values } = await settingsIn(tx, "security");
      const started = await this.start(tx, operator.id, `${values.adminSessionHours} hours`, source, values.adminIdleMinutes);
      await writeLog(tx, "SUCCESS", { actor, source, action: "session.start" });
      return started;
    });
    if ("left" in outcome) {
      throw apiError(401, "INVALID_CODE", outcome.left ? "That code is not correct." : "That code is not correct. Start again with your password.", { attemptsLeft: String(outcome.left) });
    }
    return outcome;
  }

  /**
   * The operator behind a confirmed session, with the status, role and permissions of this moment (BR-OPS-004). A
   * request that a page made by itself, with nobody at it, does not keep the session alive.
   */
  async current(token: string | undefined, { unattended = false } = {}): Promise<OperatorContext> {
    if (!token) throw signInAgain();
    const found = await this.database.run(async (tx) => {
      const [row] = await tx
        .select({
          ...account,
          sessionId: sessions.id,
          version: operators.version,
          preferences: operators.preferences,
          confirmed: sql<boolean>`${sessions.confirmedAt} is not null`,
          revoked: sql<boolean>`${sessions.revokedAt} is not null`,
          expired: sql<boolean>`${sessions.expiresAt} <= ${now} or ${idleUntil} <= ${now}`,
          stale: sql<boolean>`${sessions.lastSeenAt} <= ${now} - interval '1 minute'`,
          permissions: operatorRoles.permissions,
        })
        .from(sessions)
        .innerJoin(operators, eq(operators.id, sessions.operatorId))
        .innerJoin(operatorRoles, eq(operatorRoles.id, operators.roleId))
        .where(eq(sessions.tokenHash, digest(token)));
      // One write a minute is exact enough for an idle time of five minutes and more.
      if (row?.confirmed && !row.revoked && !row.expired && row.stale && !unattended) await tx.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.sessionId));
      return row;
    });
    if (!found || found.revoked || found.status !== "ACTIVE") throw signInAgain();
    if (found.expired) throw apiError(401, "SESSION_EXPIRED", "Your session has ended. Sign in again.");
    if (!found.confirmed) throw apiError(401, "CODE_REQUIRED", "Enter the code from your authenticator.");
    const { id, name, email, jobTitle, role, sessionId, version } = found;
    return { id, name, email, jobTitle, role, sessionId, version, preferences: { ...defaultPreferences, ...found.preferences }, permissions: new Set(found.permissions as OperatorPermission[]) };
  }

  /** Ends the session, confirmed or not. One that is already over changes nothing. */
  async logout(token: string | undefined, source: Source): Promise<void> {
    if (!token) return;
    await this.database.run(async (tx) => {
      const [ended] = await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.tokenHash, digest(token)), isNull(sessions.revokedAt)))
        .returning({ operatorId: sessions.operatorId, confirmedAt: sessions.confirmedAt });
      if (!ended?.confirmedAt) return;
      const [actor] = await tx.select(account).from(operators).innerJoin(operatorRoles, eq(operatorRoles.id, operators.roleId)).where(eq(operators.id, ended.operatorId));
      if (actor) await writeLog(tx, "SUCCESS", { actor, source, action: "session.end" });
    });
  }

  /** Asks for a reset link by email. The caller learns nothing about whether the account exists. */
  async forgot(email: string, source: Source): Promise<void> {
    await this.database.run(async (tx) => {
      const [found] = await tx.select(account).from(operators).innerJoin(operatorRoles, eq(operatorRoles.id, operators.roleId)).where(eq(operators.email, email));
      if (found?.status !== "ACTIVE") return;
      await outbox.add(tx, { type: "operator-console.password-reset-requested", version: 1, payload: { operatorId: found.id }, actorMembershipId: null });
      await writeLog(tx, "SUCCESS", { actor: found, source, action: "operator.request-reset", resource: resource(found) });
    });
  }

  /** Sets a new password with a link from an email. Ends every session; the code is still asked at the next sign-in. */
  async reset(token: string, password: string, source: Source): Promise<void> {
    const passwordHash = await hashPassword(password);
    await this.database.run(async (tx) => {
      const actor = await this.consume(tx, "RESET", token);
      await tx.update(operators).set({ passwordHash, version: sql`${operators.version} + 1` }).where(eq(operators.id, actor.id));
      await endSessions(tx, actor.id);
      await writeLog(tx, "SUCCESS", { actor, source, action: "operator.reset-password", resource: resource(actor), after: { password: "changed" } });
    });
  }

  /** Accepts an invitation with a first password, and goes straight on to setting up the authenticator. */
  async acceptInvitation(token: string, password: string, source: Source): Promise<StartedSession & { step: NextStep }> {
    const passwordHash = await hashPassword(password);
    return this.database.run(async (tx) => {
      const actor = await this.consume(tx, "INVITE", token);
      await tx.update(operators).set({ passwordHash, status: "ACTIVE", version: sql`${operators.version} + 1` }).where(eq(operators.id, actor.id));
      await writeLog(tx, "SUCCESS", { actor, source, action: "operator.accept-invitation", resource: resource(actor), before: { status: "INVITED" }, after: { status: "ACTIVE", password: "changed" } });
      return this.startCodeStep(tx, actor.id, false, source);
    });
  }

  /** Uses up a link and every other one of its kind. The same answer for unknown, used, replaced and expired ones. */
  private async consume(tx: Transaction, kind: "INVITE" | "RESET", token: string) {
    const invalid = () => apiError(400, "LINK_INVALID", "This link has expired or was already used.");
    const match = and(eq(tokens.tokenHash, digest(token)), eq(tokens.kind, kind), isNull(tokens.consumedAt), gt(tokens.expiresAt, now));
    const [link] = await tx.select({ operatorId: tokens.operatorId }).from(tokens).where(match);
    if (!link) throw invalid();
    const [operator] = await tx.select().from(operators).where(eq(operators.id, link.operatorId)).for("update");
    // Two requests with one link: the second waited for the lock and finds the link used.
    const [used] = await tx.update(tokens).set({ consumedAt: now }).where(match).returning({ id: tokens.id });
    if (!operator || !used || operator.status !== (kind === "INVITE" ? "INVITED" : "ACTIVE")) throw invalid();
    await endTokens(tx, operator.id, kind);
    return actorOf(tx, operator.id);
  }

  /** The half-open session of a request, with its operator locked. */
  private async codeStep(tx: Transaction, token: string | undefined) {
    if (!token) throw signInAgain();
    const open = and(eq(sessions.tokenHash, digest(token)), isNull(sessions.confirmedAt), isNull(sessions.revokedAt), gt(sessions.expiresAt, now));
    const [key] = await tx.select({ operatorId: sessions.operatorId }).from(sessions).where(open);
    if (!key) throw signInAgain();
    const [operator] = await tx.select().from(operators).where(eq(operators.id, key.operatorId)).for("update");
    const [session] = await tx.select().from(sessions).where(open);
    if (!session || operator?.status !== "ACTIVE" || operator.lockedAt) throw signInAgain();
    return { operator, session, actor: await actorOf(tx, operator.id) };
  }

  private async startCodeStep(tx: Transaction, operatorId: string, enrolled: boolean, source: Source) {
    return { ...(await this.start(tx, operatorId, CODE_STEP, source, null)), step: enrolled ? ("code" as const) : ("enrol" as const) };
  }

  /** `idleMinutes`: how long a confirmed session may rest; null for the code step, which is not confirmed. */
  private async start(tx: Transaction, operatorId: string, lifetime: string, source: Source, idleMinutes: number | null): Promise<StartedSession> {
    const token = secret();
    const [row] = await tx
      .insert(sessions)
      .values({ operatorId, tokenHash: digest(token), ip: source.ip, device: source.device, expiresAt: sql`${now} + ${lifetime}::interval`, ...(idleMinutes === null ? {} : { confirmedAt: now, idleMinutes }) })
      .returning({ expiresAt: sessions.expiresAt });
    if (!row) throw signInAgain();
    return { token, expiresAt: row.expiresAt };
  }

  /** Counts a wrong password or code; the last one allowed locks the account until another Super Admin unlocks it. */
  private async countFailure(tx: Transaction, actor: LogActor & { id: string }, source: Source): Promise<boolean> {
    const [row] = await tx
      .update(operators)
      .set({ failedCount: sql`${operators.failedCount} + 1`, lockedAt: sql`case when ${operators.failedCount} + 1 >= ${LOCK_AFTER} then ${now} end` })
      .where(eq(operators.id, actor.id))
      .returning({ lockedAt: operators.lockedAt });
    if (!row?.lockedAt) return false;
    await writeLog(tx, "SUCCESS", { actor, source, action: "operator.lock", resource: resource(actor), details: { failures: LOCK_AFTER } });
    return true;
  }
}

const resource = (actor: LogActor & { id: string }) => ({ type: "operator" as const, id: actor.id, label: actor.name });

async function actorOf(tx: Transaction, operatorId: string) {
  const [actor] = await tx
    .select({ id: operators.id, name: operators.name, role: operatorRoles.name })
    .from(operators)
    .innerJoin(operatorRoles, eq(operatorRoles.id, operators.roleId))
    .where(eq(operators.id, operatorId));
  if (!actor) throw signInAgain();
  return actor;
}

/** The columns of an account without an authenticator: the next sign-in sets one up. */
export const NO_AUTHENTICATOR = { totpConfirmedAt: null, totpLastStep: null, totpKeyVersion: null, totpWrappedKey: null, totpNonce: null, totpCiphertext: null };

/** Ends every session of an operator, a half-open one included. */
export const endSessions = (tx: Transaction, operatorId: string) =>
  tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.operatorId, operatorId), isNull(sessions.revokedAt)));

/** Ends an operator's unused links of one kind. */
export const endTokens = (tx: Transaction, operatorId: string, kind: "INVITE" | "RESET") =>
  tx.update(tokens).set({ consumedAt: now }).where(and(eq(tokens.operatorId, operatorId), eq(tokens.kind, kind), isNull(tokens.consumedAt)));

const LINK_LIFETIME = { INVITE: "72 hours", RESET: "30 minutes" } as const;

export function queueInvitation(tx: Transaction, operatorId: string) {
  return outbox.add(tx, { type: "operator-console.operator-invited", version: 1, payload: { operatorId }, actorMembershipId: null });
}

/** Makes a link's secret. Only its digest is stored, and it replaces the operator's earlier links of the same kind. */
export async function issueToken(tx: Transaction, operatorId: string, kind: "INVITE" | "RESET"): Promise<string> {
  await endTokens(tx, operatorId, kind);
  const token = secret();
  await tx.insert(tokens).values({ operatorId, kind, tokenHash: digest(token), expiresAt: sql`${now} + ${LINK_LIFETIME[kind]}::interval` });
  return token;
}
