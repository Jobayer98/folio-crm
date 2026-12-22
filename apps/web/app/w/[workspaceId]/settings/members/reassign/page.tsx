import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { ReassignRecords } from "../../../../../../features/tenancy/reassign-records";

export const metadata: Metadata = { title: "Reassign records · Folio CRM" };

export default function ReassignPage() {
  // The screen reads the member and the job from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <ReassignRecords />
    </Suspense>
  );
}
