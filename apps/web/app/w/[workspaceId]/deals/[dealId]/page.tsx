import type { Metadata } from "next";
import { Suspense } from "react";
import { DealDetail } from "../../../../../features/sales/public";

export const metadata: Metadata = { title: "Deal · Folio CRM" };

export default function DealPage() {
  // The detail keeps its tab in the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense>
      <DealDetail />
    </Suspense>
  );
}
