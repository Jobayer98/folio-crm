import type { OperatorOverviewRange } from "@folio/contracts/operator-console";
import { apiError } from "../platform/public.js";

export const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 30;
const MONTHS = 12;

export const dayOf = (time: number | Date) => new Date(time).toISOString().slice(0, 10);

/** Whole days in UTC, and as many before them to compare with. */
export function rangeOf({ from, to }: OperatorOverviewRange, now = new Date()) {
  const today = dayOf(now);
  const last = to && to < today ? to : today;
  const end = Date.parse(last) + DAY_MS;
  const start = from ? Date.parse(from) : end - DEFAULT_DAYS * DAY_MS;
  if (start >= end) throw apiError(400, "INVALID_INPUT", "Check the dates.", { from: `Choose a start up to today, ${today} in UTC.` });
  return { from: dayOf(start), to: last, days: (end - start) / DAY_MS, start, end, before: start - (end - start), current: last === today };
}
export type Range = ReturnType<typeof rangeOf>;

/** The first days of this month and of the eleven before it, oldest first. */
export function monthsUntil(now: Date): number[] {
  return Array.from({ length: MONTHS }, (_, index) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - MONTHS + 1 + index, 1));
}

/** An amount in whole units of its currency, for a spreadsheet. */
export const major = (minor: number | null, currency: string) => (minor === null ? null : minor / 10 ** (new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2));
