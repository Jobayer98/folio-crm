import type { components } from "@folio/contracts";
import type { BookSlotInput, RescheduleBookingInput } from "@folio/contracts/booking";

type Schema = components["schemas"];
export type PublicBookingPage = Schema["PublicBookingPage"];
export type SlotList = Schema["SlotList"];
export type BookedSlot = Schema["BookedSlot"];
export type Booking = Schema["Booking"];

/** Why a call failed, with the message per field when the visitor can correct something. */
export class BookingFailure extends Error {
  constructor(
    readonly status: number,
    readonly code = "",
    readonly details: Record<string, string> = {},
  ) {
    super("booking call failed");
  }
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  // A visitor who also uses Folio is not identified to the page: no cookie goes along.
  const answer = await fetch(path, { ...init, cache: "no-store", credentials: "omit" });
  if (answer.ok) return answer;
  const body: Schema["ApiError"] | null = await answer.json().catch(() => null);
  throw new BookingFailure(answer.status, body?.error?.code, body?.error?.details ?? {});
}
const read = async <T>(path: string, init?: RequestInit) => ((await (await call(path, init)).json()) as { data: T }).data;
const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** A booking page by its address, `<business>/<page>`. */
export const bookingPageApi = {
  read: (address: string) => read<PublicBookingPage>(`/public/booking-pages/${address}`),
  slots: (address: string, type: string, from: string, signal: AbortSignal) => read<SlotList>(`/public/booking-pages/${address}/slots?${new URLSearchParams({ type, from })}`, { signal }),
  book: (address: string, body: BookSlotInput) => read<BookedSlot>(`/public/booking-pages/${address}/bookings`, post(body)),
};

/** One booking by the token of its private link. */
export const bookingApi = {
  slots: (token: string, from: string, signal: AbortSignal) => read<SlotList>(`/public/bookings/${token}/slots?${new URLSearchParams({ from })}`, { signal }),
  reschedule: (token: string, body: RescheduleBookingInput) => read<Booking>(`/public/bookings/${token}/reschedule`, post(body)),
  cancel: async (token: string) => void (await call(`/public/bookings/${token}/cancel`, { method: "POST" })),
};

const texts: Record<string, string> = {
  SLOT_TAKEN: "Someone just took this time. Choose another one.",
  BOOKING_CLOSED: "This page is not taking bookings right now.",
  INVALID_INPUT: "This page has changed since you opened it. Reload it and try again.",
  BOOKING_REFUSED: "We couldn't accept this booking. Reload the page and try again.",
};

/** What to tell a visitor about a refused or lost request. */
export function bookingFailureText(error: unknown): string {
  if (!(error instanceof BookingFailure)) return "Check your connection and try again.";
  const known = texts[error.code];
  if (known) return known;
  if (error.status === 404) return "This page is no longer available.";
  if (error.status === 429) return "Too many tries. Wait a while, then try again.";
  return "Something went wrong. Try again in a moment.";
}
