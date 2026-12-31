import { billingPlanVersions, billingPlans, subscriptions, type PlanInterval, type PlanModule } from "@folio/database/schema/billing";
import { type SQL, type SQLWrapper, and, asc, desc, eq, or, sql } from "drizzle-orm";
import { type Availabilities, type ModuleKey, closedModules, moduleKeys, type Transaction } from "../platform/public.js";

type Version = typeof billingPlanVersions.$inferSelect;
/** One version of a plan as it is sold for one interval. */
export interface Plan extends Pick<Version, "name" | "description" | "modules" | "entitlements" | "sample" | "trialDays" | "pricesLive"> {
  code: string;
  versionId: string;
  number: number;
  currency: string;
  isDefault: boolean;
  /** Whether new subscriptions can have it: the plan is offered and this is its current version. */
  active: boolean;
  interval: PlanInterval;
  /** For one seat and one interval. */
  priceMinor: number;
  providerPriceId: string | null;
}
type Reader = Pick<Transaction, "select">;
interface Found {
  plan: Pick<typeof billingPlans.$inferSelect, "code" | "currency" | "isDefault" | "active">;
  version: Version;
}

const find = (tx: Reader, where: SQL | undefined): Promise<Found[]> =>
  tx
    .select({ plan: { code: billingPlans.code, currency: billingPlans.currency, isDefault: billingPlans.isDefault, active: billingPlans.active }, version: billingPlanVersions })
    .from(billingPlanVersions)
    .innerJoin(billingPlans, eq(billingPlans.code, billingPlanVersions.planCode))
    .where(where)
    // The current version of a plan first, then the newest: `PUBLISHED` comes before `SUPERSEDED`.
    .orderBy(asc(billingPlanVersions.state), desc(billingPlanVersions.number));

const priceOf = ({ monthlyMinor, yearlyMinor }: Version, interval: PlanInterval) => (interval === "YEAR" ? yearlyMinor : monthlyMinor);
const sold = (version: Version): PlanInterval[] => (["MONTH", "YEAR"] as const).filter((interval) => priceOf(version, interval) !== null);

function by({ plan, version }: Found, interval: PlanInterval): Plan {
  const { id, number, name, description, modules, entitlements, sample, trialDays, pricesLive, monthlyPriceId, yearlyPriceId } = version;
  return {
    ...plan, versionId: id, number, name, description, modules, entitlements, sample, trialDays, pricesLive, interval,
    active: plan.active && version.state === "PUBLISHED",
    priceMinor: priceOf(version, interval) ?? 0,
    providerPriceId: interval === "YEAR" ? yearlyPriceId : monthlyPriceId,
  };
}
/** By the month where the plan is sold that way, else by the year. */
const usual = (found: Found) => by(found, sold(found.version)[0] ?? "MONTH");

export async function planOf(tx: Reader, versionId: string, interval: PlanInterval): Promise<Plan> {
  const [found] = await find(tx, eq(billingPlanVersions.id, versionId));
  if (!found) throw new Error(`Unknown plan version: ${versionId}.`);
  return by(found, interval);
}

/** The version of a plan that is sold now, or was last. */
export async function currentPlan(tx: Reader, code: string, interval?: PlanInterval): Promise<Plan> {
  const [found] = await find(tx, and(eq(billingPlans.code, code), eq(billingPlanVersions.state, "PUBLISHED")));
  if (!found) throw new Error(`Unknown plan: ${code}.`);
  return interval ? by(found, interval) : usual(found);
}

export async function defaultPlan(tx: Reader): Promise<Plan> {
  const [found] = await find(tx, and(eq(billingPlans.isDefault, true), eq(billingPlanVersions.state, "PUBLISHED")));
  if (!found) throw new Error("Billing is on without a default plan. Run `pnpm billing:plans` first.");
  return usual(found);
}

/**
 * The modules in a workspace's plan; one that has no subscription yet is about to try the default plan. The CRM and the
 * console decide with this same expression who has a module.
 */
export const modulesHeld = (workspaceId: SQLWrapper): SQL<PlanModule[]> => sql<PlanModule[]>`coalesce(
  (select held.modules from ${subscriptions} bought join ${billingPlanVersions} held on held.id = bought.plan_version_id where bought.workspace_id = ${workspaceId}),
  (select usual.modules from ${billingPlans} offered join ${billingPlanVersions} usual on usual.plan_code = offered.code and usual.state = 'PUBLISHED' where offered.is_default))`;

/** What a workspace with these modules in its plan can use while the modules are available like this. */
export function openModules(included: readonly PlanModule[], available: Availabilities): ModuleKey[] {
  const closed = closedModules(available, included);
  return moduleKeys.filter((key) => !closed.has(key));
}
/** What a workspace can use now and no longer after a change between these plans (BR-BIL-015). */
export function lostModules(from: Pick<Plan, "modules">, to: Pick<Plan, "modules">, available: Availabilities): ModuleKey[] {
  const left = new Set(openModules(to.modules, available));
  return openModules(from.modules, available).filter((key) => !left.has(key));
}

/** The plans on offer with the modules of the version that is sold, by name. */
export async function modulesOnSale(tx: Reader): Promise<Array<{ code: string; name: string; modules: PlanModule[] }>> {
  return tx
    .select({ code: billingPlans.code, name: billingPlanVersions.name, modules: billingPlanVersions.modules })
    .from(billingPlans)
    .innerJoin(billingPlanVersions, and(eq(billingPlanVersions.planCode, billingPlans.code), eq(billingPlanVersions.state, "PUBLISHED")))
    .where(eq(billingPlans.active, true))
    .orderBy(asc(billingPlanVersions.name), asc(billingPlans.code));
}

/** Every way to buy a plan now, one entry for each interval, the cheapest seat first. */
export async function offeredPlans(tx: Reader): Promise<Plan[]> {
  const found = await find(tx, and(eq(billingPlans.active, true), eq(billingPlanVersions.state, "PUBLISHED")));
  const monthly = ({ interval, priceMinor }: Plan) => (interval === "YEAR" ? priceMinor / 12 : priceMinor);
  return found
    .map((each) => sold(each.version).map((interval) => by(each, interval)))
    .sort(([a], [b]) => (a && b ? monthly(a) - monthly(b) || (a.code < b.code ? -1 : 1) : 0))
    .flat();
}

/** What the provider's price stands for. If several versions share it, `versionId` comes first. */
export async function planByPrice(tx: Reader, priceId: string, versionId: string | null): Promise<Plan | null> {
  const all = await find(tx, or(eq(billingPlanVersions.monthlyPriceId, priceId), eq(billingPlanVersions.yearlyPriceId, priceId)));
  const found = all.find(({ version }) => version.id === versionId) ?? all[0];
  return found ? by(found, found.version.yearlyPriceId === priceId ? "YEAR" : "MONTH") : null;
}

export const hasSamplesOnOffer = async (tx: Reader): Promise<boolean> =>
  (await find(tx, and(eq(billingPlans.active, true), eq(billingPlanVersions.state, "PUBLISHED"), eq(billingPlanVersions.sample, true)))).length > 0;
