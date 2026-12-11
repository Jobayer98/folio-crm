import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { CompanyDetail } from "../../../../../features/customers/public";

export const metadata: Metadata = { title: "Company · Folio CRM" };

export default function CompanyPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CompanyDetail />
    </Suspense>
  );
}
