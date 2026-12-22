import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { ImportWizard } from "../../../../../features/data-transfer/public";

export const metadata: Metadata = { title: "Import · Folio CRM" };

export default function ImportPage() {
  // The wizard reads its job from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <ImportWizard />
    </Suspense>
  );
}
