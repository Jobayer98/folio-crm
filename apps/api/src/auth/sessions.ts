import { createHash, randomBytes, randomUUID } from "node:crypto";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import { readDemoVisitor } from "@folio/config/env";
import { authSessions as sessions, mfaChallenges, userMfa, users } from "@folio/database/schema/auth";
import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { Database, PlatformSettings, notFound, type Transaction } from "../platform/public.js";
import { authError, unavailable } from "./http.js";
import { CHALLENGE_LASTS_MS, mfaState } from "./mfa-rules.js";
import { hashPassword, verifyPassword } from "./password.js";
import { recordEvent, type RequestSource } from "./security-events.js";

/** How long a sign-in to the demo lasts (BR-IDN-012). That of an account is a platform setting (BR-IDN-005). */
const DEMO_DAYS = 1;

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
export const denied = () => authError(401, "UNAUTHORIZED", "Unable to authenticate with these credentials.");
const identity = {
  id: users.id,
  email: users.normalizedEmail,
  name: users.name,
};

/** Answers 503 for a failure that is not an answer of its own. */
export async function databaseCall<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof HttpException) throw error;
    throw unavailable(error);
  }
}

export interface SignedIn {
  id: string;
  email: string;
  name: string;
  /** Present for the shared demo account only, which may read and change nothing (BR-IDN-012). */
  demo?: true;
}

/** The password was right; the session starts once the token comes back with a code (BR-IDN-008). */
export interface CodeRequired {
  challengeToken: string;
  challengeExpiresAt: Date;
}

