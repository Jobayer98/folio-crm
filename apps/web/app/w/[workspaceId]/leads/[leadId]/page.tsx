import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { LeadArrivalPanel } from "../../../../../features/acquisition/public";
import { LeadDetail } from "../../../../../features/leads/public";

export const metadata: Metadata = { title: "Lead · Folio CRM" };

export default function LeadPage() {
  return (
    <Suspense fallback={<Loading />}>
      <LeadDetail arrival={<LeadArrivalPanel />} />
    </Suspense>
  );
}
