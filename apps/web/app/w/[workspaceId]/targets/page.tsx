import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { Targets } from "../../../../features/sales-operations/public";

export const metadata: Metadata = { title: "Targets · Folio CRM" };

export default function TargetsPage() {
  // The period is read from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <Targets />
    </Suspense>
  );
}
