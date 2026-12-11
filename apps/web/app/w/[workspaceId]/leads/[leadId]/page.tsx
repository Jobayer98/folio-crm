import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { LeadDetail } from "../../../../../features/leads/public";

export const metadata: Metadata = { title: "Lead · Folio CRM" };

export default function LeadPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LeadDetail />
    </Suspense>
  );
}
