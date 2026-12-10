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

const displayFormats = new Map<string, Intl.DateTimeFormat>();
/** A date and time with the zone's abbreviation, such as "3 Mar 2027, 09:30 GMT+1". */
export function formatInZone(iso: string, zone: string) {
  let format = displayFormats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    });
    displayFormats.set(zone, format);
  }
  return format.format(new Date(iso));
}

/** The zone's short name now, such as "GMT+1" or "EST", for field hints. */
export function zoneAbbreviation(zone: string) {
  return (
    new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ??
    zone
  );
}
