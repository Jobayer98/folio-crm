import { Inject, Injectable } from "@nestjs/common";
import { readDemoVisitor } from "@folio/config/env";
import { users } from "@folio/database/schema/auth";
import { eq, inArray } from "drizzle-orm";
import { Database, type Transaction } from "../platform/public.js";
import { verifyPassword } from "./password.js";

export interface UserDescription {
  id: string;
  name: string;
  email: string;
}

/**
 * Identity's directory for Tenancy: `describeUsers` for member lists, `findUserByEmail` for invitations and `emailOf`
 * for delivery. Callers decide who may see an email.
 */
@Injectable()
export class IdentityDirectory {
  private readonly demoVisitor = readDemoVisitor(process.env);

  constructor(@Inject(Database) private readonly database: Database) {}

  /** Pass `tx` inside a unit of work, so it does not wait for a second connection. */
  async describeUsers(ids: readonly string[], tx?: Transaction): Promise<Map<string, UserDescription>> {
    if (ids.length === 0) return new Map();
    const read = (from: Transaction) =>
      from
        .select({ id: users.id, name: users.name, email: users.normalizedEmail })
        .from(users)
        .where(inArray(users.id, [...new Set(ids)]));
    const rows = await (tx ? read(tx) : this.database.run({}, read));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** The shared demo account (BR-IDN-012), read in the caller's unit of work; null when this server has none. */
  async demoVisitorId(tx: Transaction): Promise<string | null> {
    if (!this.demoVisitor) return null;
    const [row] = await tx.select({ id: users.id }).from(users).where(eq(users.normalizedEmail, this.demoVisitor));
    return row?.id ?? null;
  }

  /** An account's address, read in the caller's unit of work; null for an unknown ID. */
  async emailOf(tx: Transaction, id: string): Promise<string | null> {
    const [row] = await tx.select({ email: users.normalizedEmail }).from(users).where(eq(users.id, id));
    return row?.email ?? null;
  }

  /** The account registered with this normalized email, if any. Callers pass an already normalized address. */
  async findUserByEmail(normalizedEmail: string): Promise<string | undefined> {
    const [row] = await this.database.run({}, (tx) =>
      tx.select({ id: users.id }).from(users).where(eq(users.normalizedEmail, normalizedEmail)),
    );
    return row?.id;
  }

  /**
   * Re-authentication for a destructive command: true when the password matches the account. Reads the hash in a
   * short transaction of its own and hashes outside it, so no transaction waits on the slow hash.
   */
  async confirmPassword(userId: string, password: string): Promise<boolean> {
    const [row] = await this.database.run({}, (tx) =>
      tx.select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId)),
    );
    return row ? verifyPassword(row.hash, password) : false;
  }
}
