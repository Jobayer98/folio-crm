import { billingCouponPlans as couponPlans, billingCoupons as coupons, billingPlans as plans, type CouponDuration, type CouponKind } from "@folio/database/schema/billing";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { apiError, notFound, type Transaction } from "../platform/public.js";
import { couponsInOrder } from "./coupons.js";

// Everything here runs in a unit of work of the console's own role: the CRM's role cannot write coupons.

export interface CouponFields {
  code: string;
  name: string;
  kind: CouponKind;
  percent: number | null;
  amountMinor: number | null;
  duration: CouponDuration;
  months: number | null;
  validFrom: string;
  validUntil: string;
  maxUses: number | null;
  planCodes: readonly string[];
}
export type CouponRow = typeof coupons.$inferSelect;
/** What stays as it is once someone used the coupon. */
const fixed = ["code", "kind", "percent", "amountMinor", "duration", "months"] as const;

const conflict = () => apiError(409, "VERSION_CONFLICT", "This coupon was changed meanwhile. Check the current state and try again.");
const invalidPlans = (message: string) => apiError(400, "INVALID_INPUT", "Check the details and try again.", { planCodes: message });

export async function couponRow(tx: Transaction, id: string): Promise<CouponRow> {
  const [row] = await tx.select().from(coupons).where(eq(coupons.id, id));
  if (!row) throw notFound();
  return row;
}
export const couponPlanCodes = async (tx: Transaction, id: string): Promise<string[]> =>
  (await tx.select({ code: couponPlans.planCode }).from(couponPlans).where(eq(couponPlans.couponId, id)).orderBy(asc(couponPlans.planCode))).map(({ code }) => code);

async function assertCodeFree(tx: Transaction, code: string, id: string | null) {
  const taken = await tx.select({ id: coupons.id }).from(coupons).where(and(eq(coupons.code, code), id === null ? undefined : ne(coupons.id, id)));
  if (taken.length > 0) throw apiError(409, "CODE_TAKEN", "Another coupon already uses this code.", { code: "Another coupon already uses this code." });
}

/** The plans must be on sale, apart from those the coupon had before. Returns the currency of a fixed amount. */
async function checkPlans(tx: Transaction, { planCodes, kind }: CouponFields, before: readonly string[], currency: string | null): Promise<string | null> {
  const found = await tx.select({ code: plans.code, currency: plans.currency, active: plans.active }).from(plans).where(inArray(plans.code, [...planCodes]));
  if (planCodes.some((code) => !found.some((plan) => plan.code === code && (plan.active || before.includes(code))))) throw invalidPlans("Choose plans that are on sale.");
  if (kind === "PERCENT") return null;
  const currencies = [...new Set([...(currency ? [currency] : []), ...found.map((plan) => plan.currency)])];
  if (currencies.length !== 1 || !currencies[0]) throw invalidPlans("A fixed amount needs plans that are sold in one currency.");
  return currencies[0];
}

const contentsOf = ({ planCodes: _codes, ...fields }: CouponFields) => fields;
const setPlans = (tx: Transaction, couponId: string, codes: readonly string[]) => tx.insert(couponPlans).values(codes.map((planCode) => ({ couponId, planCode })));

export async function createCoupon(tx: Transaction, fields: CouponFields, operatorId: string): Promise<CouponRow> {
  await couponsInOrder(tx);
  await assertCodeFree(tx, fields.code, null);
  const currency = await checkPlans(tx, fields, [], null);
  const [row] = await tx.insert(coupons).values({ ...contentsOf(fields), currency, createdBy: operatorId }).returning();
  if (!row) throw new Error("The coupon was not written.");
  await setPlans(tx, row.id, fields.planCodes);
  return row;
}

async function open(tx: Transaction, id: string, version: number) {
  await couponsInOrder(tx);
  const row = await couponRow(tx, id);
  if (row.version !== version) throw conflict();
  return row;
}
const touch = (tx: Transaction, row: CouponRow, change: Partial<CouponRow>) => tx.update(coupons).set({ ...change, version: row.version + 1, updatedAt: sql`statement_timestamp()` }).where(eq(coupons.id, row.id));

/** BR-OPS-026: once a business used it, code and discount stay, and the limit cannot go below the uses. */
export async function updateCoupon(tx: Transaction, id: string, version: number, fields: CouponFields): Promise<{ before: CouponRow; plansBefore: string[] }> {
  const before = await open(tx, id, version);
  const plansBefore = await couponPlanCodes(tx, id);
  const { rows } = await tx.execute<{ uses: number }>(sql`select billing_coupon_uses(${id}) as uses`);
  const uses = rows[0]?.uses ?? 0;
  if (uses > 0) {
    const changed = fixed.filter((field) => fields[field] !== before[field]);
    if (changed.length > 0) {
      throw apiError(409, "COUPON_USED", "This coupon was used, so its code and discount can't change any more.", Object.fromEntries(changed.map((field) => [field, "Can't change after the first use."])));
    }
    if (fields.maxUses !== null && fields.maxUses < uses) {
      throw apiError(409, "LIMIT_BELOW_USES", "The limit can't be below the uses so far.", { maxUses: `${uses} ${uses === 1 ? "use is" : "uses are"} taken. Enter at least that many.` });
    }
  }
  await assertCodeFree(tx, fields.code, id);
  const currency = await checkPlans(tx, fields, plansBefore, uses > 0 ? before.currency : null);
  await touch(tx, before, { ...contentsOf(fields), currency });
  await tx.delete(couponPlans).where(eq(couponPlans.couponId, id));
  await setPlans(tx, id, fields.planCodes);
  return { before, plansBefore };
}

/** Switched off, nobody can start to use it. Discounts already given stay. */
export async function setCouponEnabled(tx: Transaction, id: string, version: number, enabled: boolean): Promise<CouponRow> {
  const row = await open(tx, id, version);
  if (row.enabled === enabled) throw conflict();
  await touch(tx, row, { enabled });
  return row;
}
