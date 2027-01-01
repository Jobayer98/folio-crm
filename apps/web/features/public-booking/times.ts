// A visitor's times, in the zone they chose. Days are written YYYY-MM-DD, months YYYY-MM.

const formats = new Map<string, Intl.DateTimeFormat>();
function format(zone: string, name: string, options: Intl.DateTimeFormatOptions) {
  const key = `${zone}|${name}`;
  const known = formats.get(key) ?? new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options });
  formats.set(key, known);
  return known;
}
const part = (parts: Intl.DateTimeFormatPart[], type: string) => parts.find((one) => one.type === type)?.value ?? "";

/** The day an instant falls on in the zone. */
export function dayOf(iso: string, zone: string): string {
  const parts = format(zone, "day", { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
  return `${part(parts, "year")}-${part(parts, "month")}-${part(parts, "day")}`;
}

/** "9:30 AM" */
export const clockOf = (iso: string, zone: string): string => format(zone, "clock", { hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/\s/g, " ");

/** "Wed 16 Dec 2026", as Folio writes dates everywhere. */
export function dateOf(iso: string, zone: string): string {
  const parts = format(zone, "date", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).formatToParts(new Date(iso));
  return `${part(parts, "weekday")} ${part(parts, "day")} ${part(parts, "month")} ${part(parts, "year")}`;
}

/** "Wed 16 Dec 2026, 2:00 PM to 2:30 PM EST" */
export function periodOf(startsAt: string, endsAt: string, zone: string): string {
  const name = part(format(zone, "zone", { timeZoneName: "short" }).formatToParts(new Date(startsAt)), "timeZoneName");
  return `${dateOf(startsAt, zone)}, ${clockOf(startsAt, zone)} to ${clockOf(endsAt, zone)} ${name}`;
}

/** How far the zone's wall clock is ahead of UTC at an instant. */
function offsetAt(instant: number, zone: string): number {
  const parts = format(zone, "wall", { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(instant));
  const value = (type: string) => Number(part(parts, type));
  return Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute")) - Math.floor(instant / 60_000) * 60_000;
}

/** When a month begins in the zone, as an instant. Asked from here, 32 days hold all of it. */
export function monthStart(month: string, zone: string): string {
  const wall = Date.parse(`${month}-01T00:00:00Z`);
  const guess = wall - offsetAt(wall, zone);
  return new Date(wall - offsetAt(guess, zone)).toISOString();
}

/** The free times of a month by day. The answer reaches into the next one, whose days are left for it. */
export function byDay(slots: readonly string[], zone: string, month: string): Map<string, string[]> {
  const days = new Map<string, string[]>();
  for (const slot of slots) {
    const day = dayOf(slot, zone);
    if (!day.startsWith(month)) continue;
    const times = days.get(day);
    if (times) times.push(slot);
    else days.set(day, [slot]);
  }
  return days;
}

const pad = (value: number) => String(value).padStart(2, "0");
/** The calendar shows plain dates, which JavaScript only has in the browser's own zone. */
export const dateOfDay = (day: string): Date => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10) || 1));
export const dayOfDate = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
