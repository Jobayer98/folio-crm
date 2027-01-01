import { Inject, Injectable } from "@nestjs/common";
import { emailVerificationTokens as tokens, users } from "@folio/database/schema/auth";
import { and, eq, isNull, sql } from "drizzle-orm";
import { Database, PlatformSettings, apiError, type Transaction } from "../platform/public.js";
import { checkNewPassword, hashPassword } from "./password.js";

/**
 * Identity's account creation for an invitee. The caller has proof that the person reads the address (the secret sent
 * to it), so the account is verified at once.
 */
@Injectable()
export class InvitedAccounts {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(PlatformSettings) private readonly settings: PlatformSettings,
  ) {}

  async isVerified(userId: string): Promise<boolean> {
    const [row] = await this.database.run({}, (tx) =>
      tx.select({ verifiedAt: users.verifiedAt }).from(users).where(eq(users.id, userId)),
    );
    return Boolean(row?.verifiedAt);
  }

  /** Hashing is slow on purpose: call it before opening the transaction. 400 for a password that is too short here. */
  async hash(password: string) {
    await checkNewPassword(this.settings, password);
    return hashPassword(password);
  }

  /**
   * Creates the verified account in the caller's transaction and returns its ID. A registration nobody verified is
   * replaced, name and password too: whoever made it never proved they own the address. A verified or disabled account
   * is left alone and answers 409 ACCOUNT_EXISTS.
   */
  async claim(tx: Transaction, email: string, name: string, passwordHash: string): Promise<string> {
    const verifiedAt = sql`statement_timestamp()`;
    const [created] = await tx
      .insert(users)
      .values({ normalizedEmail: email, name, passwordHash, verifiedAt })
      .onConflictDoNothing({ target: users.normalizedEmail })
      .returning({ id: users.id });
    if (created) return created.id;
    const [pending] = await tx
      .update(users)
      .set({ name, passwordHash, verifiedAt })
      .where(and(eq(users.normalizedEmail, email), isNull(users.verifiedAt), isNull(users.disabledAt)))
      .returning({ id: users.id });
    if (!pending) throw apiError(409, "ACCOUNT_EXISTS", "You already have an account. Sign in to accept.");
    await tx.update(tokens).set({ consumedAt: verifiedAt }).where(and(eq(tokens.userId, pending.id), isNull(tokens.consumedAt)));
    return pending.id;
  }
}
