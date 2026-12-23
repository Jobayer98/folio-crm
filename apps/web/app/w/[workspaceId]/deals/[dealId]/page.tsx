import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { RecordEmails } from "../../../../../features/communication/public";
import { RecordFiles } from "../../../../../features/files/public";
import { DealDetail } from "../../../../../features/sales/public";
import { DealQuotes } from "../../../../../features/sales-operations/public";

export const metadata: Metadata = { title: "Deal · Folio CRM" };

export default function DealPage() {
  // The detail keeps its tab in the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <DealDetail emails={<RecordEmails />} files={<RecordFiles />} quotes={<DealQuotes />} />
    </Suspense>
  );
}
