import { Inject, Injectable } from "@nestjs/common";
import { authSessions as sessions, mfaChallenges as challenges, mfaRecoveryCodes as recoveryCodes, userMfa, users } from "@folio/database/schema/auth";
import { and, count, eq, gt, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { Database, type Transaction } from "../platform/public.js";
import { authError } from "./http.js";
import { requestRecoveryCodeUsedMail } from "./identity-mail.js";
import { MfaKeys } from "./mfa-keys.js";
import { challengeOpen, mfaState, newRecoveryCodes, recoveryCodeDigest, shownRecoveryCode, wrongCode } from "./mfa-rules.js";
import { recordEvent, type RequestSource } from "./security-events.js";
import { Sessions, databaseCall, denied, digest } from "./sessions.js";
import { base32, matchTotp, newTotpKey, totpUri } from "./totp.js";

const now = sql`clock_timestamp()`;
const conflict = (code: "MFA_ALREADY_ON" | "MFA_NOT_ON" | "MFA_NOT_STARTED", message: string) => authError(409, code, message);
const alreadyOn = () => conflict("MFA_ALREADY_ON", "Two-step sign-in is already on.");
const notOn = () => conflict("MFA_NOT_ON", "Two-step sign-in is off.");
const notCurrent = () => authError(403, "INVALID_CODE", "That code is not correct, or it was used already.");
const challengeOver = () => authError(401, "MFA_CHALLENGE_OVER", "This sign-in took too long or had too many wrong codes. Start again with your password.");

/** What proves the second step of a sign-in. */
export type MfaProof = { code: string } | { recoveryCode: string };
type MfaRow = typeof userMfa.$inferSelect;

/**
 * Two-step sign-in with an authenticator app. Every command first locks the account's row, as signing in, resetting a
 * password and an operator's changes do, so two requests with one code follow each other and only the first is accepted.
 * A signed-in command then checks that its session still stands: one that was ended a moment ago, perhaps because it was
 * stolen, must not put a code before the account.
 */
@Injectable()
export class Mfa {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(MfaKeys) private readonly keys: MfaKeys,
  ) {}

  async status(userId: string) {
    return databaseCall(async () => {
      const [row] = await this.database.db.select({ enabledAt: userMfa.enabledAt }).from(userMfa).where(eq(userMfa.userId, userId));
      if (mfaState(row) !== "ON") return { enabled: false, enabledAt: null, recoveryCodesLeft: 0 };
      const [unused] = await this.database.db.select({ left: count() }).from(recoveryCodes).where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)));
      return { enabled: true, enabledAt: row?.enabledAt?.toISOString() ?? null, recoveryCodesLeft: unused?.left ?? 0 };
    });
  }

  /** A new key, in place of one that no code has confirmed. Shown once. */
  async setup(userId: string, family: string) {
    return databaseCall(() =>
      this.database.run({}, async (tx) => {
        const account = await this.lock(tx, userId, family);
        if (mfaState(await this.stored(tx, userId)) === "ON") throw alreadyOn();
        const key = newTotpKey();
        try {
          const sealed = this.keys.seal(userId, key);
          await tx.insert(userMfa).values({ userId, ...sealed }).onConflictDoUpdate({ target: userMfa.userId, set: { ...sealed, updatedAt: now } });
          return { secret: base32(key), uri: totpUri(key, account.email, "Folio") };
        } finally {
          key.fill(0);
        }
      }),
    );
  }

  /** Turns it on with a first code. Answers the recovery codes, which nobody can read again. */
  async confirm(userId: string, family: string, code: string, source: RequestSource): Promise<string[]> {
    const made = await this.makeRecoveryCodes(userId);
    return databaseCall(() =>
      this.database.run({}, async (tx) => {
        await this.lock(tx, userId, family);
        const row = await this.stored(tx, userId);
        if (mfaState(row) === "ON") throw alreadyOn();
        if (!row) throw conflict("MFA_NOT_STARTED", "Start the set-up first.");
        const step = this.match(row, code);
        if (step === null) throw notCurrent();
        await tx.update(userMfa).set({ enabledAt: now, lastStep: step }).where(eq(userMfa.userId, userId));
        await this.replaceRecoveryCodes(tx, userId, made.digests);
        await recordEvent(tx, userId, "MFA_ENABLED", source);
        return made.shown;
      }),
    );
  }

  /** Turns it off with a current code. Every session but `family` ends. */
  async disable(userId: string, family: string, code: string, source: RequestSource): Promise<void> {
    await databaseCall(() =>
      this.database.run({}, async (tx) => {
        await this.proveCurrent(tx, userId, family, code);
        await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
        await tx.delete(challenges).where(eq(challenges.userId, userId));
        await tx.delete(userMfa).where(eq(userMfa.userId, userId));
        await this.endOthers(tx, userId, family);
        await recordEvent(tx, userId, "MFA_DISABLED", source);
      }),
    );
  }

  /** New recovery codes for a current code. The earlier ones stop working, and every session but `family` ends. */
  async renewRecoveryCodes(userId: string, family: string, code: string, source: RequestSource): Promise<string[]> {
    const made = await this.makeRecoveryCodes(userId);
    return databaseCall(() =>
      this.database.run({}, async (tx) => {
        await this.proveCurrent(tx, userId, family, code);
        await this.replaceRecoveryCodes(tx, userId, made.digests);
        await this.endOthers(tx, userId, family);
        await recordEvent(tx, userId, "MFA_CODES_REPLACED", source);
        return made.shown;
      }),
    );
  }

  /** Whose sign-in a challenge token belongs to; 401 when it is unknown or over. */
  async challenged(token: string): Promise<{ userId: string; email: string }> {
    const [found] = await databaseCall(() =>
      this.database.db
        .select({ userId: challenges.userId, email: users.normalizedEmail, expiresAt: challenges.expiresAt, attempts: challenges.attempts })
        .from(challenges)
        .innerJoin(users, eq(users.id, challenges.userId))
        .where(eq(challenges.tokenHash, digest(token))),
    );
    if (!found || !challengeOpen(found, new Date())) throw challengeOver();
    return { userId: found.userId, email: found.email };
  }

  /**
   * The second step: starts the session for a current code or an unused recovery code. A wrong one counts against the
   * challenge and, as a wrong password does, towards the lock of the account.
   */
  async verify(token: string, userId: string, proof: MfaProof, source: RequestSource) {
    // Slow on purpose, so before the transaction.
    const recovery = "recoveryCode" in proof ? await recoveryCodeDigest(userId, proof.recoveryCode) : undefined;
    const outcome = await databaseCall(() =>
      this.database.run({}, async (tx) => {
        const [account] = await tx
          .select({ id: users.id, email: users.normalizedEmail, name: users.name })
          .from(users)
          .where(and(eq(users.id, userId), isNotNull(users.verifiedAt), isNull(users.disabledAt), isNull(users.lockedAt)))
          .for("no key update");
        const match = and(eq(challenges.tokenHash, digest(token)), eq(challenges.userId, userId));
        const [challenge] = await tx.select().from(challenges).where(match);
        const row = await this.stored(tx, userId);
        if (!account || !challenge || !row || mfaState(row) !== "ON" || !challengeOpen(challenge, new Date())) return undefined;
        const accepted = recovery === undefined ? await this.spendCode(tx, row, (proof as { code: string }).code) : await this.spendRecoveryCode(tx, userId, recovery);
        if (!accepted) {
          const { attempts, left } = wrongCode(challenge.attempts);
          const locked = await this.sessions.countFailure(tx, userId, source);
          if (left === 0 || locked) await tx.delete(challenges).where(match);
          else await tx.update(challenges).set({ attempts }).where(match);
          return { left: locked ? 0 : left };
        }
        await tx.delete(challenges).where(match);
        if (recovery !== undefined) {
          await recordEvent(tx, userId, "MFA_RECOVERY_USED", source);
          await requestRecoveryCodeUsedMail(tx, userId);
        }
        return { session: await this.sessions.start(tx, account, "account", source) };
      }),
    );
    // A wrong code is committed before the refusal, which would otherwise undo the count.
    if (!outcome) throw challengeOver();
    if (outcome.session) return outcome.session;
    throw authError(401, "INVALID_CODE", outcome.left ? "That code is not correct." : "That code is not correct. Start again with your password.", {
      attemptsLeft: String(outcome.left),
    });
  }

  private async lock(tx: Transaction, userId: string, family: string) {
    const [account] = await tx.select({ email: users.normalizedEmail }).from(users).where(and(eq(users.id, userId), isNull(users.disabledAt))).for("no key update");
    if (!account) throw denied();
    const [open] = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), eq(sessions.familyId, family), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
      .limit(1);
    if (!open) throw denied();
    return account;
  }

  private async stored(tx: Transaction, userId: string): Promise<MfaRow | undefined> {
    const [row] = await tx.select().from(userMfa).where(eq(userMfa.userId, userId));
    return row;
  }

  private match(row: MfaRow, code: string): number | null {
    const key = this.keys.open(row);
    try {
      return matchTotp(key, code, row.lastStep);
    } finally {
      key.fill(0);
    }
  }

  /** Accepts a code and spends its time step. */
  private async spendCode(tx: Transaction, row: MfaRow, code: string): Promise<boolean> {
    const step = this.match(row, code);
    if (step === null) return false;
    await tx.update(userMfa).set({ lastStep: step }).where(eq(userMfa.userId, row.userId));
    return true;
  }

  private async spendRecoveryCode(tx: Transaction, userId: string, codeHash: string): Promise<boolean> {
    const used = await tx
      .update(recoveryCodes)
      .set({ usedAt: now })
      .where(and(eq(recoveryCodes.userId, userId), eq(recoveryCodes.codeHash, codeHash), isNull(recoveryCodes.usedAt)))
      .returning({ userId: recoveryCodes.userId });
    return used.length === 1;
  }

  private async proveCurrent(tx: Transaction, userId: string, family: string, code: string): Promise<void> {
    await this.lock(tx, userId, family);
    const row = await this.stored(tx, userId);
    if (!row || mfaState(row) !== "ON") throw notOn();
    if (!(await this.spendCode(tx, row, code))) throw notCurrent();
  }

  private async makeRecoveryCodes(userId: string) {
    const codes = newRecoveryCodes();
    const digests: string[] = [];
    // One after the other: ten slow hashes at once would take the memory and the threads of everybody's sign-in.
    for (const code of codes) digests.push(await recoveryCodeDigest(userId, code));
    return { shown: codes.map(shownRecoveryCode), digests };
  }

  private async replaceRecoveryCodes(tx: Transaction, userId: string, digests: string[]): Promise<void> {
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
    await tx.insert(recoveryCodes).values(digests.map((codeHash) => ({ userId, codeHash })));
  }

  private async endOthers(tx: Transaction, userId: string, family: string): Promise<void> {
    await tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.userId, userId), ne(sessions.familyId, family), isNull(sessions.revokedAt)));
  }
}
