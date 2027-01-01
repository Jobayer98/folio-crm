import type { BookingQuestionKey, BookingTypeInput } from "@folio/contracts/booking";
import { bookingLimits, bookingQuestionLabels, toSlug } from "@folio/contracts/booking";
import type { StoredBookingType } from "@folio/database/schema/calendar";

// Booking's decisions, without the database, the clock or the queue.

/** What a visitor's private link starts with, which no workspace's address may be. */
const RESERVED = new Set(["manage"]);
const SUFFIX = 6;

/**
 * The workspace's part of its pages' addresses, by attempt: its name, then its name with something random. `random`
 * gives lowercase letters and digits.
 */
export function addressCandidate(name: string, attempt: number, random: () => string): string {
  const base = toSlug(name) || "bookings";
  if (attempt === 0 && !RESERVED.has(base)) return base;
  return `${toSlug(base.slice(0, bookingLimits.slug - SUFFIX - 1))}-${random().slice(0, SUFFIX)}`;
}

/** The types to store. One keeps its ID only when the page has it, so an ID from elsewhere means nothing here. */
export function storedTypes(input: readonly BookingTypeInput[], current: readonly Pick<StoredBookingType, "id">[], newId: () => string): StoredBookingType[] {
  const known = new Set(current.map(({ id }) => id));
  return input.map(({ id, ...type }) => ({ id: id && known.has(id) ? id : newId(), ...type }));
}

/** What a save is called in the audit log. */
export function saveAction(before: boolean | null, after: boolean): "booking-page.published" | "booking-page.closed" | "booking-page.updated" {
  if (after && !before) return "booking-page.published";
  return before && !after ? "booking-page.closed" : "booking-page.updated";
}

/** BR-CAL-006: of the members who are free, the one whose last booking on the page is longest ago. Never comes first. */
export function nextInTurn(free: readonly string[], lastBooked: ReadonlyMap<string, Date>): string | undefined {
  const at = (id: string) => lastBooked.get(id)?.getTime() ?? Number.NEGATIVE_INFINITY;
  return [...free].sort((a, b) => (at(a) === at(b) ? (a < b ? -1 : 1) : at(a) - at(b)))[0];
}

/** BR-CAL-007: whether what was sent did not come from a person with the page in front of them. */
export const notAPerson = (sent: { website: string; tokenAge: number | undefined }, age: { min: number; max: number }): boolean =>
  sent.website !== "" || sent.tokenAge === undefined || sent.tokenAge < age.min || sent.tokenAge > age.max;

/** The visitor's details for whoever has the meeting. Notes never leave Folio, so nothing here reaches an email or an outside calendar. */
export function bookingNotes(visitor: { firstName: string; lastName: string; email: string }, answers: Partial<Record<BookingQuestionKey, string>>): string {
  const lines = [`Booked by ${visitor.firstName} ${visitor.lastName} (${visitor.email})`];
  if (answers.companyName) lines.push(`${bookingQuestionLabels.companyName}: ${answers.companyName}`);
  if (answers.phone) lines.push(`${bookingQuestionLabels.phone}: ${answers.phone}`);
  if (answers.topic) lines.push("", answers.topic);
  return lines.join("\n");
}
