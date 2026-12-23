import type { Metadata } from "next";
import { Suspense } from "react";
import { RuleBuilder } from "../../../../../../features/automation/public";
import Loading from "./loading";

export const metadata: Metadata = { title: "Rule · Automation · Folio CRM" };

export default function RulePage() {
  // The rule to copy is read from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <RuleBuilder />
    </Suspense>
  );
}
