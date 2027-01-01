// Times shown and entered in the workspace's time zone, whatever the viewer's own, so a team reads one clock.

const partFormats = new Map<string, Intl.DateTimeFormat>();
function parts(instant: Date, zone: string) {
  let format = partFormats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partFormats.set(zone, format);
  }
  const value = (type: string) => Number(format.formatToParts(instant).find((p) => p.type === type)?.value ?? 0);
  return { year: value("year"), month: value("month"), day: value("day"), hour: value("hour"), minute: value("minute"), second: value("second") };
}

/** The zone's offset from UTC at `instant`, in milliseconds. */
function offset(instant: Date, zone: string) {
  const p = parts(instant, zone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant.getTime() / 1000) * 1000;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** `instant` as a `datetime-local` value (YYYY-MM-DDTHH:mm) on the zone's wall clock. */
export function toZonedInput(instant: Date, zone: string) {
  const p = parts(instant, zone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * A `datetime-local` value read on the zone's wall clock, as an ISO instant; null when it is not a valid date and time.
 * A wall time skipped by a daylight-saving change resolves to the instant just after the gap.
 */
export function fromZonedInput(value: string, zone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  let guess = wall - offset(new Date(wall), zone);
  guess = wall - offset(new Date(guess), zone);
  return new Date(guess).toISOString();
}

// Display: day before month (en-GB), a 12-hour clock with AM and PM, and the zone as US English names it ("EST",
// "EDT"; zones without a short name show "GMT+6"), as in the approved mockups.
const formats = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string, options: Intl.DateTimeFormatOptions) {
  const key = `${zone}|${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...options });
    formats.set(key, format);
  }
  return format;
}
const zoneNames = new Map<string, Intl.DateTimeFormat>();
/** The zone's short name at `instant`, such as "EST" in winter and "EDT" in summer. */
function zoneName(instant: Date, zone: string) {
  let format = zoneNames.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" });
    zoneNames.set(zone, format);
  }
  const name = format.formatToParts(instant).find((p) => p.type === "timeZoneName")?.value ?? zone;
  // Some versions of the zone data write Greenwich itself with an offset.
  return name === "GMT+0" ? "GMT" : name;
}
const clock = { hour: "numeric", minute: "2-digit", hourCycle: "h12" } as const;
/** `instant` in the zone with `options` and the 12-hour clock, "AM"/"PM" capitalised and the zone's US short name. */
function formatWhen(iso: string, zone: string, options: Intl.DateTimeFormatOptions, withZone = true) {
  const instant = new Date(iso);
  const parts = formatter(zone, { ...options, ...clock, ...(withZone ? { timeZoneName: "short" } : {}) }).formatToParts(instant);
  return parts
    .map((part, place) => {
      if (part.type === "dayPeriod") return part.value.toUpperCase();
      if (part.type === "timeZoneName") return zoneName(instant, zone);
      // "Wed 9 Dec 2026", as the mockups write it, not "Wed, 9 Dec 2026".
      if (part.type === "literal" && parts[place - 1]?.type === "weekday") return " ";
      return part.value;
    })
    .join("");
}

/** A date and time with the zone's abbreviation, such as "3 Mar 2027, 9:30 AM EST". */
export function formatInZone(iso: string, zone: string) {
  return formatWhen(iso, zone, { day: "numeric", month: "short", year: "numeric" });
}

/** The zone's short name now, such as "EST" or "GMT+6", for field hints. */
export function zoneAbbreviation(zone: string) {
  return zoneName(new Date(), zone);
}

/** The calendar day `instant` falls on, on the zone's wall clock, as YYYY-MM-DD. */
export function zonedDay(instant: Date, zone: string) {
  const p = parts(instant, zone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** My Tasks' groups (REQ-ENG-006). */
export type DueGroup = "overdue" | "today" | "upcoming";

/**
 * Where a Pending task belongs at `now`, read on the workspace zone's calendar (BR-ENG-015): already due is Overdue;
 * otherwise due on today's date is Today, and any later date Upcoming. Comparing calendar dates, never a fixed 24
 * hours, keeps the boundary at local midnight across daylight-saving changes.
 */
export function dueGroup(dueAt: string, now: Date, zone: string): DueGroup {
  const due = new Date(dueAt);
  if (due.getTime() < now.getTime()) return "overdue";
  return zonedDay(due, zone) === zonedDay(now, zone) ? "today" : "upcoming";
}

/** A due time as a task row shows it: the time alone when due today, else the weekday and date too, with the zone. */
export function formatDue(iso: string, zone: string, today: boolean) {
  return formatWhen(iso, zone, today ? {} : { weekday: "short", day: "numeric", month: "short" });
}

/** A due time in full, as the task details show it: "Wed 9 Dec 2026, 4:00 PM EST". */
export function formatDueFull(iso: string, zone: string) {
  return formatWhen(iso, zone, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

/** A reminder's time in a list of them: "9 Dec, 3:30 PM EST". */
export function formatReminder(iso: string, zone: string) {
  return formatWhen(iso, zone, { day: "numeric", month: "short" });
}

/** A date alone in the zone, such as "4 Dec 2026". */
export function formatDay(iso: string, zone: string) {
  return formatter(zone, { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
}

