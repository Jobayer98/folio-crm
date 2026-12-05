import { Inject, Injectable } from "@nestjs/common";
import { users } from "@folio/database/schema/auth";
import { eq, inArray } from "drizzle-orm";
import { Database } from "../platform/public.js";

export interface UserDescription {
  id: string;
  name: string;
  email: string;
}

/**
 * Identity's directory for Tenancy (REQ-IDN-012): `describeUsers` for member lists and `findUserByEmail` for
 * invitations. Callers decide who may see an email (Tenancy REQ-TEN-011).
 */
@Injectable()
export class IdentityDirectory {
  constructor(@Inject(Database) private readonly database: Database) {}

  async describeUsers(ids: readonly string[]): Promise<Map<string, UserDescription>> {
    if (ids.length === 0) return new Map();
    const rows = await this.database.db
      .select({ id: users.id, name: users.name, email: users.normalizedEmail })
      .from(users)
      .where(inArray(users.id, [...new Set(ids)]));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** The account registered with this normalized email, if any. Callers pass an already normalized address. */
  async findUserByEmail(normalizedEmail: string): Promise<string | undefined> {
    const [row] = await this.database.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.normalizedEmail, normalizedEmail));
    return row?.id;
  }
}
