import type { Metadata } from "next";
import { Suspense } from "react";
import { CompanyDetail } from "../../../../../features/customers/public";

export const metadata: Metadata = { title: "Company · Folio CRM" };

export default function CompanyPage() {
  return (
    <Suspense>
      <CompanyDetail />
    </Suspense>
  );
}
