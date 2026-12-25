import { auditLogs } from "@folio/database/schema/audit";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { endOfDay, startOfDay, type Transaction } from "../platform/public.js";

/** Where a page ended: the entry's time with microseconds, then its ID. */
export interface AuditPosition {
  at: string;
  id: string;
}
export interface AuditFilter {
  entityType?: string | undefined;
  entityId?: string | undefined;
  actorMembershipId?: string | undefined;
  /** Whole days in `timezone`, both included. */
  from?: string | undefined;
  to?: string | undefined;
  timezone: string;
}

/**
 * Entries of a workspace, newest first, after `position`. The caller's transaction carries the workspace's context and
 * the caller has checked that the reader may see the log.
 */
export async function listEntries(tx: Transaction, workspaceId: string, filter: AuditFilter, limit: number, position?: AuditPosition) {
  const { entityType, entityId, actorMembershipId, from, to, timezone } = filter;
  const rows = await tx
    .select({
      id: auditLogs.id,
      occurredAt: auditLogs.occurredAt,
      actorType: auditLogs.actorType,
      actorMembershipId: auditLogs.actorMembershipId,
      actorLabel: auditLogs.actorLabel,
      actorRunId: auditLogs.actorRunId,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      changes: sql<Record<string, unknown>>`${auditLogs.changes}`,
      requestId: auditLogs.requestId,
      at: sql<string>`to_char(${auditLogs.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.workspaceId, workspaceId),
        entityType ? eq(auditLogs.entityType, entityType) : undefined,
        entityId ? eq(auditLogs.entityId, entityId) : undefined,
        actorMembershipId ? eq(auditLogs.actorMembershipId, actorMembershipId) : undefined,
        from ? gte(auditLogs.occurredAt, startOfDay(from, timezone)) : undefined,
        to ? lt(auditLogs.occurredAt, endOfDay(to, timezone)) : undefined,
        position ? sql`(${auditLogs.occurredAt}, ${auditLogs.id}) < (${position.at}::timestamptz, ${position.id}::uuid)` : undefined,
      ),
    )
    // Word for word the order of the index. A plain "desc" means nulls first, and every entry would be read and sorted.
    .orderBy(sql`${auditLogs.occurredAt} desc nulls last`, sql`${auditLogs.id} desc nulls last`)
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { rows: page, next: rows.length > limit && last ? { at: last.at, id: last.id } : null };
}

/** When a member last changed something in the workspace: a time only, for the platform's daily statistics. */
export async function lastMemberEntryAt(tx: Transaction, workspaceId: string): Promise<Date | null> {
  const [row] = await tx
    .select({ at: auditLogs.occurredAt })
    .from(auditLogs)
    .where(and(eq(auditLogs.workspaceId, workspaceId), eq(auditLogs.actorType, "MEMBER")))
    // Word for word the order of the index.
    .orderBy(sql`${auditLogs.occurredAt} desc nulls last`, sql`${auditLogs.id} desc nulls last`)
    .limit(1);
  return row?.at ?? null;
}
