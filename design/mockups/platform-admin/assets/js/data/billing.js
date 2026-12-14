/**
 * Subscriptions, invoices, payments, refunds and coupons, generated from each business's
 * specification so amounts, statuses and dates agree everywhere.
 * Subscription status, payment status and business status are three separate things.
 */
import { addDays, addMonths, DEMO_NOW } from "../utils/format.js";
import { ADDONS } from "./catalog.js";
import { createRandom } from "./random.js";

export const COUPONS = [
  { id: "cpn_launch25", code: "LAUNCH25", name: "Launch offer", type: "percent", value: 25, duration: "repeating", months: 3, validFrom: "2026-01-01", validTo: "2026-12-31", maxRedemptions: 100, plans: ["plan_growth", "plan_scale"], status: "active", createdAt: "2025-12-18T10:00:00Z" },
  { id: "cpn_welcome20", code: "WELCOME20", name: "First invoice credit", type: "fixed", value: 20, duration: "once", months: null, validFrom: "2026-02-01", validTo: "2027-01-31", maxRedemptions: 200, plans: ["plan_starter"], status: "active", createdAt: "2026-01-28T09:30:00Z" },
  { id: "cpn_annual10", code: "ANNUAL10", name: "Annual commitment", type: "percent", value: 10, duration: "forever", months: null, validFrom: "2025-01-06", validTo: "2027-12-31", maxRedemptions: null, plans: ["plan_growth", "plan_scale", "plan_enterprise"], status: "active", createdAt: "2025-01-06T12:00:00Z" },
  { id: "cpn_agency50", code: "AGENCY50", name: "Agency partner discount", type: "fixed", value: 50, duration: "forever", months: null, validFrom: "2025-05-01", validTo: "2027-05-01", maxRedemptions: 10, plans: ["plan_scale"], status: "active", createdAt: "2025-04-29T15:00:00Z" },
  { id: "cpn_spring26", code: "SPRING26", name: "Spring campaign", type: "percent", value: 30, duration: "once", months: null, validFrom: "2026-03-01", validTo: "2026-04-30", maxRedemptions: 50, plans: ["plan_starter", "plan_growth"], status: "active", createdAt: "2026-02-20T11:00:00Z" },
  { id: "cpn_partner15", code: "PARTNER15", name: "Reseller trial (paused)", type: "percent", value: 15, duration: "repeating", months: 12, validFrom: "2026-06-01", validTo: "2027-06-01", maxRedemptions: 25, plans: ["plan_growth"], status: "disabled", createdAt: "2026-05-30T08:00:00Z" },
  { id: "cpn_newyear27", code: "NEWYEAR27", name: "New year offer", type: "percent", value: 20, duration: "repeating", months: 2, validFrom: "2027-01-01", validTo: "2027-01-31", maxRedemptions: 150, plans: ["plan_starter", "plan_growth", "plan_scale"], status: "active", createdAt: "2026-12-09T16:20:00Z" },
];

export const intervalMonths = (interval) => (interval === "annual" ? 12 : 1);

/** List price of one billing period, add-ons included, before any coupon. */
export function periodPrice(plans, sub) {
  const version = plans.find((p) => p.id === sub.planId).versions.find((v) => v.version === sub.planVersion);
  const base = version.pricing[sub.interval];
  const addons = (sub.addons ?? []).reduce((total, id) => total + ADDONS.find((a) => a.id === id).monthly, 0);
  return base + addons * intervalMonths(sub.interval);
}

/** Discount on the period that starts `monthsSinceStart` months after the first paid period. */
export function discountFor(coupon, price, monthsSinceStart) {
  if (!coupon) return 0;
  if (coupon.duration === "once" && monthsSinceStart > 0) return 0;
  if (coupon.duration === "repeating" && monthsSinceStart >= coupon.months) return 0;
  return Math.min(price, coupon.type === "percent" ? Math.round(price * coupon.value) / 100 : coupon.value);
}

const CARDS = ["Visa •••• 4242", "Mastercard •••• 5454", "Visa •••• 1881", "Amex •••• 0005", "Mastercard •••• 8210"];
const DECLINES = ["Card declined: insufficient funds", "Card expired", "Card declined by issuer", "Authentication required by the issuer"];

