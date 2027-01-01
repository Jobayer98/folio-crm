import { formatMinutes, parseMinutes, targetMinutesLimit } from "@folio/contracts/tickets";
import { clock12, parseClock } from "../../lib/clock";
import type { SaveBusinessHoursBody, SaveSlaPolicyBody, SupportSettings, TicketPriority } from "./api";

// What the support settings look like while they are typed, and back to what is saved.

export type Problems = Record<string, string>;
export const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export interface TargetDraft {
  priority: TicketPriority;
  firstResponse: string;
  resolution: string;
}
export const targetFields = ["firstResponse", "resolution"] as const;
export const targetFieldId = (priority: TicketPriority, field: (typeof targetFields)[number]) => `target-${priority}-${field}`;

const shown = (minutes: number | null) => (minutes === null ? "" : formatMinutes(minutes));
/** The most urgent first, as the form lists them. */
export const targetsDraft = ({ policy }: SupportSettings): TargetDraft[] =>
  [...policy.targets].reverse().map(({ priority, firstResponseMinutes, resolutionMinutes }) => ({ priority, firstResponse: shown(firstResponseMinutes), resolution: shown(resolutionMinutes) }));

export function targetsBody(draft: readonly TargetDraft[], expectedVersion: number): { body: SaveSlaPolicyBody } | { problems: Problems } {
  const problems: Problems = {};
  const minutesOf = (row: TargetDraft, field: (typeof targetFields)[number]) => {
    if (row[field].trim() === "") return null;
    const minutes = parseMinutes(row[field]);
    const problem =
      minutes === null ? "Use hours and minutes, such as 4 h or 1 h 30 min." : minutes < 1 ? "Use at least one minute, or leave it empty." : minutes > targetMinutesLimit ? `Use up to ${targetMinutesLimit / 60} hours.` : null;
    if (problem) problems[targetFieldId(row.priority, field)] = problem;
    return minutes;
  };
  const targets = draft.map((row) => ({ priority: row.priority, firstResponseMinutes: minutesOf(row, "firstResponse"), resolutionMinutes: minutesOf(row, "resolution") }));
  return Object.keys(problems).length ? { problems } : { body: { expectedVersion, targets } };
}

export interface DayDraft {
  weekday: number;
  open: boolean;
  from: string;
  to: string;
}
export interface HoursDraft {
  days: DayDraft[];
  holidays: string[];
}
export const dayFieldId = (weekday: number, field: "open" | "from" | "to") => `hours-${weekday}-${field}`;

/** Midnight at the end of a day reads like the one at its start: "12:00 AM". */
const clockText = (minute: number) => clock12(`${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`);
const minuteOf = (text: string) => {
  const time = parseClock(text);
  return time === null ? null : Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
};

export const hoursDraft = ({ businessHours }: SupportSettings): HoursDraft => ({
  days: weekdays.map((_name, index) => {
    const day = businessHours.days.find((one) => one.weekday === index + 1);
    return { weekday: index + 1, open: Boolean(day), from: day ? clockText(day.startMinute) : "", to: day ? clockText(day.endMinute) : "" };
  }),
  holidays: businessHours.holidays,
});

/** Opening a day takes over the hours of the open day before it, which are usually the same. */
export function toggleDay(days: readonly DayDraft[], weekday: number, open: boolean): DayDraft[] {
  const before = days.filter((day) => day.open && day.weekday < weekday).at(-1);
  return days.map((day) => (day.weekday === weekday ? { ...day, open, from: day.from || (before?.from ?? ""), to: day.to || (before?.to ?? "") } : day));
}

export function hoursBody(draft: HoursDraft, expectedVersion: number): { body: SaveBusinessHoursBody } | { problems: Problems } {
  const problems: Problems = {};
  const days = draft.days
    .filter((day) => day.open)
    .map(({ weekday, from, to }) => {
      const startMinute = minuteOf(from);
      const closing = minuteOf(to);
      const endMinute = closing === 0 ? 1440 : closing;
      if (startMinute === null) problems[dayFieldId(weekday, "from")] = "Enter a time, such as 9:00 AM.";
      if (endMinute === null) problems[dayFieldId(weekday, "to")] = "Enter a time, such as 5:00 PM.";
      else if (startMinute !== null && endMinute <= startMinute) problems[dayFieldId(weekday, "to")] = "The day must end after it starts.";
      return { weekday, startMinute: startMinute ?? 0, endMinute: endMinute ?? 1440 };
    });
  if (days.length === 0) problems[dayFieldId(1, "open")] = "Choose at least one day.";
  return Object.keys(problems).length ? { problems } : { body: { expectedVersion, days, holidays: draft.holidays } };
}

const realDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);

/** The closed days with one more, or why it can't be added. */
export function withHoliday(holidays: readonly string[], typed: string, limit: number): { holidays: string[] } | { problem: string } {
  const day = typed.trim();
  if (!realDay(day)) return { problem: "Enter a date as YYYY-MM-DD." };
  if (holidays.includes(day)) return { problem: "This day is already on the list." };
  if (holidays.length >= limit) return { problem: `The list holds at most ${limit} days. Remove one that has passed.` };
  return { holidays: [...holidays, day].sort() };
}
