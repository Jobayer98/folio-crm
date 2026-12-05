import { auditLogs } from "@folio/database/schema/audit";
import { currentRequestId, type Transaction } from "../platform/public.js";

/** Who acted (Audit §H). Audit depends on no business module (D27), so the actor is a plain shape. */
export type AuditActor =
  | { type: "MEMBER"; workspaceId: string; membershipId: string }
  | { type: "SYSTEM"; workspaceId: string };

export interface AuditEntry {
  /** `<record>.<verb>`, lowercase with hyphens (BR-AUD-005). */
  action: string;
  entityType: string;
  entityId: string;
  /** Allowlisted by the writing module (BR-AUD-002); structured values only (BR-AUD-003). */
  changes: Record<string, unknown>;
}

/** Thrown for an invalid entry; inside the caller's unit of work it rolls the caller's change back (AC-AUD-003). */
export class AuditRejected extends Error {}

const ACTION = /^[a-z]+(-[a-z]+)*\.[a-z]+(-[a-z]+)*$/;
const ENTITY = /^[a-z]+(-[a-z]+)*$/;
const FORBIDDEN_KEY = /password|token|secret|hash/i;
export const MAX_CHANGES_BYTES = 8192;

function forbiddenKey(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = forbiddenKey(item);
      if (found) return found;
    }
    return undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  for (const [key, member] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(key)) return key;
    const found = forbiddenKey(member);
    if (found) return found;
  }
  return undefined;
}

/** Validates an entry against BR-AUD-004 and BR-AUD-005 without writing it. */
export function validateEntry(entry: AuditEntry) {
  if (entry.action.length > 100 || !ACTION.test(entry.action)) throw new AuditRejected("Invalid audit action name.");
  if (entry.entityType.length > 50 || !ENTITY.test(entry.entityType)) throw new AuditRejected("Invalid audit entity type.");
  if (!entry.changes || typeof entry.changes !== "object" || Array.isArray(entry.changes)) {
    throw new AuditRejected("Audit changes must be an object.");
  }
  const key = forbiddenKey(entry.changes);
  if (key) throw new AuditRejected(`Audit changes may not contain the key ${key}.`);
  if (new TextEncoder().encode(JSON.stringify(entry.changes)).length > MAX_CHANGES_BYTES) {
    throw new AuditRejected("Audit changes exceed 8 KiB.");
  }
}

/**
 * REQ-AUD-001: writes one entry in the caller's transaction, which must carry the workspace's context. A failed
 * validation or insert throws, so the caller's change rolls back with it. The request ID comes from the request
 * context (AC-PLT-013).
 */
export async function append(tx: Transaction, actor: AuditActor, entry: AuditEntry): Promise<void> {
  validateEntry(entry);
  await tx.insert(auditLogs).values({
    workspaceId: actor.workspaceId,
    actorType: actor.type,
    actorMembershipId: actor.type === "MEMBER" ? actor.membershipId : null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    changes: entry.changes,
    requestId: currentRequestId() ?? null,
  });
}
