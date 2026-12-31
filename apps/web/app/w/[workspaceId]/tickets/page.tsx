import type { Metadata } from "next";
import { Suspense } from "react";
import { TicketsList } from "../../../../features/tickets/public";
import Loading from "./loading";

export const metadata: Metadata = { title: "Tickets · Folio CRM" };

export default function TicketsPage() {
  // The list reads its filters from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <TicketsList />
    </Suspense>
  );
}
