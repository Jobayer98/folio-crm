import type { MergeEntity } from "@folio/database/schema/customers";
import { and, asc, eq, gt, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { defineKind, type Transaction } from "../platform/public.js";

export type { MergeEntity };

/** What the merge dialog calls the rows a participant moves. */
export const mergeRecordKinds = ["CONTACTS", "DEALS", "DEAL_CONTACTS", "LEADS", "ACTIVITIES", "TASKS", "CONVERSATIONS", "QUOTES", "TICKETS", "FILES", "MEETINGS", "CONSENTS"] as const;
export type MergeRecordKind = (typeof mergeRecordKinds)[number];

/** The merge a participant works for: rows pointing at `loserId` move to `survivorId`. */
export interface MergeTarget {
  workspaceId: string;
  entity: MergeEntity;
  loserId: string;
  survivorId: string;
}

/** One re-pointed row: its ID, its version right after the move when it has one, and what undo needs besides. */
export interface MergeMove {
  rowId: string;
  version: number | null;
  detail?: Record<string, unknown> | null;
}

/**
 * B2 kind `merge` (Customers BR-CUS-024), defined here and registered by each module whose rows refer to a contact or a
 * company. Every method runs in the merge's unit of work, which carries the workspace's context. `repoint` moves at most
 * `limit` rows and is idempotent: a moved row no longer points at the loser, so a repeated batch finds nothing. Moved
 * rows keep their own owners and visibility.
 */
export interface MergeParticipant {
  /** `<context>.<rows>`, unique, stored with each move. */
  name: string;
  entity: MergeEntity;
  records: MergeRecordKind;
  count(tx: Transaction, target: MergeTarget): Promise<number>;
  repoint(tx: Transaction, target: MergeTarget, cursor: string | null, limit: number): Promise<{ moved: MergeMove[]; next: string | null }>;
  /** Whether every moved row is still as the merge left it, so undo may put it back. */
  unchanged(tx: Transaction, target: MergeTarget, moves: MergeMove[]): Promise<boolean>;
  /** Puts the moved rows back on the loser (undo, BR-CUS-026). */
  restore(tx: Transaction, target: MergeTarget, moves: MergeMove[]): Promise<void>;
}

export const MergeParticipants = defineKind<MergeParticipant>("merge", { owner: "customers" });

/** The rows a participant reads or changes at once during undo. */
const CHUNK = 1000;
const chunks = <T>(items: readonly T[]) => Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) => items.slice(i * CHUNK, (i + 1) * CHUNK));

/**
 * A participant for the common case: a versioned table with one column that points at the merged record. The owner
 * passes its own table and columns; the move bumps each row's version, so an edit made with a stale copy conflicts and
 * undo can tell a row changed since.
 */
export function columnMerge(spec: {
  name: string;
  entity: MergeEntity;
  records: MergeRecordKind;
  table: PgTable;
  id: AnyPgColumn;
  workspaceId: AnyPgColumn;
  column: AnyPgColumn;
  version: AnyPgColumn;
  updatedAt: AnyPgColumn;
  /** Which rows take part; all by default. */
  only?: SQL;
}): MergeParticipant {
  const { table, id, workspaceId, column, version, updatedAt, only } = spec;
  const pointing = (target: MergeTarget, to: string) => and(eq(workspaceId, target.workspaceId), eq(column, to), only);
  // A SET clause takes bare column names, so the update is written out; the row must still point at `from`.
  const move = async (tx: Transaction, target: MergeTarget, from: string, to: string, ids: string[]) => {
    const result = await tx.execute(sql`
      update ${table} set ${sql.identifier(column.name)} = ${to}, ${sql.identifier(version.name)} = ${version} + 1,
        ${sql.identifier(updatedAt.name)} = statement_timestamp()
      where ${pointing(target, from)} and ${inArray(id, ids)}
      returning ${id} as id, ${version} as version`);
    return result.rows as Array<{ id: string; version: number }>;
  };
  return {
    name: spec.name,
    entity: spec.entity,
    records: spec.records,
    async count(tx, target) {
      const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(table).where(pointing(target, target.loserId));
      return row?.count ?? 0;
    },
    async repoint(tx, target, cursor, limit) {
      const candidates = (await tx
        .select({ id })
        .from(table)
        .where(and(pointing(target, target.loserId), cursor ? gt(id, cursor) : undefined))
        .orderBy(asc(id))
        .limit(limit)) as Array<{ id: string }>;
      if (candidates.length === 0) return { moved: [], next: null };
      const moved = await move(tx, target, target.loserId, target.survivorId, candidates.map((row) => row.id));
      return {
        moved: moved.map((row) => ({ rowId: row.id, version: row.version })),
        next: candidates.length < limit ? null : (candidates.at(-1)?.id ?? null),
      };
    },
    async unchanged(tx, target, moves) {
      for (const part of chunks(moves)) {
        const rows = (await tx
          .select({ id, version, column })
          .from(table)
          .where(and(eq(workspaceId, target.workspaceId), inArray(id, part.map((move) => move.rowId))))) as Array<{ id: string; version: number; column: string | null }>;
        const now = new Map(rows.map((row) => [row.id, row]));
        for (const move of part) {
          const row = now.get(move.rowId);
          if (!row || row.version !== move.version || row.column !== target.survivorId) return false;
        }
      }
      return true;
    },
    async restore(tx, target, moves) {
      for (const part of chunks(moves)) {
        await move(tx, target, target.survivorId, target.loserId, part.map((row) => row.rowId));
      }
    },
  };
}
