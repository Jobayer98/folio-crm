import type { Metadata } from "next";
import { PageIntro, NextStep } from "../../../features/marketing/page-parts";
import { GuideSearch } from "../../../features/marketing/guide-search";

export const metadata: Metadata = {
  title: { absolute: "Help Center | Folio CRM" },
  description: "Search guides for setting up a workspace, managing sales and getting back into your account.",
};

export default function HelpPage() {
  return (
    <>
      <PageIntro scene="help" label="Help Center" title="How can we help?">
        Find a guide to setting up your workspace, managing your pipeline or getting back into your account.
      </PageIntro>
      <GuideSearch />
      <NextStep title="Still have a question?" action="Contact options" href="/contact" />
    </>
  );
}
