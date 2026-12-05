import { createHash, randomBytes } from "node:crypto";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import { authSessions, emailVerificationTokens as tokens, passwordResetTokens as resets, users } from "@folio/database/schema/auth";
import { and, eq, gt, isNull, isNotNull, sql } from "drizzle-orm";
import { Database } from "../platform/public.js";
import { hashPassword, verifyPassword } from "./password.js";
import { authError, unavailable } from "./http.js";
import { LocalMail } from "./local-mail.js";
import type { RegisterInput } from "./types.js";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const duplicate = () => authError(409, "REGISTRATION_CONFLICT", "Unable to register with these details.");
const invalidLink = () =>
  authError(400, "INVALID_VERIFICATION", "This verification link is invalid, expired, or already used.");
const invalidReset = () => authError(400, "INVALID_RESET", "This reset link is invalid, expired, or already used.");

@Injectable()
export class Registration implements OnApplicationShutdown {
  private readonly deliveries = new Set<Promise<void>>();
  constructor(
    @Inject(LocalMail) private readonly mail: LocalMail,
    @Inject(Database) private readonly database: Database,
  ) {}
  // Global Identity tables: plain statements use the shared pool; transactions use the unit of work (D22).
  private get db() {
    return this.database.db;
  }
  async onApplicationShutdown() {
    await Promise.all(this.deliveries);
  }

  async forgot(email: string) {
    if (process.env.NODE_ENV === "production") throw unavailable();
    const token = randomBytes(32).toString("base64url");
    try {
      const issued = await this.database.run({}, async (tx) => {
        const [account] = await tx.select({ id: users.id }).from(users)
          .where(and(eq(users.normalizedEmail, email), isNotNull(users.verifiedAt))).for("share");
        if (!account) return false;
        await tx.insert(resets).values({ userId: account.id, tokenHash: digest(token),
          expiresAt: sql`now() + interval '30 minutes'` });
        return true;
      });
      if (issued) {
        // Local delivery is post-commit. Its latency and outcome must not disclose account existence.
        const delivery = this.mail.sendReset(email, token)
          .catch(() => console.warn("Local password recovery email delivery failed."))
          .finally(() => this.deliveries.delete(delivery));
        this.deliveries.add(delivery);
      }
    } catch { throw unavailable(); }
  }

  async findReset(token: string) {
    try {
      const [challenge] = await this.db.select({ id: resets.id, userId: resets.userId })
        .from(resets).where(eq(resets.tokenHash, digest(token)));
      if (!challenge) throw invalidReset();
      return challenge;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable();
    }
  }

  async reset(challenge: { id: string; userId: string }, password: string) {
    try {
      const active = and(eq(resets.userId, challenge.userId), isNull(resets.consumedAt),
        gt(resets.expiresAt, sql`statement_timestamp()`));
      const target = and(eq(resets.id, challenge.id), active);
      const [valid] = await this.db.select({ id: resets.id }).from(resets).where(target);
      if (!valid) throw invalidReset();
      const passwordHash = await hashPassword(password);
      await this.database.run({}, async (tx) => {
        const [account] = await tx.select({ id: users.id }).from(users)
          .where(and(eq(users.id, challenge.userId), isNotNull(users.verifiedAt))).for("update");
        if (!account) throw invalidReset();
        const consume = { consumedAt: sql`statement_timestamp()` };
        const [used] = await tx.update(resets).set(consume).where(target).returning({ id: resets.id });
        if (!used) throw invalidReset();
        await tx.update(resets).set(consume).where(active);
        await tx.update(users).set({ passwordHash }).where(eq(users.id, account.id));
        await tx.update(authSessions).set({ revokedAt: sql`statement_timestamp()` })
          .where(and(eq(authSessions.userId, account.id), isNull(authSessions.revokedAt)));
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable();
    }
  }

  async register(input: RegisterInput) {
    if (process.env.NODE_ENV === "production") throw unavailable();
    const token = randomBytes(32).toString("base64url");
    try {
      // A pending account can request another delivery with its original credentials.
      const [existing] = await this.db.select().from(users).where(eq(users.normalizedEmail, input.email));
      if (existing && (existing.verifiedAt || !(await verifyPassword(existing.passwordHash, input.password))))
        throw duplicate();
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
        await tx
          .insert(tokens)
          .values({
            userId: account.id,
            tokenHash: digest(token),
            expiresAt: sql`now() + interval '24 hours'`,
          });
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable();
    }
    await this.mail.sendVerification(input.email, token);
    return { data: { status: "verification_required" as const } };
  }

  async verify(token: string) {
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
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable();
    }
    return { data: { status: "verified" as const } };
  }
}
