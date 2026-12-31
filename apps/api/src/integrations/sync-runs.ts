import { Inject, Injectable } from "@nestjs/common";
import { integrationConnections as connections, integrationSyncRuns as runs } from "@folio/database/schema/integrations";
import { and, desc, eq, sql } from "drizzle-orm";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { connectionInactive } from "./tokens.js";

export type SyncRunKind = "BACKFILL" | "RECONCILE";
export type SyncRunRequester = { kind: "MEMBER" | "INTEGRATION" | "AUTOMATION"; id: string } | { kind: "SYSTEM" };
export type SyncRunEnd = { status: "COMPLETED" | "CANCELLED" } | { status: "FAILED"; errorCode: string };

const runActive = () => apiError(409, "SYNC_RUN_ACTIVE", "A run of this kind is already going for this connection.");
/** The resume point a run keeps between batches; the column allows 4 KiB. */
const CURSOR_BYTES = 4096;

/**
 * Records of backfill and reconcile runs (Integrations §F): who asked, how far a run got and what it found, so a run
 * resumes where it stopped and the page can say what happened. One run of a kind at a time per connection; the
 * database's partial unique index decides between two starts.
 */
@Injectable()
export class SyncRuns {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** `startSyncRun`: a RUNNING record, for a connection that receives. */
  start(workspaceId: string, connectionId: string, kind: SyncRunKind, requestedBy: SyncRunRequester) {
    return this.database.run({ workspaceId }, async (tx) => {
      const [connection] = await tx
        .select({ status: connections.status })
        .from(connections)
        .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)));
      if (!connection) throw notFound();
      if (connection.status !== "ACTIVE" && connection.status !== "ERROR") throw connectionInactive();
      try {
        const [row] = await tx.transaction((step) =>
          step
            .insert(runs)
            .values({
              workspaceId,
              connectionId,
              kind,
              requestedByKind: requestedBy.kind,
              requestedById: requestedBy.kind === "SYSTEM" ? null : requestedBy.id,
              status: "RUNNING",
              startedAt: sql`statement_timestamp()`,
            })
            .returning({ id: runs.id }),
        );
        return (row as { id: string }).id;
      } catch (error) {
        if ((error as { cause?: { code?: string } }).cause?.code === "23505") throw runActive();
        throw error;
      }
    });
  }

  /** Adds a batch's counts and moves the resume point. Only a RUNNING run changes; false otherwise. */
  progress(workspaceId: string, runId: string, batch: { received: number; duplicates: number; failed: number }, cursor: unknown) {
    if (cursor !== undefined && Buffer.byteLength(JSON.stringify(cursor)) > CURSOR_BYTES) {
      throw new RangeError("A sync run's resume point is at most 4 KiB.");
    }
    for (const value of Object.values(batch)) {
      if (!Number.isInteger(value) || value < 0) throw new RangeError("Batch counts are whole numbers from 0.");
    }
    return this.database.run({ workspaceId }, async (tx) => {
      const changed = await tx
        .update(runs)
        .set({
          received: sql`${runs.received} + ${batch.received}`,
          duplicates: sql`${runs.duplicates} + ${batch.duplicates}`,
          failed: sql`${runs.failed} + ${batch.failed}`,
          ...(cursor !== undefined ? { cursor } : {}),
        })
        .where(running(workspaceId, runId));
      return (changed.rowCount ?? 0) > 0;
    });
  }

  /** Ends a RUNNING run once; a second end changes nothing and returns false. */
  finish(workspaceId: string, runId: string, end: SyncRunEnd) {
    return this.database.run({ workspaceId }, (tx) => this.end(tx, workspaceId, runId, end));
  }

  private async end(tx: Transaction, workspaceId: string, runId: string, end: SyncRunEnd) {
    const changed = await tx
      .update(runs)
      .set({ status: end.status, errorCode: end.status === "FAILED" ? end.errorCode : null, finishedAt: sql`statement_timestamp()` })
      .where(running(workspaceId, runId));
    return (changed.rowCount ?? 0) > 0;
  }
}

const running = (workspaceId: string, runId: string) => and(eq(runs.workspaceId, workspaceId), eq(runs.id, runId), eq(runs.status, "RUNNING"));

/** The workspace's latest runs: how each went and how much it found, never what. The resume point stays inside. */
export function latestSyncRuns(tx: Transaction, workspaceId: string, limit: number) {
  return tx
    .select({
      provider: connections.provider, kind: runs.kind, status: runs.status, received: runs.received, duplicates: runs.duplicates, failed: runs.failed,
      errorCode: runs.errorCode, startedAt: runs.startedAt, finishedAt: runs.finishedAt,
    })
    .from(runs)
    .innerJoin(connections, and(eq(connections.workspaceId, runs.workspaceId), eq(connections.id, runs.connectionId)))
    .where(eq(runs.workspaceId, workspaceId))
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(limit);
}
