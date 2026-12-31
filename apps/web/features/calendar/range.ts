// The calendar's days and where things lie on them. Days are `YYYY-MM-DD` and times `YYYY-MM-DDTHH:mm`, both read on one
// zone's wall clock, so nothing here depends on the browser's zone or on a clock change.

export const calendarViews = ["day", "week", "month"] as const;
export type CalendarView = (typeof calendarViews)[number];

const DAY_MS = 24 * 60 * 60 * 1000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (day: string, days: number) => dayOf(utc(day) + days * DAY_MS);
/** 1 is Monday, 7 Sunday. */
export const weekdayOf = (day: string) => ((new Date(utc(day)).getUTCDay() + 6) % 7) + 1;

export const readView = (value: string | null): CalendarView => calendarViews.find((view) => view === value) ?? "week";

/** The day in the address, or `today` when it is none. The API takes no meeting before 2000. */
export function readDay(value: string | null, today: string): string {
  if (!value || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return today;
  const ms = utc(value);
  return Number.isFinite(ms) && dayOf(ms) === value ? value : today;
}

/** The days a view shows, Monday first. A month shows whole weeks, so also the ends of the months beside it. */
export function daysOf(view: CalendarView, day: string): string[] {
  if (view === "day") return [day];
  const monday = (one: string) => addDays(one, 1 - weekdayOf(one));
  if (view === "week") return Array.from({ length: 7 }, (_, place) => addDays(monday(day), place));
  const first = monday(`${day.slice(0, 7)}-01`);
  const last = lastOfMonth(day);
  const days: string[] = [];
  for (let one = first; one <= last || days.length % 7 !== 0; one = addDays(one, 1)) days.push(one);
  return days;
}

function lastOfMonth(day: string) {
  const [year, month] = day.split("-").map(Number) as [number, number];
  // Day 0 is the last day of the month before.
  return dayOf(Date.UTC(year, month, 0));
}

/** The same place one view earlier or later. A month keeps the day, or takes its last one. */
export function step(view: CalendarView, day: string, direction: 1 | -1): string {
  if (view !== "month") return addDays(day, direction * (view === "week" ? 7 : 1));
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const first = dayOf(Date.UTC(year, month - 1 + direction, 1));
  const last = lastOfMonth(first);
  return `${first.slice(0, 7)}-${String(Math.min(date, Number(last.slice(8)))).padStart(2, "0")}`;
}

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options });
  return (day: string) => formatter.format(new Date(utc(day))).replace(",", "");
};
export const longDay = format({ weekday: "long", day: "numeric", month: "long" });
export const shortDay = format({ weekday: "short", day: "numeric" });
const fullDay = format({ weekday: "short", day: "numeric", month: "long", year: "numeric" });
const dayMonthYear = format({ day: "numeric", month: "long", year: "numeric" });
const dayMonth = format({ day: "numeric", month: "long" });
const monthYear = format({ month: "long", year: "numeric" });

/** "14 to 20 December 2026", without repeating a month or year both ends share. */
export function rangeTitle(view: CalendarView, day: string): string {
  if (view === "day") return fullDay(day);
  if (view === "month") return monthYear(day);
  const days = daysOf("week", day);
  const [first, last] = [days[0] ?? day, days[6] ?? day];
  if (first.slice(0, 7) === last.slice(0, 7)) return `${Number(first.slice(8))} to ${dayMonthYear(last)}`;
  return `${first.slice(0, 4) === last.slice(0, 4) ? dayMonth(first) : dayMonthYear(first)} to ${dayMonthYear(last)}`;
}

const minutesOf = (wall: string) => Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16));

export interface Stretch {
  start: number;
  end: number;
}

/** The minutes of `day` that a meeting takes, or null. One that ends at midnight takes none of the next day. */
export function stretchOn(day: string, startWall: string, endWall: string): Stretch | null {
  const [startDay, endDay] = [startWall.slice(0, 10), endWall.slice(0, 10)];
  if (startDay > day || endDay < day) return null;
  const start = startDay < day ? 0 : minutesOf(startWall);
  const end = endDay > day ? 24 * 60 : minutesOf(endWall);
  if (startDay < day && end === 0) return null;
  // When clocks go back during a meeting, its end can read earlier than its start.
  return { start, end: Math.max(start, end) };
}

/** A block is drawn at least this many minutes high, so its first line can be read. */
export const minBlockMinutes = 30;

/** Blocks that overlap stand side by side: each gets its column and how many columns there are at that time. */
export function lanes<T extends Stretch>(blocks: readonly T[]): Array<T & { lane: number; lanes: number }> {
  const drawnEnd = (block: Stretch) => Math.max(block.end, block.start + minBlockMinutes);
  const sorted = [...blocks].sort((a, b) => a.start - b.start || drawnEnd(b) - drawnEnd(a));
  const placed: Array<T & { lane: number; lanes: number }> = [];
  let group: Array<T & { lane: number; lanes: number }> = [];
  let ends: number[] = [];
  const close = () => {
    for (const block of group) block.lanes = ends.length;
    group = [];
    ends = [];
  };
  for (const block of sorted) {
    if (ends.length > 0 && ends.every((end) => end <= block.start)) close();
    let lane = ends.findIndex((end) => end <= block.start);
    if (lane === -1) lane = ends.length;
    ends[lane] = drawnEnd(block);
    const entry = { ...block, lane, lanes: 1 };
    group.push(entry);
    placed.push(entry);
  }
  close();
  return placed;
}

/** The hours drawn: the working day, and as much more as the meetings need. */
export function hoursShown(blocks: readonly Stretch[]): { from: number; to: number } {
  const from = Math.min(8, ...blocks.map((block) => Math.floor(block.start / 60)));
  const to = Math.max(18, ...blocks.map((block) => Math.ceil(Math.max(block.end, block.start + minBlockMinutes) / 60)));
  return { from, to: Math.min(24, to) };
}

/** Where a new meeting starts out: the next full hour today, else 9:00 on the day shown. */
export function suggestedStart(day: string, nowWall: string): { date: string; time: string } {
  const today = nowWall.slice(0, 10);
  if (day > today) return { date: day, time: "09:00" };
  const hour = Number(nowWall.slice(11, 13)) + 1;
  return hour > 23 ? { date: addDays(today, 1), time: "09:00" } : { date: today, time: `${String(hour).padStart(2, "0")}:00` };
}

export function addMinutes(time: string, minutes: number): string {
  const total = (Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** The end as a time on the clock: one that is not after the start is on the next day. */
export const endWall = (date: string, start: string, end: string) => `${end > start ? date : addDays(date, 1)}T${end}`;

/** What the meeting form says of the time. */
export interface TimeFields {
  date: string;
  start: string;
  end: string;
  timeZone: string;
}
/**
 * Whether someone changed the time in the form. Read back from the clock, an untouched time can be another instant: the
 * form shows no seconds, and an hour that clocks repeat has two.
 */
export const timeEdited = (before: TimeFields, after: TimeFields) => (["date", "start", "end", "timeZone"] as const).some((field) => before[field] !== after[field]);

/** Whose calendar the address asks for. */
export type Whose = { kind: "me" } | { kind: "member" | "team"; id: string };
export function readWhose(value: string | null): Whose {
  const match = /^(member|team):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(value ?? "");
  return match ? { kind: match[1] as "member" | "team", id: match[2] as string } : { kind: "me" };
}
