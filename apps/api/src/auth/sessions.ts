import { createHash, randomBytes, randomUUID } from "node:crypto";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import { authSessions as sessions, users } from "@folio/database/schema/auth";
import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { Database } from "../platform/public.js";
import { authError, unavailable } from "./http.js";
import { hashPassword, verifyPassword } from "./password.js";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
const denied = () => authError(401, "UNAUTHORIZED", "Unable to authenticate with these credentials.");
const identity = {
  id: users.id,
  email: users.normalizedEmail,
  name: users.name,
};

async function databaseCall<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof HttpException) throw error;
    throw unavailable(error);
  }
}

@Injectable()
export class Sessions {
  private dummyHash?: Promise<string>;
  constructor(@Inject(Database) private readonly database: Database) {}
  // Identity's tables are global (no tenant context), so plain statements use the shared pool directly.
  private get db() {
    return this.database.db;
  }

  async login(email: string, password: string) {
    return databaseCall(async () => {
      const [account] = await this.db.select().from(users).where(eq(users.normalizedEmail, email));
      this.dummyHash ??= hashPassword(secret());
      const matches = await verifyPassword(account?.passwordHash ?? (await this.dummyHash), password);
      if (!matches || !account?.verifiedAt) throw denied();
      const access = secret();
      const refresh = secret();
      return this.database.run({}, async (tx) => {
        const [data] = await tx
          .select(identity)
          .from(users)
          .where(
            and(
              eq(users.id, account.id),
              eq(users.passwordHash, account.passwordHash),
              isNotNull(users.verifiedAt),
            ),
          )
          .for("share");
        if (!data) throw denied();
        const [row] = await tx
          .insert(sessions)
          .values({
            userId: data.id,
            familyId: randomUUID(),
            accessHash: digest(access),
            refreshHash: digest(refresh),
            expiresAt: sql`now() + interval '30 days'`,
          })
          .returning({ expiresAt: sessions.expiresAt });
        if (!row) throw unavailable();
        return { access, refresh, data, expiresAt: row.expiresAt };
      });
    });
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
          ),
        ),
    );
    if (!data) throw denied();
    return { data };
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

  async change(refresh: string | undefined, action: "refresh" | "logout") {
    if (!refresh) throw denied();
    const result = await databaseCall(() =>
      this.database.run({}, async (tx) => {
        const match = eq(sessions.refreshHash, digest(refresh));
        const [key] = await tx.select({ family: sessions.familyId, userId: sessions.userId }).from(sessions).where(match);
        if (!key) return;
        // Password reset locks this account exclusively before revoking its families.
        await tx.select({ id: users.id }).from(users).where(eq(users.id, key.userId)).for("share");
        // All rotations and revocations in this family take the same transaction lock.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key.family}, 0))`);
        const [row] = await tx
          .select()
          .from(sessions)
          .where(and(match, gt(sessions.expiresAt, sql`clock_timestamp()`)));
        if (!row) return;
        if (row.revokedAt || action === "logout") {
          await tx
            .update(sessions)
            .set({ revokedAt: sql`clock_timestamp()` })
            .where(
              and(
                eq(sessions.userId, row.userId),
                eq(sessions.familyId, key.family),
                isNull(sessions.revokedAt),
              ),
            );
          return action === "logout" ? { loggedOut: true as const } : undefined;
        }
        const [data] = await tx
          .select(identity)
          .from(users)
          .where(and(eq(users.id, row.userId), isNotNull(users.verifiedAt)));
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
        });
        await tx
          .update(sessions)
          .set({ revokedAt: sql`clock_timestamp()`, replacedBy: id })
          .where(eq(sessions.id, row.id));
        return { access, refresh: nextRefresh, expiresAt: row.expiresAt, data };
      }),
    );
    // Replay revocation must commit before returning the authentication failure.
    if (!result) throw denied();
    return result;
  }
}
