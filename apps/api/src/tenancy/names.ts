import { workspaces } from "@folio/database/schema/tenancy";
import { ilike, inArray } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";

/** Names by workspace ID, for the operator console's transaction: a member's context sees only its own workspace. */
export async function workspaceNames(tx: Transaction, ids: ReadonlyArray<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  if (wanted.length === 0) return new Map();
  const rows = await tx.select({ id: workspaces.id, name: workspaces.name }).from(workspaces).where(inArray(workspaces.id, wanted));
  return new Map(rows.map(({ id, name }) => [id, name]));
}

/** Workspaces whose name holds the text, at most 200, for the operator console's searches. */
export async function workspacesNamed(tx: Transaction, text: string): Promise<string[]> {
  const rows = await tx.select({ id: workspaces.id }).from(workspaces).where(ilike(workspaces.name, `%${text.replace(/[\\%_]/g, "\\$&")}%`)).limit(200);
  return rows.map(({ id }) => id);
}
