import type { BusinessDay } from "@folio/database/schema/support";

export interface BusinessHours {
  days: readonly BusinessDay[];
  /** Closed days as `YYYY-MM-DD`. */
  holidays: readonly string[];
  /** The workspace's time zone. */
  timezone: string;
}

const DAY = 86_400_000;
const MINUTE = 60_000;
/** How far ahead a target is looked for. Hours so short that it takes longer give no due time. */
const HORIZON_DAYS = 3660;

/**
 * Counts time in business hours (BR-SUP-003). A day is a calendar day of the workspace, counted from 1970-01-01. Its
 * opening and closing are clock times there, so a day on which the clocks change keeps them; the time between is what
 * really passes. Days once worked out are kept, so make one of these for all tickets of a page or a batch.
 */
export class BusinessCalendar {
  private readonly byWeekday: ReadonlyMap<number, BusinessDay>;
  private readonly closed: ReadonlySet<number>;
  private readonly clock: Intl.DateTimeFormat;
  private readonly known = new Map<number, readonly [number, number] | null>();

  constructor({ days, holidays, timezone }: BusinessHours) {
    this.byWeekday = new Map(days.map((day) => [day.weekday, day]));
    this.closed = new Set(holidays.map((day) => Date.parse(`${day}T00:00:00Z`) / DAY));
    this.clock = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, calendar: "gregory", numberingSystem: "latn", hourCycle: "h23",
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    });
  }

  /** Whole seconds of business time from one moment to another; 0 when the second is not later. */
  secondsBetween(from: Date, to: Date): number {
    const [start, end] = [from.getTime(), to.getTime()];
    if (end <= start) return 0;
    let total = 0;
    for (let day = this.dayOf(start), last = this.dayOf(end); day <= last; day += 1) {
      const open = this.hoursOn(day);
      if (open) total += Math.max(0, Math.min(open[1], end) - Math.max(open[0], start));
    }
    return Math.floor(total / 1000);
  }

  /** When that much business time has passed: `from` itself for none, null when it takes more than ten years. */
  after(from: Date, seconds: number): Date | null {
    const start = from.getTime();
    let left = seconds * 1000;
    if (left <= 0) return from;
    const first = this.dayOf(start);
    for (let day = first; day <= first + HORIZON_DAYS; day += 1) {
      const open = this.hoursOn(day);
      if (!open) continue;
      const begins = Math.max(open[0], start);
      const length = open[1] - begins;
      if (length <= 0) continue;
      if (length >= left) return new Date(begins + left);
      left -= length;
    }
    return null;
  }

  private hoursOn(day: number): readonly [number, number] | null {
    const known = this.known.get(day);
    if (known !== undefined) return known;
    // 1970-01-01 was a Thursday, and may lie ahead of `day`.
    const hours = this.byWeekday.get(((((day + 3) % 7) + 7) % 7) + 1);
    const open = hours && !this.closed.has(day) ? ([this.instantOf(day, hours.startMinute), this.instantOf(day, hours.endMinute)] as const) : null;
    this.known.set(day, open);
    return open;
  }

  private dayOf(instant: number): number {
    return Math.floor((instant + this.offsetAt(instant)) / DAY);
  }

  /** A clock time as an instant. One the clocks skip is the moment after the gap as far on; one they repeat is the first. */
  private instantOf(day: number, minute: number): number {
    const local = day * DAY + minute * MINUTE;
    const before = local - this.offsetAt(local - DAY);
    const after = local - this.offsetAt(local + DAY);
    if (before === after) return before;
    const real = [before, after].filter((instant) => instant + this.offsetAt(instant) === local);
    return real.length ? Math.min(...real) : Math.max(before, after);
  }

  /** How far the zone's clock is ahead of UTC, in milliseconds. */
  private offsetAt(instant: number): number {
    const at = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
    for (const { type, value } of this.clock.formatToParts(instant)) if (type in at) at[type as keyof typeof at] = Number(value);
    return Date.UTC(at.year, at.month - 1, at.day, at.hour, at.minute, at.second) - Math.floor(instant / 1000) * 1000;
  }
}
