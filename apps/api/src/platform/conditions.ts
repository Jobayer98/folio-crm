import { FilterProblem, checkFilter, type FilterGroup } from "@folio/contracts/analytics";
import { and, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { compileQuery, type QueryField } from "./query.js";
import { WorkRefused, type Transaction } from "./database.js";

/** The most IDs one `select` call returns. */
export const MAX_CONDITION_BATCH = 500;

/**
 * A stored condition that no longer validates against the owner's fields, for example because a field or an option
 * was removed since it was saved, or a batch size out of range (path `limit`). The caller decides what that means: a
 * view shows "needs attention", a rule pauses. It passes through the unit of work unchanged.
 */
export class ConditionInvalid extends WorkRefused {
  readonly code = "CONDITION_INVALID";
  constructor(
    readonly path: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * What the owning context supplies for one kind of record, built inside the caller's unit of work. `mandatory` holds
 * the owner's own rules (workspace, the principal's visibility, the archived rule); it is ANDed around every condition,
 * so a condition can only narrow what the principal may see.
 */
export interface ConditionTarget {
  table: PgTable;
  id: SQL;
  fields: readonly QueryField[];
  workspaceId: string;
  timeZone: string;
  mandatory: SQL;
  /**
   * For a reference field, the IDs the principal may see among those the conditions name. Any other matches nothing,
   * as in the record's list, so a count never confirms a hidden record.
   */
  visible?: Readonly<Record<string, ReadonlySet<string>>>;
}

/** Revalidates a stored condition against the owner's current fields, or throws `ConditionInvalid` with the path. */
export function checkCondition(fields: readonly QueryField[], filter: unknown): FilterGroup {
  try {
    return checkFilter(filter, fields);
  } catch (error) {
    if (error instanceof FilterProblem) throw new ConditionInvalid(error.path, error.message);
    throw error;
  }
}

const compile = (target: ConditionTarget, filter: unknown, limit: number, cursor?: string) =>
  compileQuery(
    target.fields,
    target.id,
    { filter: filter === null ? undefined : checkCondition(target.fields, filter), sort: [], limit, cursor, archived: "all" },
    { workspaceId: target.workspaceId, timeZone: target.timeZone, defaultSort: [], ...(target.visible ? { visible: target.visible } : {}) },
  );

/**
 * Whether one record meets the condition and the owner's mandatory rules: one indexed query in the caller's unit of
 * work. A record the principal may not see never matches. Without a condition only the mandatory rules count. Adds no
 * operator of its own (BR-PLT-013).
 */
export async function conditionMatches(tx: Transaction, target: ConditionTarget, recordId: string, filter: unknown): Promise<boolean> {
  const compiled = compile(target, filter, 1);
  const rows = await tx
    .select({ one: sql<number>`1` })
    .from(target.table)
    .where(and(target.mandatory, compiled.where, sql`${target.id} = ${recordId}::uuid`))
    .limit(1);
  return rows.length > 0;
}

/**
 * Which of several conditions one record meets, in one query: `true` or `false` each, or `null` for a condition that no
 * longer validates. A record outside the owner's mandatory rules meets none.
 */
export async function conditionOutcomes(tx: Transaction, target: ConditionTarget, recordId: string, filters: readonly unknown[]): Promise<Array<boolean | null>> {
  const checks = filters.map((filter) => {
    try {
      return sql`coalesce((${compile(target, filter, 1).where ?? sql`true`}), false)`;
    } catch (error) {
      if (error instanceof ConditionInvalid) return sql`null::boolean`;
      throw error;
    }
  });
  if (checks.length === 0) return [];
  const rows = await tx
    .select({ met: sql<Array<boolean | null>>`array[${sql.join(checks, sql`, `)}]` })
    .from(target.table)
    .where(and(target.mandatory, sql`${target.id} = ${recordId}::uuid`))
    .limit(1);
  return rows[0]?.met ?? filters.map(() => false);
}

/**
 * Which of these records (at most 500) meet the condition and the owner's mandatory rules: one query in the caller's
 * unit of work, so that a rule over a batch costs one round trip.
 */
export async function conditionMatching(tx: Transaction, target: ConditionTarget, recordIds: readonly string[], filter: unknown): Promise<Set<string>> {
  if (recordIds.length > MAX_CONDITION_BATCH) throw new ConditionInvalid("limit", `Use 1 to ${MAX_CONDITION_BATCH}.`);
  const compiled = compile(target, filter, 1);
  if (recordIds.length === 0) return new Set();
  const rows = await tx
    .select({ id: sql<string>`${target.id}` })
    .from(target.table)
    .where(and(target.mandatory, sql`${target.id} = any(${`{${recordIds.join(",")}}`}::uuid[])`, compiled.where));
  return new Set(rows.map((row) => row.id));
}

/**
 * The IDs of matching records in ID order, at most `limit` (1–500) a call. `next` continues after the last one; it is
 * bound to this workspace and condition, so a changed condition starts again from the first batch. Without a condition
 * only the mandatory rules count.
 */
export async function conditionSelect(
  tx: Transaction,
  target: ConditionTarget,
  filter: unknown,
  cursor: string | undefined,
  limit: number,
): Promise<{ ids: string[]; next?: string }> {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CONDITION_BATCH) throw new ConditionInvalid("limit", `Use 1 to ${MAX_CONDITION_BATCH}.`);
  const compiled = compile(target, filter, limit, cursor);
  const rows = (await tx
    .select({ id: sql<string>`${target.id}`, position: compiled.position })
    .from(target.table)
    .where(and(target.mandatory, compiled.where, compiled.after))
    .orderBy(...compiled.orderBy)
    .limit(compiled.fetch)) as Array<{ id: string; position: Array<string | null> }>;
  const next = compiled.nextCursor(rows);
  return { ids: rows.slice(0, limit).map((row) => row.id), ...(next ? { next } : {}) };
}

/** How many records meet the condition and the owner's mandatory rules: one query in the caller's unit of work. */
export async function conditionCount(tx: Transaction, target: ConditionTarget, filter: unknown): Promise<number> {
  const compiled = compile(target, filter, 1);
  const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(target.table).where(and(target.mandatory, compiled.where));
  return counted?.total ?? 0;
}

/** Conditions counted by one query: each may bind about 2,000 values, and a statement holds 65,535. */
const COUNTED_TOGETHER = 20;

/**
 * As `conditionCount`, for several conditions of one kind of record: the records are read once for every 20 of them.
 * `null` for a condition that no longer validates.
 */
export async function conditionCounts(tx: Transaction, target: ConditionTarget, filters: readonly unknown[]): Promise<Array<number | null>> {
  const totals: Array<number | null> = [];
  for (let start = 0; start < filters.length; start += COUNTED_TOGETHER) {
    const counts = filters.slice(start, start + COUNTED_TOGETHER).map((filter) => {
      try {
        return sql`count(*) filter (where ${compile(target, filter, 1).where ?? sql`true`})::int`;
      } catch (error) {
        if (error instanceof ConditionInvalid) return sql`null::int`;
        throw error;
      }
    });
    const [row] = await tx.select({ totals: sql<Array<number | null>>`array[${sql.join(counts, sql`, `)}]` }).from(target.table).where(target.mandatory);
    totals.push(...(row?.totals ?? counts.map(() => null)));
  }
  return totals;
}
