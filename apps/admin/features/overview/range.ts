import { datePresets } from "../../components/table/view";

const DAY_MS = 86_400_000;
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
/** 31 February parses as a day in March. */
const isDay = (value: string | null): value is string => value !== null && /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) && dayOf(Date.parse(value)) === value;
const DEFAULT = "30";

export interface OverviewRange {
  /** A number of days up to today, or "custom". */
  date: string;
  from: string;
  to: string;
  /** Why these days cannot be asked for. */
  problem?: string;
}

/** The days the address names, whole and in UTC. What makes no sense becomes the last 30 days. */
export function rangeFrom(query: URLSearchParams, now = Date.now()): OverviewRange {
  const [date, from, to] = [query.get("date"), query.get("from"), query.get("to")];
  const today = dayOf(now);
  if (date === "custom" && isDay(from) && isDay(to)) {
    const problem = from > to ? "The first day comes after the last one." : from > today ? "The first day is still to come." : from < "2000-01-01" ? "Choose days from 2000 on." : undefined;
    return { date, from, to, ...(problem && { problem }) };
  }
  const preset = datePresets.some(({ value }) => value === date) ? (date as string) : DEFAULT;
  return { date: preset, from: dayOf(now - (Number(preset) - 1) * DAY_MS), to: today };
}

/** The address of a range; the usual one needs none. */
export function rangeQuery({ date, from, to }: Pick<OverviewRange, "date" | "from" | "to">): string {
  if (date === DEFAULT) return "";
  return date === "custom" ? `?date=custom&from=${from}&to=${to}` : `?date=${date}`;
}
