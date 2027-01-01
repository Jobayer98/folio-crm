import type { WorkingHours } from "@folio/contracts/calendar";

// Which times of a meeting type are free, without the database or the clock: working hours less what is busy, between
// the notice and the horizon. All times are milliseconds since the epoch.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Free times start at most this far apart; shorter meetings follow each other without a gap. */
const STEP_MINUTES = 30;
/** A member may make a booked meeting shorter than any page offers; moving it still lists no more starts than this. */
const MIN_STEP_MINUTES = 15;

export interface Taken {
  startsAt: number;
  endsAt: number;
  /** The free time a booked meeting keeps around itself, in minutes. */
  bufferBefore: number;
  bufferAfter: number;
}
export interface HostCalendar {
  timeZone: string;
  hours: readonly WorkingHours[];
  taken: readonly Taken[];
}
export interface SlotRules {
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  noticeHours: number;
  horizonDays: number;
}

const formats = new Map<string, Intl.DateTimeFormat>();
function formatOf(timeZone: string) {
  const known = formats.get(timeZone);
  if (known) return known;
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  formats.set(timeZone, format);
  return format;
}

/** One zone's clock. Its offsets are remembered, since the same days are asked about for every member of a team. */
export class ZoneClock {
  private readonly offsets = new Map<number, number>();

  constructor(private readonly timeZone: string) {}

  /** How far the wall clock is ahead of UTC at an instant. */
  offsetAt(instant: number): number {
    const known = this.offsets.get(instant);
    if (known !== undefined) return known;
    const part = Object.fromEntries(formatOf(this.timeZone).formatToParts(instant).map(({ type, value }) => [type, value]));
    const wall = Date.UTC(Number(part.year), Number(part.month) - 1, Number(part.day), Number(part.hour), Number(part.minute), Number(part.second));
    const offset = wall - Math.floor(instant / 1000) * 1000;
    this.offsets.set(instant, offset);
    return offset;
  }

  /**
   * The instants at which the wall clock shows `wall` (written as if it were UTC). A clock that goes back shows it
   * twice: `first` and `last`. A clock that goes forward may skip it: both are then the moment of the change.
   */
  instantsOf(wall: number): { first: number; last: number } {
    const [before, after] = [this.offsetAt(wall - DAY), this.offsetAt(wall + DAY)];
    const exact = [wall - before, wall - after].filter((instant) => instant + this.offsetAt(instant) === wall);
    if (exact.length > 0) return { first: Math.min(...exact), last: Math.max(...exact) };
    let [low, high] = [Math.min(wall - before, wall - after), Math.max(wall - before, wall - after)];
    while (high - low > MINUTE) {
      const middle = low + Math.floor((high - low) / 2 / MINUTE) * MINUTE;
      if (this.offsetAt(middle) === after) high = middle;
      else low = middle;
    }
    return { first: high, last: high };
  }

  /** The wall clock's day at an instant, as that day's midnight written in UTC. */
  dayOf(instant: number): number {
    return Math.floor((instant + this.offsetAt(instant)) / DAY) * DAY;
  }
}

/** Monday is 1, Sunday 7. */
const weekdayOf = (day: number) => new Date(day).getUTCDay() || 7;

/**
 * Whether a meeting from `start` keeps clear of `taken`. Two meetings share the free time between them: it is as long as
 * the larger of the time wanted after the first and before the second. Meetings that only touch do not collide.
 */
export function collides(start: number, rules: Pick<SlotRules, "durationMinutes" | "bufferBeforeMinutes" | "bufferAfterMinutes">, taken: Taken): boolean {
  const end = start + rules.durationMinutes * MINUTE;
  const gapBefore = Math.max(rules.bufferBeforeMinutes, taken.bufferAfter) * MINUTE;
  const gapAfter = Math.max(rules.bufferAfterMinutes, taken.bufferBefore) * MINUTE;
  return start < taken.endsAt + gapBefore && end + gapAfter > taken.startsAt;
}

/**
 * BR-CAL-006, BR-CAL-007: the starts from `from` up to but not including `to` at which one member is free, soonest
 * first. Notice and horizon are elapsed time, so a clock change moves neither. A meeting ends within the same stretch of
 * working hours it starts in. The starts of a stretch do not depend on `from` or `to`: a time that was offered is found
 * again when it is checked alone.
 */
export function freeStarts(host: HostCalendar, rules: SlotRules, range: { from: number; to: number; now: number }, clock = new ZoneClock(host.timeZone)): number[] {
  const earliest = Math.max(range.from, range.now + rules.noticeHours * HOUR);
  const latest = Math.min(range.to - 1, range.now + rules.horizonDays * DAY);
  if (host.hours.length === 0 || latest < earliest) return [];
  const length = rules.durationMinutes * MINUTE;
  const step = Math.max(MIN_STEP_MINUTES, Math.min(rules.durationMinutes, STEP_MINUTES)) * MINUTE;
  const found = new Set<number>();
  for (let day = clock.dayOf(earliest) - DAY; day <= clock.dayOf(latest); day += DAY) {
    for (const stretch of host.hours) {
      if (stretch.weekday !== weekdayOf(day)) continue;
      // An hour that happens twice counts once: the later start and the earlier end are never outside working hours.
      const opens = clock.instantsOf(day + stretch.startMinute * MINUTE).last;
      const closes = clock.instantsOf(day + stretch.endMinute * MINUTE).first;
      const skipped = opens < earliest ? Math.ceil((earliest - opens) / step) : 0;
      for (let start = opens + skipped * step; start + length <= closes && start <= latest; start += step) {
        if (!host.taken.some((taken) => collides(start, rules, taken))) found.add(start);
      }
    }
  }
  return [...found].sort((a, b) => a - b);
}

/** Clocks by zone for one computation. */
export function clocks() {
  const known = new Map<string, ZoneClock>();
  return (timeZone: string): ZoneClock => {
    const clock = known.get(timeZone) ?? new ZoneClock(timeZone);
    known.set(timeZone, clock);
    return clock;
  };
}

/** The starts at which at least one of the members is free. Whose they are is not said. */
export function anyoneFree(hosts: readonly HostCalendar[], rules: SlotRules, range: { from: number; to: number; now: number }): number[] {
  const clockOf = clocks();
  const found = new Set(hosts.flatMap((host) => freeStarts(host, rules, range, clockOf(host.timeZone))));
  return [...found].sort((a, b) => a - b);
}

/** Whether one member is free at exactly this start. */
export const isFreeAt = (host: HostCalendar, rules: SlotRules, start: number, now: number): boolean =>
  freeStarts(host, rules, { from: start, to: start + 1, now }).includes(start);
