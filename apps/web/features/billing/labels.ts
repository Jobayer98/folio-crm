import { UNLIMITED } from "@folio/contracts/billing";
import type { Billing, BillingAddon, BillingInvoice, BillingPlan } from "./api";

type State = Billing["state"];
type Tone = "neutral" | "info" | "warning" | "success" | "danger";

export const stateBadge: Record<State, { label: string; tone: Tone }> = {
  TRIALING: { label: "Trial", tone: "info" },
  ACTIVE: { label: "Active", tone: "success" },
  PAST_DUE: { label: "Past due", tone: "warning" },
  CANCELING: { label: "Canceled", tone: "warning" },
  PAUSED: { label: "Paused", tone: "neutral" },
  LOCKED: { label: "Read-only", tone: "danger" },
};

export const invoiceBadge: Record<BillingInvoice["status"], { label: string; tone: Tone }> = {
  PAID: { label: "Paid", tone: "success" },
  OPEN: { label: "Open", tone: "warning" },
  UNCOLLECTIBLE: { label: "Not paid", tone: "danger" },
  VOID: { label: "Void", tone: "neutral" },
};

/** An amount in the currency's smallest unit, such as 2900 USD as "$29.00" and 2900 JPY as "¥2,900". */
export function formatMinor(minor: number, currency: string) {
  const format = new Intl.NumberFormat(undefined, { style: "currency", currency });
  return format.format(minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

export const interval = (plan: Pick<BillingPlan, "interval">) => (plan.interval === "YEAR" ? "a year" : "a month");
export const seatPrice = (plan: BillingPlan) => `${formatMinor(plan.priceMinor, plan.currency)} per seat ${interval(plan)}`;

export const listed = (names: readonly string[]) => new Intl.ListFormat("en-GB").format(names);

const number = new Intl.NumberFormat("en-GB");
export const count = (value: number) => (value === UNLIMITED ? "Unlimited" : number.format(value));

const gains: Record<BillingAddon["entitlement"], (amount: number) => string> = {
  seats: (amount) => (amount === 1 ? "1 more seat" : `${count(amount)} more seats`),
  storage_bytes: (amount) => `${number.format(Math.round((amount / 1024 ** 3) * 10) / 10)} GB more storage`,
  campaign_emails_month: (amount) => `${count(amount)} more campaign emails a month`,
  whatsapp_conversations_month: (amount) => `${count(amount)} more WhatsApp conversations a month`,
  ai_credits_month: (amount) => `${count(amount)} more AI credits a month`,
  sites: (amount) => (amount === 1 ? "1 more site" : `${count(amount)} more sites`),
  automation_rules: (amount) => (amount === 1 ? "1 more active automation rule" : `${count(amount)} more active automation rules`),
  automation_runs_hour: (amount) => `${count(amount)} more automation runs an hour`,
  api_keys: (amount) => (amount === 1 ? "1 more API key" : `${count(amount)} more API keys`),
};
/** What an add-on brings, such as "5 more seats". */
export const gain = ({ entitlement, amount }: Pick<BillingAddon, "entitlement" | "amount">, quantity = 1) => gains[entitlement](amount * quantity);

export const discountText = ({ percent, amountMinor, currency }: NonNullable<Billing["discount"]>) =>
  percent !== null ? `${percent}% off` : amountMinor !== null && currency ? `${formatMinor(amountMinor, currency)} off each invoice` : "Discount";

export const meterLabel: Record<Billing["meters"][number]["key"], string> = {
  campaign_emails_month: "Campaign emails",
  whatsapp_conversations_month: "WhatsApp conversations",
  ai_credits_month: "AI credits",
};

/** What a plan includes besides seats and the monthly meters. A key without a line here has no feature people can use. */
const included: ReadonlyArray<readonly [key: string, label: string, text: (value: number) => string]> = [
  ["automation_rules", "Active automation rules", count],
  ["automation_runs_hour", "Automation runs an hour", count],
  ["automation_history_days", "Automation history", (days) => `${count(days)} days`],
  ["api_keys", "API keys", count],
];
export const includedIn = (plan: BillingPlan) =>
  included.flatMap(([key, label, text]) => {
    const value = plan.entitlements[key];
    return value === undefined ? [] : [{ label, value: text(value) }];
  });
