import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { authSessions, emailVerificationTokens, mfaChallenges, passwordResetTokens } from "@folio/database/schema/auth";
import { inArray, lt, sql } from "drizzle-orm";
import { Database, Purges } from "../platform/public.js";

const limitDate = sql`now() - interval '30 days'`;

/** Removes sign-in sessions, unfinished sign-ins and emailed secrets 30 days after they stopped working. */
@Injectable()
export class IdentityPurge implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Purges) private readonly purges: Purges,
  ) {}

  onModuleInit() {
    this.purges.register({ name: "identity.sessions", purgeExpired: (limit) => this.sessions(limit) });
    this.purges.register({ name: "identity.password-reset-tokens", purgeExpired: (limit) => this.tokens(passwordResetTokens, limit) });
    this.purges.register({ name: "identity.mfa-challenges", purgeExpired: (limit) => this.challenges(limit) });
    this.purges.register({ name: "identity.verification-tokens", purgeExpired: (limit) => this.tokens(emailVerificationTokens, limit) });
  }

  /**
   * A session that another one was replaced by cannot go before it. Oldest first puts the replaced one ahead; a
   * session whose predecessor is not in this batch waits for the next run instead of failing it.
   */
  private async sessions(limit: number) {
    // LEAST ignores a missing revocation.
    const result = await this.database.db.execute(sql`
      with expired as materialized (
        select id from ${authSessions} where least(expires_at, revoked_at) < ${limitDate}
        order by least(expires_at, revoked_at), created_at limit ${limit}
      )
      delete from ${authSessions} using expired
      where ${authSessions.id} = expired.id and not exists (
        select 1 from ${authSessions} earlier
        where earlier.replaced_by = expired.id and earlier.id not in (select id from expired)
      )`);
    return result.rowCount ?? 0;
  }

  private async challenges(limit: number) {
    const { db } = this.database;
    const expired = db.select({ tokenHash: mfaChallenges.tokenHash }).from(mfaChallenges).where(lt(mfaChallenges.expiresAt, limitDate)).limit(limit);
    return (await db.delete(mfaChallenges).where(inArray(mfaChallenges.tokenHash, expired))).rowCount ?? 0;
  }

  private async tokens(table: typeof passwordResetTokens | typeof emailVerificationTokens, limit: number) {
    const { db } = this.database;
    const expired = db.select({ id: table.id }).from(table).where(lt(sql`least(${table.expiresAt}, ${table.consumedAt})`, limitDate)).limit(limit);
    return (await db.delete(table).where(inArray(table.id, expired))).rowCount ?? 0;
  }
}