@Injectable()
export class Sessions {
  private readonly demoVisitor = readDemoVisitor(process.env);
  private dummyHash?: Promise<string>;
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(PlatformSettings) private readonly settings: PlatformSettings,
  ) {}
  // Identity's tables are global (no tenant context), so plain statements use the shared pool directly.
  private get db() {
    return this.database.db;
  }

  /**
   * Wrong password, unknown address, unverified, locked and disabled all get the same refusal. The account's security
   * events tell them apart. An account with two-step sign-in gets a challenge in place of a session.
   */
  async login(email: string, password: string, source: RequestSource) {
    return databaseCall(async () => {
      // Nobody signs in to the demo account by password: wrong ones would lock it for every visitor.
      const [account] = email === this.demoVisitor ? [] : await this.db.select().from(users).where(eq(users.normalizedEmail, email));
      this.dummyHash ??= hashPassword(secret());
      const matches = await verifyPassword(account?.passwordHash ?? (await this.dummyHash), password);
      if (!account) throw denied();
      if (!matches) {
        // Committed before the refusal, which would otherwise undo it.
        await this.database.run({}, (tx) => this.countFailure(tx, account.id, source));
        throw denied();
      }
      const result = await this.database.run({}, async (tx) => {
        const [data] = await tx
          .select(identity)
          .from(users)
          .where(
            and(
              eq(users.id, account.id),
              eq(users.passwordHash, account.passwordHash),
              isNotNull(users.verifiedAt),
              isNull(users.disabledAt),
              isNull(users.lockedAt),
            ),
          )
          .for("no key update");
        if (!data) return recordEvent(tx, account.id, "SIGN_IN_REFUSED", source);
        return (await this.challenge(tx, data.id)) ?? this.start(tx, data, "account", source);
      });
      if (!result) throw denied();
      return result;
    });
  }

  /**
   * Signs a visitor in to the shared demo account, without a password (BR-IDN-012). 404 when this server has none, or
   * when it was disabled.
   */
  async demo(source: RequestSource) {
    const { demoVisitor } = this;
    if (!demoVisitor) throw notFound();
    return databaseCall(() =>
      this.database.run({}, async (tx) => {
        const [data] = await tx
          .select(identity)
          .from(users)
          .where(and(eq(users.normalizedEmail, demoVisitor), isNotNull(users.verifiedAt), isNull(users.disabledAt)))
          .for("no key update");
        if (!data) throw notFound();
        return this.start(tx, data, "demo", source);
      }),
    );
  }

  /** Undefined without two-step sign-in. The count of failures stays: a right password alone is no sign-in. */
  private async challenge(tx: Transaction, userId: string): Promise<CodeRequired | undefined> {
    const [mfa] = await tx.select({ enabledAt: userMfa.enabledAt }).from(userMfa).where(eq(userMfa.userId, userId));
    if (mfaState(mfa) !== "ON") return undefined;
    const challengeToken = secret();
    const challengeExpiresAt = new Date(Date.now() + CHALLENGE_LASTS_MS);
    await tx.insert(mfaChallenges).values({ tokenHash: digest(challengeToken), userId, expiresAt: challengeExpiresAt });
    return { challengeToken, challengeExpiresAt };
  }

  /** A new session family for an account whose every proof the caller has checked, and whose row it has locked. */
  async start(tx: Transaction, account: SignedIn, kind: "account" | "demo", source: RequestSource) {
    const days = kind === "demo" ? DEMO_DAYS : (await this.settings.read("security", tx)).userSessionDays;
    const access = secret();
    const refresh = secret();
    const [row] = await tx
      .insert(sessions)
      .values({
        userId: account.id,
        familyId: randomUUID(),
        accessHash: digest(access),
        refreshHash: digest(refresh),
        expiresAt: sql`now() + make_interval(days => ${days})`,
        ip: source.ip,
        userAgent: source.device,
      })
      .returning({ expiresAt: sessions.expiresAt });
    if (!row) throw unavailable();
    await tx.update(users).set({ failedCount: 0, lastActiveAt: sql`now()` }).where(eq(users.id, account.id));
    await recordEvent(tx, account.id, "SIGNED_IN", source);
    return { access, refresh, data: this.described(account), expiresAt: row.expiresAt };
  }

  private described(account: SignedIn): SignedIn {
    return account.email === this.demoVisitor ? { ...account, demo: true } : account;
  }

  /**
   * Counts a wrong password or code, and answers whether it locked the account. Only an account that could sign in is
   * counted: nobody gains by guessing at the others. A lower limit than before locks nobody by itself, only with their
   * next wrong attempt (BR-OPS-017).
   */
  async countFailure(tx: Transaction, userId: string, source: RequestSource): Promise<boolean> {
    const { userLockAfter } = await this.settings.read("security", tx);
    const [counted] = await tx
      .update(users)
      .set({ failedCount: sql`${users.failedCount} + 1`, lockedAt: sql`case when ${users.failedCount} + 1 >= ${userLockAfter} then clock_timestamp() end` })
      .where(and(eq(users.id, userId), isNotNull(users.verifiedAt), isNull(users.disabledAt), isNull(users.lockedAt)))
      .returning({ lockedAt: users.lockedAt });
    await recordEvent(tx, userId, "SIGN_IN_FAILED", source);
    if (!counted?.lockedAt) return false;
    await recordEvent(tx, userId, "LOCKED", source);
    return true;
  }

  async current(access?: string) {
    if (!access) throw denied();
    const [data] = await databaseCall(() =>
      this.db
        .select(identity)
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(
          and(
            eq(sessions.accessHash, digest(access)),
            isNull(sessions.revokedAt),
            gt(sessions.createdAt, sql`now() - interval '15 minutes'`),
            gt(sessions.expiresAt, sql`now()`),
            isNotNull(users.verifiedAt),
            isNull(users.disabledAt),
          ),
        ),
    );
    if (!data) throw denied();
    return { data: this.described(data) };
  }

  /**
   * The session family behind a valid access cookie. Refreshing replaces the access cookie but keeps the family, so a
   * flow bound to it survives a refresh and ends with a sign-out.
   */
  async familyOf(access?: string): Promise<string> {
    if (!access) throw denied();
    const [row] = await databaseCall(() =>
      this.db
        .select({ family: sessions.familyId })
        .from(sessions)
        .where(
          and(
            eq(sessions.accessHash, digest(access)),
            isNull(sessions.revokedAt),
            gt(sessions.createdAt, sql`now() - interval '15 minutes'`),
            gt(sessions.expiresAt, sql`now()`),
          ),
        ),
    );
    if (!row) throw denied();
    return row.family;
  }

  async change(refresh: string | undefined, action: "refresh" | "logout", source: RequestSource) {
    if (!refresh) throw denied();
    const result = await databaseCall(() =>
      this.database.run({}, async (tx) => {
        const match = eq(sessions.refreshHash, digest(refresh));
        const [key] = await tx.select({ family: sessions.familyId, userId: sessions.userId }).from(sessions).where(match);
        if (!key) return;
        // A password reset and an operator's change lock the account before revoking its families.
        await tx.select({ id: users.id }).from(users).where(eq(users.id, key.userId)).for("no key update");
        // All rotations and revocations in this family take the same transaction lock.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key.family}, 0))`);
        const [row] = await tx
          .select()
          .from(sessions)
          .where(and(match, gt(sessions.expiresAt, sql`clock_timestamp()`)));
        if (!row) return;
        if (row.revokedAt || action === "logout") {
          const ended = await tx
            .update(sessions)
            .set({ revokedAt: sql`clock_timestamp()` })
            .where(
              and(
                eq(sessions.userId, row.userId),
                eq(sessions.familyId, key.family),
                isNull(sessions.revokedAt),
              ),
            );
          if (ended.rowCount) await recordEvent(tx, row.userId, action === "logout" ? "SIGNED_OUT" : "SESSION_REPLAYED", source);
          return action === "logout" ? { loggedOut: true as const } : undefined;
        }
        const [data] = await tx
          .select(identity)
          .from(users)
          .where(and(eq(users.id, row.userId), isNotNull(users.verifiedAt), isNull(users.disabledAt)));
        if (!data) return;
        const access = secret();
        const nextRefresh = secret();
        const id = randomUUID();
        await tx.insert(sessions).values({
          id,
          familyId: key.family,
          userId: row.userId,
          expiresAt: sql`(select ${sessions.expiresAt} from ${sessions} where ${sessions.id} = ${row.id})`,
          accessHash: digest(access),
          refreshHash: digest(nextRefresh),
          ip: source.ip,
          userAgent: source.device,
        });
        await tx
          .update(sessions)
          .set({ revokedAt: sql`clock_timestamp()`, replacedBy: id })
          .where(eq(sessions.id, row.id));
        await tx.update(users).set({ lastActiveAt: sql`now()` }).where(eq(users.id, row.userId));
        return { access, refresh: nextRefresh, expiresAt: row.expiresAt, data: this.described(data) };
      }),
    );
    // Replay revocation must commit before returning the authentication failure.
    if (!result) throw denied();
    return result;
  }
}
