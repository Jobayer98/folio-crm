import { defineKind } from "../platform/public.js";

/** A Folio meeting as an outside calendar gets it: no customer, record, notes or attendees (BR-CAL-002). */
export interface OutsideEvent {
  /** A UUID that names this event in every attempt to write it, so a repeated attempt makes no second one. */
  key: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  location: string | null;
  /** The meeting in Folio. */
  url: string;
}

/** A time the calendar is busy. `eventId` only serves to leave out Folio's own events and is never stored. */
export interface BusySpan {
  startsAt: Date;
  endsAt: Date;
  eventId?: string | undefined;
}

/** The event is not in the calendar any more, such as one its owner deleted there. */
export class EventMissing extends Error {}
/** The calendar Folio made for its events is gone. */
export class CalendarMissing extends Error {}
/** The provider refuses this event as it is. Sending it unchanged fails again. */
export class EventRefused extends Error {}

/**
 * A member's calendar at its provider. Called outside any transaction. Every call may also throw `GrantRefused`,
 * `ProviderThrottled` and `ProviderUnavailable`.
 */
export interface CalendarAdapter {
  /** For a provider where Folio keeps its events in a calendar of its own: makes it and returns its ID. */
  createCalendar?(accessToken: string): Promise<string>;
  /** Makes the event, or changes the one with `externalId`. Returns its ID. Throws `EventMissing`, `CalendarMissing`, `EventRefused`. */
  write(accessToken: string, calendarId: string | null, event: OutsideEvent, externalId: string | null): Promise<string>;
  /** Removes the event. One that is gone already counts as removed. */
  remove(accessToken: string, calendarId: string | null, externalId: string): Promise<void>;
  /** The busy times between `from` and `to`, all-day events in `timeZone`. Never asks for a title, a place or people. */
  busy(accessToken: string, range: { from: Date; to: Date; timeZone: string }): Promise<BusySpan[]>;
  /** Asks for notices of changes and returns when they end, or null when this server takes none. */
  watch?(accessToken: string, accountId: string): Promise<Date | null>;
}

/** A calendar provider's adapter, registered by its module next to its Integrations provider of the same code. */
export const CalendarAdapters = defineKind<CalendarAdapter>("calendar-adapter", { owner: "calendar" });
