import { userMfa } from "@folio/database/schema/auth";
import { and, inArray, isNotNull } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";

/** Which of these accounts have two-step sign-in on, read in the caller's unit of work. A set-up nobody finished does not count. */
export async function accountsWithMfa(tx: Transaction, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await tx
    .select({ userId: userMfa.userId })
    .from(userMfa)
    .where(and(inArray(userMfa.userId, [...userIds]), isNotNull(userMfa.enabledAt)));
  return new Set(rows.map((row) => row.userId));
}
