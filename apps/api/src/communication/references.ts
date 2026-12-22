import { conversationLinks as links } from "@folio/database/schema/communication";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";

/**
 * `linkedRecord`: the lead or contact a conversation was linked to first, or null. For the system: no visibility
 * applies, so the caller checks what it may do with the record.
 */
export async function linkedRecord(tx: Transaction, workspaceId: string, conversationId: string, type: "LEAD" | "CONTACT"): Promise<string | null> {
  const column = type === "LEAD" ? links.leadId : links.contactId;
  const [row] = await tx
    .select({ id: column })
    .from(links)
    .where(and(eq(links.workspaceId, workspaceId), eq(links.conversationId, conversationId), isNotNull(column)))
    .orderBy(asc(links.createdAt), asc(links.id))
    .limit(1);
  return row?.id ?? null;
}
