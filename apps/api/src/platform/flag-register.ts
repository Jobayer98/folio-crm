import { featureFlagTargets as targets, featureFlags as flags, type ModuleKey } from "@folio/database/schema/platform";
import { type SQL, type SQLWrapper, and, asc, count, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import type { Transaction } from "./database.js";
import { moduleFacts } from "./modules.js";
import { textMatch } from "./query.js";

/** What the console reads about flags. Every decision for a business is made in `flags.ts`. */
export type FlagState = "ON" | "OFF" | "STOPPED";
export interface FlagSearch {
  search?: string | undefined;
  module?: readonly ModuleKey[] | undefined;
  state?: readonly FlagState[] | undefined;
}
export type FlagOrder = "name" | "module" | "state" | "targets" | "updated";

/** STOPPED is off everywhere; otherwise what production says. */
const state = sql`(case when not ${flags.enabled} then 'STOPPED' when ${flags.productionOn} then 'ON' else 'OFF' end)`;
const targeted = sql<number>`(select count(*)::int from ${targets} "listed" where "listed"."flag_id" = ${flags}."id")`;
/** For sorting by what people read rather than by the key. */
const moduleLabel = sql`(case ${flags.module} ${sql.join(moduleFacts.map(({ key, name }) => sql`when ${key} then ${name}`), sql` `)} end)`;
const orders: Record<FlagOrder, SQL> = {
  name: sql`lower(${flags.name})`, module: moduleLabel, state: sql`array_position(array['ON', 'OFF', 'STOPPED'], ${state})`, targets: targeted, updated: sql`${flags.updatedAt}`,
};

const read = (tx: Transaction) => tx.select({ flag: getTableColumns(flags), targets: targeted }).from(flags).$dynamic();
export type ListedFlag = Awaited<ReturnType<typeof read>>[number];

/** One page of the flags that match, and how many match, counted no further than `countTo`. */
export async function findFlags(
  tx: Transaction,
  { search, module, state: states }: FlagSearch,
  { by, descending, limit, offset, countTo }: { by: FlagOrder; descending: boolean; limit: number; offset: number; countTo: number },
): Promise<{ rows: ListedFlag[]; matching: number }> {
  const where = and(
    search ? textMatch(search, [sql`${flags.name}`, sql`${flags.key}`]).contains : undefined,
    module ? inArray(flags.module, [...module]) : undefined,
    states ? inArray(state, [...states]) : undefined,
  );
  const [counted] = await tx.select({ total: count() }).from(tx.select({ id: flags.id }).from(flags).where(where).limit(countTo).as("matching"));
  const rows = await read(tx).where(where).orderBy(sql`${orders[by]} ${descending ? sql`desc` : sql`asc`}`, asc(flags.key)).limit(limit).offset(offset);
  return { rows, matching: counted?.total ?? 0 };
}

export async function findFlag(tx: Transaction, id: string): Promise<ListedFlag | undefined> {
  const [row] = await read(tx).where(eq(flags.id, id));
  return row;
}

/** The businesses with a rule of their own. */
export const flagTargets = (tx: Transaction, flagId: string) =>
  tx.select({ businessId: targets.workspaceId, included: targets.included, createdAt: targets.createdAt }).from(targets).where(eq(targets.flagId, flagId));

/** The rule for one business as SQL: true for always on, false for always off, null without one. */
export const flagTarget = (flagId: string, workspaceId: SQLWrapper): SQL<boolean | null> =>
  sql<boolean | null>`(select "rule"."included" from ${targets} "rule" where "rule"."flag_id" = ${flagId}::uuid and "rule"."workspace_id" = ${workspaceId})`;

export const flagsOfModule = (tx: Transaction, module: ModuleKey) => tx.select().from(flags).where(eq(flags.module, module)).orderBy(asc(flags.name), asc(flags.key));

export async function flagsPerModule(tx: Transaction): Promise<Map<ModuleKey, number>> {
  const rows = await tx.select({ module: flags.module, total: count() }).from(flags).groupBy(flags.module);
  return new Map(rows.map(({ module, total }) => [module, total]));
}
