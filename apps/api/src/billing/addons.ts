import { UNLIMITED } from "@folio/contracts/billing";
import { billingAddons as addons, billingPlanVersions as versions, subscriptionAddons, type AddonEntitlement, type PlanEntitlements, type PlanInterval } from "@folio/database/schema/billing";
import { asc, eq, inArray, or } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";

type Reader = Pick<Transaction, "select">;

/** Something that raises a limit of a plan, as it is sold for one interval (BR-OPS-027). */
export interface Addon {
  id: string;
  planVersionId: string;
  name: string;
  entitlement: AddonEntitlement;
  amount: number;
  /** For the whole subscription and one interval; null when it is not sold that way. */
  priceMinor: number | null;
  providerPriceId: string | null;
}
export interface HeldAddon extends Addon {
  quantity: number;
}

const sold = (row: typeof addons.$inferSelect, interval: PlanInterval): Addon => ({
  id: row.id, planVersionId: row.planVersionId, name: row.name, entitlement: row.entitlement, amount: row.amount,
  priceMinor: interval === "YEAR" ? row.yearlyMinor : row.monthlyMinor,
  providerPriceId: interval === "YEAR" ? row.yearlyPriceId : row.monthlyPriceId,
});

/** The add-ons of these versions in the order in which they were written, each for both intervals. */
export async function addonsOf(tx: Reader, versionIds: readonly string[]): Promise<(versionId: string, interval: PlanInterval) => Addon[]> {
  const rows = versionIds.length === 0 ? [] : await tx.select().from(addons).where(inArray(addons.planVersionId, [...new Set(versionIds)])).orderBy(asc(addons.position));
  return (versionId, interval) => rows.filter(({ planVersionId }) => planVersionId === versionId).map((row) => sold(row, interval));
}

/** What a workspace has on top of its plan. */
export async function addonsHeld(tx: Reader, workspaceId: string, interval: PlanInterval): Promise<HeldAddon[]> {
  const rows = await tx
    .select({ addon: addons, quantity: subscriptionAddons.quantity })
    .from(subscriptionAddons)
    .innerJoin(addons, eq(addons.id, subscriptionAddons.addonId))
    .innerJoin(versions, eq(versions.id, addons.planVersionId))
    .where(eq(subscriptionAddons.workspaceId, workspaceId))
    .orderBy(asc(versions.number), asc(addons.position));
  return rows.map(({ addon, quantity }) => ({ ...sold(addon, interval), quantity }));
}

/** Which add-on each of the provider's prices stands for; a price of anything else is left out. */
export async function addonsByPrice(tx: Reader, priceIds: readonly string[]): Promise<Map<string, { id: string; name: string }>> {
  if (priceIds.length === 0) return new Map();
  const ids = [...priceIds];
  const rows = await tx
    .select({ id: addons.id, name: addons.name, monthly: addons.monthlyPriceId, yearly: addons.yearlyPriceId })
    .from(addons)
    .where(or(inArray(addons.monthlyPriceId, ids), inArray(addons.yearlyPriceId, ids)));
  return new Map(rows.flatMap(({ id, name, monthly, yearly }) => [monthly, yearly].flatMap((price) => (price ? [[price, { id, name }] as const] : []))));
}

/** A limit with what was bought on top. Unlimited stays unlimited, and no sum passes for it. */
export const raise = (limit: number, by: number) => (limit === UNLIMITED ? UNLIMITED : Math.min(limit + by, UNLIMITED - 1));
export const extraOf = (held: readonly HeldAddon[], key: string) => held.reduce((sum, { entitlement, amount, quantity }) => (entitlement === key ? sum + amount * quantity : sum), 0);
export function withAddons(entitlements: PlanEntitlements, held: readonly HeldAddon[]): PlanEntitlements {
  const total = { ...entitlements };
  for (const { entitlement } of held) total[entitlement] = raise(entitlements[entitlement] ?? 0, extraOf(held, entitlement));
  return total;
}
