import type { Metadata } from "next";
import { PageIntro, NextStep } from "../../../features/marketing/page-parts";
import { Workflows } from "../../../features/marketing/workflows";

export const metadata: Metadata = {
  title: { absolute: "Solutions | Folio CRM" },
  description: "See how agencies, retailers and B2B sales teams use Folio from the first enquiry to the final decision.",
};

export default function SolutionsPage() {
  return (
    <>
      <PageIntro scene="solutions" label="Solutions" title="Your sales process, step by step.">
        A design brief, a showroom visit and a contract renewal each need a different follow-up. See how your team can handle all three.
      </PageIntro>
      <Workflows />
      <NextStep title="What can your team do in Folio?" action="Explore features" href="/features" />
    </>
  );
}
