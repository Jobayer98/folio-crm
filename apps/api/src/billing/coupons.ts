import { billingCouponPlans as couponPlans, billingCoupons as coupons, billingRedemptions as redemptions, subscriptions, type CouponDuration } from "@folio/database/schema/billing";
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { apiError, type Transaction } from "../platform/public.js";
import type { Plan } from "./plans.js";

/** What a coupon takes off: a percentage, or an amount in a currency. */
export interface CouponTerms {
  id: string;
  code: string;
  percent: number | null;
  amountMinor: number | null;
  currency: string | null;
  duration: CouponDuration;
  months: number | null;
}

/** A checkout with a coupon can be paid for this long. */
export const CHECKOUT_MINUTES = 60;
/** Its use of the coupon is held for longer, so that a payment in the last minute is known before the use is given back. */
const HOLD_MINUTES = 120;

const refused = (message: string) => apiError(409, "COUPON_NOT_AVAILABLE", "This coupon can't be used.", { couponCode: message });
/** The same words for a code that never existed, one that is switched off and one that starts later. */
const unknown = () => refused("This code isn't valid.");

/** Changes and uses of coupons follow one another, so that the last use is given once and no used coupon changes. */
export const couponsInOrder = (tx: Transaction) => tx.execute(sql`select pg_advisory_xact_lock(187411, 3)`);

const now = sql`statement_timestamp()`;
const today = sql`(statement_timestamp() at time zone 'UTC')::date`;

/** The coupon, if this workspace can use it for this plan now; else 409 that says why. */
export async function usableCoupon(tx: Transaction, workspaceId: string, code: string, plan: Pick<Plan, "code" | "currency">): Promise<CouponTerms> {
  const [found] = await tx
    .select({
      coupon: coupons,
      started: sql<boolean>`${coupons.validFrom} <= ${today}`,
      over: sql<boolean>`${coupons.validUntil} < ${today}`,
      fits: sql<boolean>`exists (select from ${couponPlans} where ${couponPlans.couponId} = ${coupons.id} and ${couponPlans.planCode} = ${plan.code})`,
      taken: sql<number>`billing_coupon_uses(${coupons.id})`,
      own: redemptions.state,
    })
    .from(coupons)
    .leftJoin(redemptions, and(eq(redemptions.couponId, coupons.id), eq(redemptions.workspaceId, workspaceId)))
    .where(eq(coupons.code, code));
  if (!found?.coupon.enabled || !found.started) throw unknown();
  const { coupon, over, fits, taken, own } = found;
  if (own === "REDEEMED") throw refused("This workspace has already used this code.");
  if (over) throw refused("This code has expired.");
  if (!fits || (coupon.currency !== null && coupon.currency !== plan.currency)) throw refused("This code isn't for this plan.");
  // A use that an earlier checkout of this workspace holds is its own.
  if (coupon.maxUses !== null && taken - (own === null ? 0 : 1) >= coupon.maxUses) throw refused("This code has been used up.");
  const { id, percent, amountMinor, currency, duration, months } = coupon;
  return { id, code, percent, amountMinor, currency, duration, months };
}

/** Holds a use for a checkout that is about to start (BR-OPS-026). */
export async function reserveCoupon(tx: Transaction, workspaceId: string, code: string, plan: Pick<Plan, "code" | "currency">): Promise<CouponTerms> {
  await couponsInOrder(tx);
  const coupon = await usableCoupon(tx, workspaceId, code, plan);
  const held = { planCode: plan.code, reservedUntil: sql`statement_timestamp() + make_interval(mins => ${HOLD_MINUTES})` };
  await tx
    .insert(redemptions)
    .values({ couponId: coupon.id, workspaceId, state: "RESERVED", ...held })
    .onConflictDoUpdate({ target: [redemptions.couponId, redemptions.workspaceId], set: held, setWhere: eq(redemptions.state, "RESERVED") });
  return coupon;
}

/** Gives back what the workspace's earlier checkouts hold. None of them may still be open. */
export const releaseReservations = (tx: Transaction, workspaceId: string) => tx.delete(redemptions).where(and(eq(redemptions.workspaceId, workspaceId), eq(redemptions.state, "RESERVED")));

/** Gives back what checkouts hold that ran out without a payment, as the provider's latest answer shows. */
export const releaseOverdue = (tx: Transaction, workspaceId: string) =>
  tx.delete(redemptions).where(and(eq(redemptions.workspaceId, workspaceId), eq(redemptions.state, "RESERVED"), sql`${redemptions.reservedUntil} < statement_timestamp()`));

/**
 * The provider gave the discount, so it counts, whatever was reserved. Returns the code when that is news, and null for
 * a coupon of another server on the same account.
 */
export async function redeemCoupon(tx: Transaction, workspaceId: string, couponId: string, planCode: string): Promise<string | null> {
  const [coupon] = await tx.select({ code: coupons.code }).from(coupons).where(eq(coupons.id, couponId));
  if (!coupon) return null;
  const [redeemed] = await tx
    .insert(redemptions)
    .values({ couponId, workspaceId, planCode, state: "REDEEMED", redeemedAt: now })
    .onConflictDoUpdate({ target: [redemptions.couponId, redemptions.workspaceId], set: { state: "REDEEMED", planCode, redeemedAt: now, reservedUntil: null }, setWhere: eq(redemptions.state, "RESERVED") })
    .returning({ id: redemptions.id });
  return redeemed ? coupon.code : null;
}

export const couponExists = async (tx: Transaction, id: string) => (await tx.select({ id: coupons.id }).from(coupons).where(eq(coupons.id, id))).length > 0;

/** What is left of an amount after a coupon. */
export const discounted = (minor: number, coupon: Pick<CouponTerms, "percent" | "amountMinor"> | null) =>
  coupon ? Math.max(0, Math.round((minor * (100 - (coupon.percent ?? 0))) / 100) - (coupon.amountMinor ?? 0)) : minor;

/** The discount that runs now, for the workspace's own page. */
export async function runningDiscount(tx: Transaction, workspaceId: string) {
  const [found] = await tx
    .select({ code: coupons.code, percent: coupons.percent, amountMinor: coupons.amountMinor, currency: coupons.currency, endsAt: subscriptions.discountEndsAt })
    .from(subscriptions)
    .innerJoin(coupons, eq(coupons.id, subscriptions.couponId))
    .where(and(eq(subscriptions.workspaceId, workspaceId), ne(subscriptions.state, "LOCKED"), or(isNull(subscriptions.discountEndsAt), sql`${subscriptions.discountEndsAt} > ${now}`)));
  return found ? { ...found, endsAt: found.endsAt?.toISOString() ?? null } : null;
}
