import type { Metadata } from "next";
import { Suspense } from "react";
import { LeadDetail } from "../../../../../features/leads/public";

export const metadata: Metadata = { title: "Lead · Folio CRM" };

export default function LeadPage() {
  return (
    <Suspense>
      <LeadDetail />
    </Suspense>
  );
}