export function seedBilling(specs, plans) {
  const rnd = createRandom(77031);
  const subscriptions = [];
  const invoices = [];
  const transactions = [];
  let invoiceSeq = 1000;

  const addTransaction = (invoice, sub, status, at, method, provider, failureReason = null) => {
    transactions.push({
      id: `txn_${String(transactions.length + 1).padStart(5, "0")}`, invoiceId: invoice.id, businessId: sub.businessId,
      amount: invoice.amount, status, at, method, provider, failureReason, refundedAmount: 0,
      providerRef: provider === "Stripe" ? `pi_${(rnd.int(1e8, 9e8)).toString(36)}${rnd.int(100, 999)}` : `BT-${rnd.int(10000, 99999)}`,
    });
  };

  specs.forEach((spec, index) => {
    const plan = plans.find((p) => p.id === spec.plan);
    const version = plan.versions.find((v) => v.version === spec.planVersion);
    const step = intervalMonths(spec.interval);
    const trialEndsAt = addDays(spec.registeredAt, version.trialDays);
    const sub = {
      id: `sub_${spec.businessId.slice(4)}`, businessId: spec.businessId, planId: spec.plan, planVersion: spec.planVersion,
      interval: spec.interval, status: spec.status, createdAt: spec.registeredAt, trialEndsAt,
      paidStartAt: null, currentPeriodStart: spec.registeredAt, currentPeriodEnd: trialEndsAt,
      cancelAtPeriodEnd: Boolean(spec.cancelAtPeriodEnd), endedAt: null, addons: spec.addons ?? [], couponCode: spec.coupon ?? null,
      events: [],
    };
    const event = (at, type, detail, actor = "System") => sub.events.push({ at, type, detail, actor });
    event(spec.registeredAt, "Subscription created", `${plan.name} v${spec.planVersion}, ${spec.interval}`, "Business owner");
    event(spec.registeredAt, "Trial started", `${version.trialDays}-day trial`);

    const converted = spec.status !== "trialing" && spec.status !== "expired";
    if (spec.status === "expired") {
      sub.endedAt = trialEndsAt;
      event(trialEndsAt, "Trial expired", "No payment method was added");
    }

    if (converted) {
      sub.paidStartAt = trialEndsAt;
      event(trialEndsAt, "Became active", "Trial converted to a paid subscription");
      const coupon = COUPONS.find((c) => c.code === sub.couponCode);
      if (coupon) event(trialEndsAt, "Coupon applied", coupon.code);

      const stopAt = spec.endedAt ? new Date(`${spec.endedAt}T00:00:00Z`) : DEMO_NOW;
      const starts = [];
      for (let i = 0; ; i += 1) {
        const start = addMonths(trialEndsAt, i * step);
        if (new Date(start) > stopAt) break;
        starts.push({ start, months: i * step });
      }
      const bank = Boolean(spec.bank);
      const method = bank ? "Bank transfer" : CARDS[index % CARDS.length];
      const provider = bank ? "Bank transfer" : "Stripe";

      starts.forEach(({ start, months }, i) => {
        const price = periodPrice(plans, sub);
        const discount = discountFor(coupon, price, months);
        invoiceSeq += 1;
        const invoice = {
          id: `inv_${invoiceSeq}`, number: `FA-${invoiceSeq}`, businessId: sub.businessId, subscriptionId: sub.id,
          issuedAt: start, dueAt: addDays(start, bank ? 30 : 0), periodStart: start, periodEnd: addMonths(start, step),
          subtotal: price, discount, amount: price - discount, status: "paid",
          description: `${plan.name} v${sub.planVersion} (${sub.interval})`,
        };
        invoices.push(invoice);
        const last = i === starts.length - 1;
        if (spec.status === "past_due" && last) {
          invoice.status = "open";
          const reason = DECLINES[index % DECLINES.length];
          addTransaction(invoice, sub, "failed", start, method, provider, reason);
          addTransaction(invoice, sub, "failed", addDays(start, 3) > DEMO_NOW.toISOString() ? start : addDays(start, 3), method, provider, reason);
          event(start, "Payment failed", reason);
          event(start, "Became past due", `Invoice ${invoice.number} unpaid`);
        } else {
          if (rnd.chance(0.04)) addTransaction(invoice, sub, "failed", start, method, provider, rnd.pick(DECLINES));
          addTransaction(invoice, sub, "succeeded", start, method, provider);
        }
      });

      const lastStart = starts.at(-1)?.start ?? trialEndsAt;
      sub.currentPeriodStart = lastStart;
      sub.currentPeriodEnd = addMonths(lastStart, step);

      if (spec.status === "canceled") {
        sub.endedAt = `${spec.endedAt}T12:00:00Z`;
        event(addDays(sub.endedAt, -12), "Cancellation scheduled", "Cancel at period end", "Business owner");
        event(sub.endedAt, "Canceled", "Period ended");
      }
      if (spec.status === "paused") {
        sub.endedAt = `${spec.endedAt}T12:00:00Z`;
        event(sub.endedAt, "Paused", "Seasonal pause requested in ticket TK-1031", "Devon Ashby");
      }
      if (sub.cancelAtPeriodEnd) event("2026-12-06T16:11:00Z", "Cancellation scheduled", "Cancel at period end", "Business owner");
    }
    subscriptions.push(sub);
  });

  return { subscriptions, invoices, transactions, refunds: seedRefunds(invoices, transactions), coupons: structuredClone(COUPONS) };
}

function seedRefunds(invoices, transactions) {
  const refunds = [];
  const refund = (businessId, back, fraction, reason, by) => {
    const paid = transactions.filter((t) => t.businessId === businessId && t.status === "succeeded");
    const txn = paid.at(-1 - back);
    if (!txn) return;
    const amount = Math.round(txn.amount * fraction * 100) / 100;
    txn.refundedAmount = amount;
    txn.status = fraction === 1 ? "refunded" : "partially_refunded";
    const invoice = invoices.find((i) => i.id === txn.invoiceId);
    refunds.push({ id: `ref_${String(refunds.length + 1).padStart(4, "0")}`, transactionId: txn.id, invoiceId: invoice.id, businessId, amount, reason, by, at: addDays(txn.at, 2), status: "completed" });
  };
  refund("biz_brightlane", 2, 0.25, "Service credit for the 14 October delivery delay", "adm_lena");
  refund("biz_blue", 1, 1, "Charged twice after a plan change", "adm_lena");
  refund("biz_keystone", 3, 0.5, "Unused add-on refunded", "adm_noor");
  refund("biz_juniper", 4, 1, "Customer canceled within the refund window", "adm_lena");
  return refunds.sort((a, b) => b.at.localeCompare(a.at));
}
