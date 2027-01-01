import { bookingLimits, slugPattern } from "@folio/contracts/booking";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { type PublicBookingPage, PublicBooking } from "../../../../features/public-booking/public";
import { BookingFrame, BookingUnavailable } from "../../frame";
import { readPublic } from "../../read";

type Props = { params: Promise<{ workspaceSlug: string; pageSlug: string }> };

const load = cache(async (address: string) => {
  const fits = address.split("/").every((slug) => slug.length <= bookingLimits.slug && slugPattern.test(slug));
  return fits ? readPublic<PublicBookingPage>(`/public/booking-pages/${address}`) : null;
});
const addressOf = async (params: Props["params"]) => {
  const { workspaceSlug, pageSlug } = await params;
  return `${workspaceSlug}/${pageSlug}`;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await load(await addressOf(params));
  // A page is reached from its owner's own link; search engines would only bring strangers to it.
  const robots = { index: false, follow: false };
  if (page === null) return { title: { absolute: "Booking page not found" }, robots };
  return { title: { absolute: page === "unavailable" ? "Booking page not available" : `Book a meeting · ${page.workspaceName}` }, robots };
}

/** Where a visitor books a time: no session, no cookie. */
export default async function BookingPage({ params }: Props) {
  const address = await addressOf(params);
  const page = await load(address);
  if (!page) notFound();
  return <BookingFrame>{page === "unavailable" ? <BookingUnavailable href={`/book/${address}`} /> : <PublicBooking address={address} page={page} />}</BookingFrame>;
}
