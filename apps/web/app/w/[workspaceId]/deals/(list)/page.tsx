import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { DealsBoard } from "../../../../../features/sales/public";

export const metadata: Metadata = { title: "Deals · Folio CRM" };

export default function DealsPage() {
  // The board keeps the chosen pipeline in the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <DealsBoard />
    </Suspense>
  );
}
