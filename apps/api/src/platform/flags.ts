import { featureFlagTargets as targets, featureFlags as flags, type ModuleKey } from "@folio/database/schema/platform";
import { type SQL, type SQLWrapper, and, count, eq, sql } from "drizzle-orm";
import type { Transaction } from "./database.js";
import { apiError, notFound } from "./errors.js";

export type FlagEnvironment = "production" | "staging";
export type FlagRow = typeof flags.$inferSelect;
/** More than this is a rollout, not a list of exceptions; the console shows them all at once. */
export const MAX_FLAG_TARGETS = 200;

/** What a flag says apart from its targets. */
export interface FlagRules {
  enabled: boolean;
  on: boolean;
  rollout: number;
}
export const rulesOf = (flag: FlagRow, environment: FlagEnvironment): FlagRules =>
  environment === "production"
    ? { enabled: flag.enabled, on: flag.productionOn, rollout: flag.productionRollout }
    : { enabled: flag.enabled, on: flag.stagingOn, rollout: flag.stagingRollout };

/**
 * A business's place in a flag's rollout, 0 to 99: always the same for the two of them, and unrelated from one flag to
 * the next. Reached as soon as the rollout is above it, so raising the rollout takes the flag from nobody (BR-OPS-031).
 */
export const flagPlace = (key: SQLWrapper | string, workspaceId: SQLWrapper | string): SQL<number> =>
  sql<number>`(('x' || substr(md5(${key}::text || ':' || ${workspaceId}::uuid::text), 1, 8))::bit(32)::bigint % 100)::int`;

/** Whether a flag is on for a business, in the order of BR-OPS-031. `included`: its target, or null without one. */
export const flagOn = (rules: { enabled: SQLWrapper | boolean; on: SQLWrapper | boolean; rollout: SQLWrapper | number }, included: SQLWrapper, place: SQLWrapper): SQL<boolean> =>
  sql<boolean>`(${rules.enabled}::boolean and ${rules.on}::boolean and coalesce(${included}::boolean, ${place} < ${rules.rollout}::int))`;

const columnsOf = (environment: FlagEnvironment) =>
  environment === "production" ? { enabled: flags.enabled, on: flags.productionOn, rollout: flags.productionRollout } : { enabled: flags.enabled, on: flags.stagingOn, rollout: flags.stagingRollout };

/** The keys of the flags that are on for a workspace, each with its module. `tx` carries the workspace's context. */
export async function flagsOn(tx: Transaction, workspaceId: string, environment: FlagEnvironment): Promise<Array<{ key: string; module: ModuleKey }>> {
  return tx
    .select({ key: flags.key, module: flags.module })
    .from(flags)
    .leftJoin(targets, and(eq(targets.flagId, flags.id), eq(targets.workspaceId, workspaceId)))
    .where(flagOn(columnsOf(environment), targets.included, flagPlace(flags.key, workspaceId)))
    .orderBy(flags.key);
}

/** The flag, locked until the unit of work ends, as the caller last saw it. */
export async function lockFlag(tx: Transaction, id: string, version: number): Promise<FlagRow> {
  // The key's column cannot be written, so the lock is taken on one that can.
  const [flag] = await tx.select().from(flags).where(eq(flags.id, id)).for("no key update");
  if (!flag) throw notFound();
  if (flag.version !== version) throw apiError(409, "VERSION_CONFLICT", "This flag was changed meanwhile. Reload the page and try again.");
  return flag;
}

/** A new flag, off in both environments. 409 when the key is taken. */
export async function createFlag(tx: Transaction, fields: { key: string; name: string; module: ModuleKey; description: string }): Promise<FlagRow> {
  const [created] = await tx.insert(flags).values(fields).onConflictDoNothing({ target: flags.key }).returning();
  if (!created) throw apiError(409, "DUPLICATE_KEY", "Another flag already has this key.", { key: "Another flag already has this key." });
  return created;
}

export type FlagChange =
  | { kind: "GLOBAL"; enabled: boolean }
  | { kind: "ENVIRONMENT"; environment: FlagEnvironment; enabled: boolean }
  | { kind: "ROLLOUT"; environment: FlagEnvironment; rollout: number }
  | { kind: "ADD_TARGET"; businessId: string; included: boolean }
  | { kind: "REMOVE_TARGET"; businessId: string };

/** The flag as it would be after a change of its switches or rollout; a change of targets leaves it as it is. */
export function flagAfter(flag: FlagRow, change: FlagChange): FlagRow {
  if (change.kind === "GLOBAL") return { ...flag, enabled: change.enabled };
  if (change.kind === "ENVIRONMENT") return { ...flag, ...(change.environment === "production" ? { productionOn: change.enabled } : { stagingOn: change.enabled }) };
  if (change.kind === "ROLLOUT") return { ...flag, ...(change.environment === "production" ? { productionRollout: change.rollout } : { stagingRollout: change.rollout }) };
  return flag;
}

const nothingChanged = () => apiError(409, "NOTHING_CHANGED", "The flag is already set like this.");

/** Applies one change to a locked flag. 409 when it would change nothing or a flag would get too many targets. */
export async function applyFlagChange(tx: Transaction, flag: FlagRow, change: FlagChange): Promise<void> {
  if (change.kind === "ADD_TARGET") {
    const [held] = await tx.select({ total: count() }).from(targets).where(eq(targets.flagId, flag.id));
    if ((held?.total ?? 0) >= MAX_FLAG_TARGETS) throw apiError(409, "TOO_MANY_TARGETS", `A flag can name up to ${MAX_FLAG_TARGETS} businesses. Use the rollout for more.`);
    const added = await tx.insert(targets).values({ flagId: flag.id, workspaceId: change.businessId, included: change.included }).onConflictDoNothing().returning({ id: targets.flagId });
    if (added.length === 0) throw apiError(409, "ALREADY_TARGETED", "This business is already on the list. Remove it first to change its rule.");
  } else if (change.kind === "REMOVE_TARGET") {
    const removed = await tx.delete(targets).where(and(eq(targets.flagId, flag.id), eq(targets.workspaceId, change.businessId))).returning({ id: targets.flagId });
    if (removed.length === 0) throw notFound();
  }
  const { enabled, productionOn, productionRollout, stagingOn, stagingRollout } = flagAfter(flag, change);
  const same = enabled === flag.enabled && productionOn === flag.productionOn && productionRollout === flag.productionRollout && stagingOn === flag.stagingOn && stagingRollout === flag.stagingRollout;
  if (same && change.kind !== "ADD_TARGET" && change.kind !== "REMOVE_TARGET") throw nothingChanged();
  await tx.update(flags).set({ enabled, productionOn, productionRollout, stagingOn, stagingRollout, version: flag.version + 1, updatedAt: sql`statement_timestamp()` }).where(eq(flags.id, flag.id));
}
