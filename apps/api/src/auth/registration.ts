import { createHash } from "node:crypto";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import { authSessions, emailVerificationTokens as tokens, mfaChallenges, passwordResetTokens as resets, users } from "@folio/database/schema/auth";
import { and, eq, gt, isNull, isNotNull, sql } from "drizzle-orm";
import { mailReady, readDemoVisitor } from "@folio/config/env";
import { isBlockedDomain } from "@folio/contracts/platform-settings";
import { Database, PlatformSettings } from "../platform/public.js";
import { checkNewPassword, hashPassword, verifyPassword } from "./password.js";
import { authError, unavailable } from "./http.js";
import { requestResetMail, requestVerificationMail } from "./identity-mail.js";
import { recordEvent, type RequestSource } from "./security-events.js";
import type { RegisterInput } from "./types.js";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const duplicate = () => authError(409, "REGISTRATION_CONFLICT", "Unable to register with these details.");
const invalidLink = () =>
  authError(400, "INVALID_VERIFICATION", "This verification link is invalid, expired, or already used.");
const invalidReset = () => authError(400, "INVALID_RESET", "This reset link is invalid, expired, or already used.");

@Injectable()
export class Registration {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(PlatformSettings) private readonly settings: PlatformSettings,
  ) {}
  // Global Identity tables: plain statements use the shared pool; transactions use the unit of work.
  private get db() {
    return this.database.db;
  }

  /** Answers the same whether or not the account exists; only a verified, open one gets an email, sent by the worker. */
  async forgot(email: string, source: RequestSource) {
    if (!mailReady(process.env)) throw unavailable();
    // The demo account has no reader: a visitor could only make the server send mail to nobody.
    if (email === readDemoVisitor(process.env)) return;
    try {
      await this.database.run({}, async (tx) => {
        const [account] = await tx.select({ id: users.id }).from(users)
          .where(and(eq(users.normalizedEmail, email), isNotNull(users.verifiedAt), isNull(users.disabledAt))).for("share");
        if (!account) return;
        await requestResetMail(tx, account.id);
        await recordEvent(tx, account.id, "PASSWORD_RESET_REQUESTED", source);
      });
    } catch (error) { throw unavailable(error); }
  }

  async findReset(token: string) {
    try {
      const [challenge] = await this.db.select({ id: resets.id, userId: resets.userId })
        .from(resets).where(eq(resets.tokenHash, digest(token)));
      if (!challenge) throw invalidReset();
      return challenge;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable(error);
    }
  }

  /** Also unlocks: whoever reads the mailbox is not the stranger who guessed (BR-OPS-017). A disabled account stays closed. */
  async reset(challenge: { id: string; userId: string }, password: string, source: RequestSource) {
    try {
      const active = and(eq(resets.userId, challenge.userId), isNull(resets.consumedAt),
        gt(resets.expiresAt, sql`statement_timestamp()`));
      const target = and(eq(resets.id, challenge.id), active);
      const [valid] = await this.db.select({ id: resets.id }).from(resets).where(target);
      if (!valid) throw invalidReset();
      await checkNewPassword(this.settings, password);
      const passwordHash = await hashPassword(password);
      await this.database.run({}, async (tx) => {
        const [account] = await tx.select({ id: users.id, lockedAt: users.lockedAt }).from(users)
          .where(and(eq(users.id, challenge.userId), isNotNull(users.verifiedAt), isNull(users.disabledAt))).for("update");
        if (!account) throw invalidReset();
        const consume = { consumedAt: sql`statement_timestamp()` };
        const [used] = await tx.update(resets).set(consume).where(target).returning({ id: resets.id });
        if (!used) throw invalidReset();
        await tx.update(resets).set(consume).where(active);
        await tx.update(users).set({ passwordHash, failedCount: 0, lockedAt: null }).where(eq(users.id, account.id));
        await tx.update(authSessions).set({ revokedAt: sql`statement_timestamp()` })
          .where(and(eq(authSessions.userId, account.id), isNull(authSessions.revokedAt)));
        // A sign-in that waits for its code was begun with the old password.
        await tx.delete(mfaChallenges).where(eq(mfaChallenges.userId, account.id));
        await recordEvent(tx, account.id, "PASSWORD_RESET", source);
        if (account.lockedAt) await recordEvent(tx, account.id, "UNLOCKED", source);
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable(error);
    }
  }

  /**
   * For people who come by themselves, as far as staff allow it. Somebody with an invitation takes another way
   * (`InvitedAccounts`), which stays open.
   */
  async register(input: RegisterInput) {
    if (!mailReady(process.env)) throw unavailable();
    const { mode, blockedDomains } = await this.settings.read("registration");
    if (mode !== "OPEN") throw authError(403, "REGISTRATION_CLOSED", "New accounts are by invitation only.");
    if (isBlockedDomain(input.email, blockedDomains)) {
      throw authError(400, "INVALID_INPUT", "Check the registration details.", { email: "You can't register with an address at this domain. Use another one." });
    }
    try {
      // A pending account can request another delivery with its original credentials.
      const [existing] = await this.db.select().from(users).where(eq(users.normalizedEmail, input.email));
      if (existing && (existing.verifiedAt || !(await verifyPassword(existing.passwordHash, input.password))))
        throw duplicate();
      if (!existing) await checkNewPassword(this.settings, input.password);
      const passwordHash = existing?.passwordHash ?? (await hashPassword(input.password));
      await this.database.run({}, async (tx) => {
        const [account] = existing
          ? await tx
              .select({ id: users.id })
              .from(users)
              .where(
                and(
                  eq(users.id, existing.id),
                  isNull(users.verifiedAt),
                  eq(users.passwordHash, existing.passwordHash),
                ),
              )
              .for("update")
          : await tx
              .insert(users)
              .values({ normalizedEmail: input.email, name: input.name, passwordHash })
              .onConflictDoNothing({ target: users.normalizedEmail })
              .returning({ id: users.id });
        if (!account) throw duplicate();
        await requestVerificationMail(tx, account.id);
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable(error);
    }
    return { data: { status: "verification_required" as const } };
  }

  async verify(token: string, source: RequestSource) {
    try {
      await this.database.run({}, async (tx) => {
        const [used] = await tx
          .update(tokens)
          .set({ consumedAt: sql`statement_timestamp()` })
          .where(
            and(
              eq(tokens.tokenHash, digest(token)),
              isNull(tokens.consumedAt),
              gt(tokens.expiresAt, sql`statement_timestamp()`),
            ),
          )
          .returning({ userId: tokens.userId });
        if (!used) throw invalidLink();
        const verified = await tx
          .update(users)
          .set({ verifiedAt: sql`statement_timestamp()` })
          .where(and(eq(users.id, used.userId), isNull(users.verifiedAt)))
          .returning({ id: users.id });
        if (!verified.length) throw invalidLink();
        await recordEvent(tx, used.userId, "EMAIL_VERIFIED", source);
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable(error);
    }
    return { data: { status: "verified" as const } };
  }
}
