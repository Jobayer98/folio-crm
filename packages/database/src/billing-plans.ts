import { entitlementKeys, planIntervals, type PlanEntitlements, type PlanInterval } from "./schema/billing.js";

export interface PlanRow {
  code: string;
  name: string;
  interval: PlanInterval;
  priceMinor: number;
  currency: string;
  entitlements: PlanEntitlements;
  isDefault: boolean;
  sample: boolean;
  providerPriceId: string | null;
}

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const whole = (value: unknown, min: number, max: number): value is number => Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
/** The shortest run history a plan may give: the database keeps every run for as long. */
const MIN_HISTORY_DAYS = 30;

/**
 * The plans of a plan file (BR-BIL-001, BR-BIL-002), or an error that names the first mistake. An entitlement that is
 * not on the closed list is a mistake: a misspelled limit would otherwise switch a feature off without a word.
 */
export function readPlanFile(file: unknown): PlanRow[] {
  if (!object(file) || typeof file.sample !== "boolean" || !Array.isArray(file.plans)) throw new Error('The plan file needs "sample" (true or false) and "plans" (a list).');
  only(file, ["sample", "plans"], "The plan file");
  const { sample } = file;
  const plans = file.plans.map((plan: unknown, index): PlanRow => {
    const at = `Plan ${index + 1}`;
    if (!object(plan)) throw new Error(`${at} must be an object.`);
    only(plan, ["code", "name", "interval", "priceMinor", "currency", "default", "entitlements", "providerPriceId"], at);
    const { code, name, interval, priceMinor, currency, entitlements, providerPriceId = null } = plan;
    if (typeof code !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(code)) throw new Error(`${at}: "code" must be lowercase letters, digits and hyphens.`);
    if (typeof name !== "string" || name.trim() !== name || name.length < 1 || name.length > 60) throw new Error(`${code}: "name" must have 1 to 60 characters.`);
    if (!planIntervals.includes(interval as PlanInterval)) throw new Error(`${code}: "interval" must be MONTH or YEAR.`);
    if (!whole(priceMinor, 0, 2_147_483_647)) throw new Error(`${code}: "priceMinor" must be a whole number of minor units.`);
    if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) throw new Error(`${code}: "currency" must be a three-letter code.`);
    if (plan.default !== undefined && typeof plan.default !== "boolean") throw new Error(`${code}: "default" must be true or false.`);
    if (providerPriceId !== null && (typeof providerPriceId !== "string" || !/^price_[A-Za-z0-9]{1,90}$/.test(providerPriceId))) throw new Error(`${code}: "providerPriceId" must be a Stripe price ID, such as price_123.`);
    if (!object(entitlements)) throw new Error(`${code}: "entitlements" must be an object.`);
    only(entitlements, entitlementKeys, `${code}: "entitlements"`);
    for (const [key, value] of Object.entries(entitlements)) {
      if (!whole(value, 0, Number.MAX_SAFE_INTEGER)) throw new Error(`${code}: "${key}" must be a whole number, 0 or more.`);
    }
    const limits = entitlements as PlanEntitlements;
    if (!whole(limits.seats, 1, 100_000)) throw new Error(`${code}: "seats" must be 1 to 100000.`);
    if (limits.automation_history_days !== undefined && !whole(limits.automation_history_days, MIN_HISTORY_DAYS, 3650)) {
      throw new Error(`${code}: "automation_history_days" must be ${MIN_HISTORY_DAYS} to 3650.`);
    }
    return { code, name, interval: interval as PlanInterval, priceMinor, currency, entitlements: limits, isDefault: plan.default === true, sample: sample as boolean, providerPriceId };
  });
  if (new Set(plans.map(({ code }) => code)).size !== plans.length) throw new Error("Two plans have the same code.");
  const prices = plans.flatMap(({ providerPriceId }) => providerPriceId ?? []);
  if (new Set(prices).size !== prices.length) throw new Error("Two plans have the same \"providerPriceId\".");
  if (plans.filter(({ isDefault }) => isDefault).length !== 1) throw new Error("Exactly one plan must be the default.");
  return plans;
}

function only(value: Record<string, unknown>, known: readonly string[], where: string) {
  const unknown = Object.keys(value).find((key) => !known.includes(key));
  if (unknown !== undefined) throw new Error(`${where} has an unknown key: ${unknown}.`);
}
