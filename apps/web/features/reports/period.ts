import { isCalendarDay } from "@folio/contracts/analytics";
import { periodProblem } from "@folio/contracts/reports";

// Report periods as whole calendar days (YYYY-MM-DD), both included. "Today" is the workspace's, not the viewer's.

export const presets = {
  "this-month": "This month",
  "last-month": "Last month",
  "this-quarter": "This quarter",
  "last-quarter": "Last quarter",
  "this-year": "This year",
  "last-year": "Last year",
} as const;
export type Preset = keyof typeof presets;
export interface Period {
  preset: Preset | "custom";
  from: string;
  to: string;
}

const text = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);

/** A preset's first and last day, for the day it is in the workspace. */
export function presetPeriod(preset: Preset, today: string): Period {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  const quarter = month - (month % 3);
  // Day 0 of a month is the last day of the month before it; months below 0 fall in the year before.
  const span = (start: number, months: number): Period => ({ preset, from: text(year, start, 1), to: text(year, start + months, 0) });
  switch (preset) {
    case "this-month":
      return span(month, 1);
    case "last-month":
      return span(month - 1, 1);
    case "this-quarter":
      return span(quarter, 3);
    case "last-quarter":
      return span(quarter - 3, 3);
    case "this-year":
      return span(0, 12);
    case "last-year":
      return span(-12, 12);
  }
}

/** The period in an address; anything missing or unusable is this month. */
export function readPeriod(params: URLSearchParams, today: string): Period {
  const name = params.get("period");
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  if (name === "custom" && isCalendarDay(from) && isCalendarDay(to) && !periodProblem(from, to)) return { preset: "custom", from, to };
  return presetPeriod(name && Object.hasOwn(presets, name) ? (name as Preset) : "this-month", today);
}

const formatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "1 to 31 Dec 2026", "1 Oct to 31 Dec 2026", both dates whole across years, and one day alone. */
export function formatPeriod({ from, to }: { from: string; to: string }): string {
  const show = (day: string) => formatter.format(new Date(`${day}T00:00:00Z`));
  if (from === to) return show(to);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))} to ${show(to)}`;
  return `${from.slice(0, 4) === to.slice(0, 4) ? show(from).slice(0, -5) : show(from)} to ${show(to)}`;
}

/** "6.2 days", "14 days", "1 day": a decimal only where it says something. */
export const formatDays = (value: number) => unit(value, "day");
/** Hours in words: under two days in hours, longer in days. */
export function formatHours(hours: number): string {
  if (hours < 1) return "Under 1 hour";
  return hours < 48 ? unit(hours, "hour") : unit(hours / 24, "day");
}
function unit(value: number, name: string) {
  const shown = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${shown} ${name}${shown === 1 ? "" : "s"}`;
}

/** Minutes in words, such as a response time: "12 minutes", then hours and days as `formatHours`. */
export const formatMinutes = (minutes: number) => (minutes < 1 ? "Under 1 minute" : minutes < 60 ? unit(minutes, "minute") : formatHours(minutes / 60));

/** A share as "28.5%". */
export const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 1 });
