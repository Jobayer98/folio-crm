import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { RecordEmails } from "../../../../../features/communication/public";
import { RecordFiles } from "../../../../../features/files/public";
import { LeadArrivalPanel } from "../../../../../features/acquisition/public";
import { LeadDetail } from "../../../../../features/leads/public";

export const metadata: Metadata = { title: "Lead · Folio CRM" };

export default function LeadPage() {
  return (
    <Suspense fallback={<Loading />}>
      <LeadDetail arrival={<LeadArrivalPanel />} emails={<RecordEmails />} files={<RecordFiles />} />
    </Suspense>
  );
}
