import { bookingLimits } from "@folio/contracts/booking";
import type { CalendarHealth, MeetingStatus } from "@folio/contracts/calendar";
import type { BusySpan } from "./providers.js";

// What a calendar sync decides, without the database, the provider or the clock.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * BR-CAL-005: how far ahead busy times are kept: as far as a booking page offers times, and a day more. The last meeting
 * offered ends within that day, and the time since the last sync is part of it.
 */
const BUSY_DAYS = bookingLimits.horizonDays + 1;
/** BR-CAL-005: a calendar is read at least this often. */
export const REFRESH_SECONDS = 15 * 60;
/** Notices are asked for again this long before they end. */
const RENEW_AHEAD = DAY;

export const busyWindow = (now: Date) => ({ from: now, to: new Date(now.getTime() + BUSY_DAYS * DAY) });

/**
 * The busy times to store: without Folio's own events, inside the window, soonest first, and merged where they overlap
 * or touch, so that not even the number of events in a stretch is kept.
 */
export function storedBusy(spans: readonly BusySpan[], own: ReadonlySet<string>, { from, to }: { from: Date; to: Date }): Array<{ startsAt: Date; endsAt: Date }> {
  const inside = spans
    .filter((span) => span.eventId === undefined || !own.has(span.eventId))
    .map((span) => ({ start: Math.max(span.startsAt.getTime(), from.getTime()), end: Math.min(span.endsAt.getTime(), to.getTime()) }))
    // An unreadable time compares as false and is left out.
    .filter(({ start, end }) => end > start)
    .sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const span of inside) {
    const last = merged.at(-1);
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged.map(({ start, end }) => ({ startsAt: new Date(start), endsAt: new Date(end) }));
}

export interface PushedEvent {
  externalId: string | null;
  meetingVersion: number;
}

/**
 * What one linked calendar needs for one meeting. `create` also repeats an attempt whose answer never came. `forget`:
 * there is only a refused event to drop. `clear`: an attempt that got no answer may have left an event to remove.
 */
export function pushStep(
  meeting: { status: MeetingStatus; endsAt: Date; version: number },
  attends: boolean,
  pushed: PushedEvent | null,
  now: Date,
): "create" | "update" | "remove" | "clear" | "forget" | "none" {
  const shown = attends && meeting.status !== "CANCELED";
  if (!pushed) return shown && meeting.endsAt > now ? "create" : "none";
  if (pushed.externalId === null) {
    if (!shown) return pushed.meetingVersion === 0 ? "clear" : "forget";
    // A refused event is tried again only once the meeting changed.
    return pushed.meetingVersion === meeting.version ? "none" : "create";
  }
  if (!shown) return "remove";
  return pushed.meetingVersion === meeting.version ? "none" : "update";
}

/** How long to wait after the given number of failed syncs in a row: 1 minute, doubling up to the regular refresh. */
export const retryDelayMs = (failures: number): number => Math.min(REFRESH_SECONDS * 1000, MINUTE * 2 ** Math.max(0, Math.min(failures, 20) - 1));

/** Whether to ask the provider for notices now. */
export const watchDue = (expiresAt: Date | null, now: Date): boolean => expiresAt === null || expiresAt.getTime() - now.getTime() <= RENEW_AHEAD;

/** A linked calendar's state for its owner. `DELAYED`: the last sync failed and Folio goes on trying. */
export function calendarHealth(link: { lastSuccessAt: Date | null; failures: number }, connectionStatus: string | undefined): CalendarHealth {
  if (connectionStatus === "NEEDS_REAUTH") return "NEEDS_REAUTH";
  if (connectionStatus !== "ACTIVE" && connectionStatus !== "ERROR") return "SUSPENDED";
  if (link.failures > 0) return "DELAYED";
  return link.lastSuccessAt ? "OK" : "CONNECTING";
}

/** The instant a calendar day begins in a zone. Where a clock change skips midnight, the first moment after it. */
export function dayStart(day: string, timeZone: string): Date {
  const wall = Date.parse(`${day}T00:00:00Z`);
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const offsetAt = (instant: number) => {
    const part = Object.fromEntries(format.formatToParts(instant).map(({ type, value }) => [type, value]));
    return Date.parse(`${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:${part.second}Z`) - instant;
  };
  // The offset is that of the wanted moment, which is itself only known through the offset: both sides of a change are tried.
  const candidates = [offsetAt(wall - DAY / 2), offsetAt(wall + DAY / 2)].map((offset) => wall - offset);
  const exact = candidates.find((instant) => instant + offsetAt(instant) === wall);
  return new Date(exact ?? candidates[0] ?? wall);
}
