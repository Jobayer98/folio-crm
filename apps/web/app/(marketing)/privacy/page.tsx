import type { Metadata } from "next";
import { PageIntro, Reading, NextLink } from "../../../features/marketing/page-parts";

export const metadata: Metadata = {
  title: { absolute: "Privacy | Folio CRM" },
  description: "Learn about workspace access, account controls and the publication status of Folio’s privacy policy.",
};

export default function PrivacyPage() {
  return (
    <>
      <PageIntro scene="privacy" label="Privacy" title="Your workspace data.">
        Folio’s privacy policy hasn’t been published yet. This overview explains the controls available in the product.
      </PageIntro>
      <Reading>
        <h2>What goes into a workspace?</h2>
        <p>Members can add names, contact details, deals, notes and tasks. Keep customer details in the appropriate workspace and check who can access a record before adding sensitive information.</p>
        <h2>Who can see a record?</h2>
        <p>Your role and workspace access determine which records you can open or change. Ask your workspace owner or admin to review your membership if you see information you don’t expect.</p>
        <h2>Getting help with your data</h2>
        <p>For corrections to a customer record, contact the team that manages that workspace. For questions about Folio, describe the issue without including customer details, passwords or sign-in links.</p>
        <NextLink href="/contact">Contact options</NextLink>
      </Reading>
    </>
  );
}
