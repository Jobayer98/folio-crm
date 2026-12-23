import type { TargetMetric } from "@folio/contracts/sales-operations";
import { formatMoney } from "../sales/public";
import { ApiFailure, failureMessage, failureReference } from "../tenancy/public";
import type { SalesTarget } from "./api";

export const metricLabel: Record<TargetMetric, string> = { WON_VALUE: "Won value", WON_COUNT: "Deals won" };

export const targetsPage = {
  title: "Targets",
  description: "What members and teams should win, and how far along they are. A won deal counts for whoever owns it now.",
  kinds: [
    { value: "quarter", label: "Quarter" },
    { value: "month", label: "Month" },
  ],
  columns: ["Who", "Target", "Won so far", "Progress"],
} as const;

/** "€90,000.00" or "12 deals". */
export function targetAmount(metric: TargetMetric, amount: string, currency: string): string {
  if (metric === "WON_VALUE") return formatMoney(amount, currency);
  return `${BigInt(amount).toLocaleString("en")} ${amount === "1" ? "deal" : "deals"}`;
}

/** An exact decimal string in hundredths. */
function hundredths(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(2, "0"));
}

export interface Progress {
  /** Rounded down, so 100 is shown only once the target is reached. */
  percent: string;
  /** Of the bar, 0 to 100. */
  fill: number;
  reached: boolean;
  /** "€6,100.00 to go", "Reached", or "€6,100.00 short" after the period. */
  rest: string;
}

export function targetProgress({ metric, amount, attained }: Pick<SalesTarget, "metric" | "amount" | "attained">, currency: string, over: boolean): Progress {
  const [goal, won] = [hundredths(amount), hundredths(attained)];
  const share = (won * 100n) / goal;
  const reached = won >= goal;
  const left = goal - won;
  const missing = metric === "WON_COUNT" ? String(left / 100n) : `${left / 100n}.${String(left % 100n).padStart(2, "0")}`;
  return {
    percent: won > 0n && share === 0n ? "Under 1%" : `${share.toLocaleString("en")}%`,
    fill: reached ? 100 : Number((won * 10_000n) / goal) / 100,
    reached,
    rest: reached ? "Reached" : `${targetAmount(metric, missing, currency)} ${over ? "short" : "to go"}`,
  };
}

const messages: Record<string, string> = {
  VERSION_CONFLICT: "Someone else changed this target, so nothing was saved. Close this window to see the latest version.",
  NOT_FOUND: "This target is no longer available. Close this window to see the latest list.",
  FORBIDDEN: "You can only set targets for the teams you manage and their members.",
};

/** A failed target command in words, with its reference; null without a failure. */
export function targetFailure(error: unknown): { message: string; requestId?: string | undefined; tone: "warning" | "danger" } | null {
  if (!error) return null;
  const refusal = error instanceof ApiFailure ? error : null;
  return {
    message: (refusal && messages[refusal.code]) ?? failureMessage(error),
    requestId: failureReference(error),
    tone: refusal && refusal.status < 500 ? "warning" : "danger",
  };
}
