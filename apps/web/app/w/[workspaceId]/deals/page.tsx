import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "../../../../components/shared/page-skeleton";
import { DealsBoard } from "../../../../features/sales/public";

export const metadata: Metadata = { title: "Deals · Folio CRM" };

export default function DealsPage() {
  // The board keeps the chosen pipeline in the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<PageSkeleton />}>
      <DealsBoard />
    </Suspense>
  );
}
