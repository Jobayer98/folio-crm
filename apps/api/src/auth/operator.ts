import { registration } from "@folio/contracts/auth";
import { users } from "@folio/database/schema/auth";
import { sql } from "drizzle-orm";
import type { Database } from "../platform/public.js";
import { hashPassword } from "./password.js";

export type OperatorAccountResult = { status: "created"; userId: string } | { status: "exists" };

/** Thrown for operator input that fails the registration rules; the message names the field, never the value. */
export class OperatorInputError extends Error {}

/**
 * Operator-only account creation (D48): makes one verified account for environments where sign-up email is not
 * available yet (staging before D11/M07). Same validation and Argon2id hashing as registration (REQ-IDN-001). Never
 * changes an existing account: an address already registered returns `exists` and nothing is written. Reachable only
 * from the operator command run on the server, never from HTTP.
 */
export async function createVerifiedAccount(
  database: Database,
  input: { name: string; email: string; password: string },
): Promise<OperatorAccountResult> {
  const parsed = registration.safeParse(input);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? "input")))];
    throw new OperatorInputError(`Invalid ${fields.join(", ")}.`);
  }
  const passwordHash = await hashPassword(parsed.data.password);
  const [row] = await database.run({}, (tx) =>
    tx
      .insert(users)
      .values({
        normalizedEmail: parsed.data.email,
        name: parsed.data.name,
        passwordHash,
        verifiedAt: sql`statement_timestamp()`,
      })
      .onConflictDoNothing({ target: users.normalizedEmail })
      .returning({ id: users.id }),
  );
  return row ? { status: "created", userId: row.id } : { status: "exists" };
}
