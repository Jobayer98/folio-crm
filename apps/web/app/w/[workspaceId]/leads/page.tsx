import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "../../../../components/shared/page-skeleton";
import { LeadsList } from "../../../../features/leads/public";

export const metadata: Metadata = { title: "Leads · Folio CRM" };

export default function LeadsPage() {
  // The list reads its filters from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LeadsList />
    </Suspense>
  );
}
