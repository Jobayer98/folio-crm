import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "../../../../components/shared/page-skeleton";
import { CompaniesList } from "../../../../features/customers/public";

export const metadata: Metadata = { title: "Companies · Folio CRM" };

export default function CompaniesPage() {
  // The list reads its filters from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CompaniesList />
    </Suspense>
  );
}
