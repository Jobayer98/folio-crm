import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { CompaniesList } from "../../../../../features/customers/public";

export const metadata: Metadata = { title: "Companies · Folio CRM" };

export default function CompaniesPage() {
  // The list reads its filters from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <CompaniesList />
    </Suspense>
  );
}
