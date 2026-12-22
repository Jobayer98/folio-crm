import { Inject, Injectable } from "@nestjs/common";
import { integrationConnections as connections } from "@folio/database/schema/integrations";
import { and, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { connectionAttention } from "./events.js";
import { Database, type Transaction } from "../platform/public.js";

/** Failures in a row that move a connection to `ERROR` (D119). */
export const FAILURES_TO_ERROR = 5;

/**
 * A connection's health (Integrations §12): `ACTIVE → ERROR` after 5 failed provider calls or processing attempts in a
 * row, `ERROR → ACTIVE` on the next success. Other statuses only record the times; a status change is audited as the
 * system's.
 */
@Injectable()
export class ConnectionHealth {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** In the caller's unit of work, such as a consumer recording a processed delivery. */
  async succeeded(tx: Transaction, workspaceId: string, connectionId: string) {
    const status = await this.lock(tx, workspaceId, connectionId);
    if (!status) return;
    const recovered = status === "ERROR";
    await tx
      .update(connections)
      .set({
        lastSuccessAt: sql`statement_timestamp()`,
        consecutiveFailures: 0,
        ...(recovered ? { status: "ACTIVE" as const, statusReason: null, version: sql`${connections.version} + 1`, updatedAt: sql`statement_timestamp()` } : {}),
      })
      .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)));
    if (recovered) await this.changed(tx, workspaceId, connectionId, "ACTIVE", null);
  }

  /** In the caller's unit of work. `code` is the plain upper-case reason shown on the page. */
  async failed(tx: Transaction, workspaceId: string, connectionId: string, code: string) {
    const status = await this.lock(tx, workspaceId, connectionId);
    if (!status) return;
    const [row] = await tx
      .update(connections)
      .set({
        lastErrorAt: sql`statement_timestamp()`,
        lastErrorCode: code,
        consecutiveFailures: sql`least(${connections.consecutiveFailures} + 1, 32767)`,
      })
      .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)))
      .returning({ failures: connections.consecutiveFailures });
    if (status !== "ACTIVE" || !row || row.failures < FAILURES_TO_ERROR) return;
    await tx
      .update(connections)
      .set({ status: "ERROR", statusReason: code, version: sql`${connections.version} + 1`, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)));
    await this.changed(tx, workspaceId, connectionId, "ERROR", code);
  }

  /** The current status, with the row locked so two outcomes recorded at once count in turn. */
  private async lock(tx: Transaction, workspaceId: string, connectionId: string) {
    const [row] = await tx
      .select({ status: connections.status })
      .from(connections)
      .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)))
      .for("update");
    return row?.status;
  }

  /** For provider calls made outside any transaction: records the outcome in a short one of its own. */
  recordSuccess(workspaceId: string, connectionId: string) {
    return this.database.run({ workspaceId }, (tx) => this.succeeded(tx, workspaceId, connectionId));
  }

  recordFailure(workspaceId: string, connectionId: string, code: string) {
    return this.database.run({ workspaceId }, (tx) => this.failed(tx, workspaceId, connectionId, code));
  }

  private async changed(tx: Transaction, workspaceId: string, connectionId: string, status: "ACTIVE" | "ERROR", reason: string | null) {
    if (status === "ERROR") await connectionAttention(tx, { connectionId, status });
    return append(tx, { type: "SYSTEM", workspaceId }, {
      action: "integration.status-changed",
      entityType: "integration",
      entityId: connectionId,
      changes: { status: { old: status === "ACTIVE" ? "ERROR" : "ACTIVE", new: status }, ...(reason ? { reason } : {}) },
    });
  }
}
