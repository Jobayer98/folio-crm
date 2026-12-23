import { targetPeriodPattern } from "@folio/contracts/sales-operations";

// A target's period: a calendar quarter ("2026-Q4") or month ("2026-12") of the workspace, from 2000 to 2099.

export type PeriodKind = "quarter" | "month";
const pad = (value: number) => String(value).padStart(2, "0");
const iso = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);

export const periodKind = (period: string): PeriodKind => (period[5] === "Q" ? "quarter" : "month");

/** Months from year 0 to the period's first month. */
const start = (period: string) => Number(period.slice(0, 4)) * 12 + (period[5] === "Q" ? (Number(period[6]) - 1) * 3 : Number(period.slice(5)) - 1);
function at(kind: PeriodKind, months: number): string {
  const year = Math.floor(months / 12);
  return kind === "quarter" ? `${year}-Q${Math.floor((months % 12) / 3) + 1}` : `${year}-${pad((months % 12) + 1)}`;
}

/** The quarter or month a day ("2026-12-23") is in. */
export const periodOfDay = (kind: PeriodKind, day: string) => at(kind, start(day.slice(0, 7)));

/** The period in an address; anything unusable is the current quarter. */
export const readTargetPeriod = (value: string | null, today: string) => (value && targetPeriodPattern.test(value) ? value : periodOfDay("quarter", today));

/** The period `by` steps later, or null outside the years targets are kept for. */
export function stepPeriod(period: string, by: number): string | null {
  const kind = periodKind(period);
  const next = at(kind, start(period) + by * (kind === "quarter" ? 3 : 1));
  return targetPeriodPattern.test(next) ? next : null;
}

/** First and last day. */
export function periodDays(period: string): { from: string; to: string } {
  const months = start(period);
  const year = Math.floor(months / 12);
  return { from: iso(year, months % 12, 1), to: iso(year, (months % 12) + (periodKind(period) === "quarter" ? 3 : 1), 0) };
}

/** The same time as another kind: the current period where it falls inside, else the first one. */
export function switchKind(period: string, kind: PeriodKind, today: string): string {
  const { from, to } = periodDays(period);
  return periodOfDay(kind, from <= today && today <= to ? today : from);
}

const monthYear = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
/** "Q4 2026" or "December 2026". */
export const periodLabel = (period: string) =>
  periodKind(period) === "quarter" ? `${period.slice(5)} ${period.slice(0, 4)}` : monthYear.format(new Date(`${period}-01T00:00:00Z`));

const dayMonthYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "1 Oct to 31 Dec 2026" or "1 to 31 Dec 2026". */
export function periodSpan(period: string): string {
  const { from, to } = periodDays(period);
  const show = (day: string) => dayMonthYear.format(new Date(`${day}T00:00:00Z`));
  return `${periodKind(period) === "month" ? "1" : show(from).slice(0, -5)} to ${show(to)}`;
}

/** Periods to set a target for: the one on screen, last quarter to a year ahead, and this month and the five after it. */
export function periodChoices(shown: string, today: string): { value: string; label: string }[] {
  const from = (kind: PeriodKind, first: number, last: number) =>
    Array.from({ length: last - first + 1 }, (_, i) => stepPeriod(periodOfDay(kind, today), first + i)).filter((one) => one !== null);
  const all = [...new Set([shown, ...from("quarter", -1, 4), ...from("month", 0, 5)])];
  const order = (one: string) => (periodKind(one) === "quarter" ? 0 : 100_000) + start(one);
  return all.sort((a, b) => order(a) - order(b)).map((value) => ({ value, label: periodLabel(value) }));
}
