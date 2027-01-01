import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { type Booking, ManageBooking } from "../../../../features/public-booking/public";
import { BookingFrame, BookingUnavailable } from "../../frame";
import { readPublic } from "../../read";

type Props = { params: Promise<{ token: string }> };

const load = cache(async (token: string) => (/^[A-Za-z0-9_-]{43}$/.test(token) ? readPublic<Booking>(`/public/bookings/${token}`) : null));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const booking = await load((await params).token);
  const robots = { index: false, follow: false };
  if (booking === null) return { title: { absolute: "Booking not found" }, robots };
  return { title: { absolute: booking === "unavailable" ? "Booking not available" : `Your meeting · ${booking.workspaceName}` }, robots };
}

/** What the private link in a visitor's email opens: no session, no cookie. */
export default async function ManageBookingPage({ params }: Props) {
  const { token } = await params;
  const booking = await load(token);
  if (!booking) notFound();
  return <BookingFrame>{booking === "unavailable" ? <BookingUnavailable href={`/book/manage/${token}`} /> : <ManageBooking token={token} booking={booking} />}</BookingFrame>;
}
