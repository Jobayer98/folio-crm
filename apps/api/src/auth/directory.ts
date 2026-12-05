import { Inject, Injectable } from "@nestjs/common";
import { users } from "@folio/database/schema/auth";
import { inArray } from "drizzle-orm";
import { Database } from "../platform/public.js";

export interface UserDescription {
  id: string;
  name: string;
  email: string;
}

/**
 * Identity's `describeUsers` (REQ-IDN-012, brought forward from M03-C04 for the member list). Returns name and email
 * for the given IDs only; callers decide who may see the email (Tenancy REQ-TEN-011).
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
}
