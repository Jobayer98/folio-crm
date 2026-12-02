import { createHash, randomBytes } from "node:crypto";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import { createDatabase } from "@folio/database";
import { emailVerificationTokens as tokens, users } from "@folio/database/schema/auth";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { hashPassword, verifyPassword } from "./password.js";
import { authError, unavailable } from "./http.js";
import { LocalMail } from "./local-mail.js";
import type { RegisterInput } from "./types.js";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const duplicate = () => authError(409, "REGISTRATION_CONFLICT", "Unable to register with these details.");
const invalidLink = () =>
  authError(400, "INVALID_VERIFICATION", "This verification link is invalid, expired, or already used.");

@Injectable()
export class Registration implements OnApplicationShutdown {
  private connection?: ReturnType<typeof createDatabase>;
  constructor(@Inject(LocalMail) private readonly mail: LocalMail) {}
  private get db() {
    this.connection ??= createDatabase(process.env);
    return this.connection.db;
  }
  async onApplicationShutdown() {
    await this.connection?.close();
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
      await this.db.transaction(async (tx) => {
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
      await this.db.transaction(async (tx) => {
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
