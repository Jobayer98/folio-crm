import type { Metadata } from "next";
import { Suspense } from "react";
import { AutomationSettings } from "../../../../../features/automation/public";
import Loading from "./loading";

export const metadata: Metadata = { title: "Automation · Folio CRM" };

export default function AutomationPage() {
  // The tab and the history's filters are read from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <AutomationSettings />
    </Suspense>
  );
}
