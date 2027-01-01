import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { Calendar } from "../../../../features/calendar/public";

export const metadata: Metadata = { title: "Calendar · Folio CRM" };

export default function CalendarPage() {
  // The view and the day are read from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <Calendar />
    </Suspense>
  );
}
