import type { Metadata } from "next";
import { PageIntro, Reading, NextLink } from "../../../features/marketing/page-parts";

export const metadata: Metadata = {
  title: { absolute: "Terms | Folio CRM" },
  description: "Check the status of Folio’s terms of service and find account and subscription information.",
};

export default function TermsPage() {
  return (
    <>
      <PageIntro scene="terms" label="Terms" title="Using Folio CRM.">
        Folio’s terms of service haven’t been published yet. The information below describes how accounts and subscriptions work.
      </PageIntro>
      <Reading>
        <h2>Accounts and workspaces</h2>
        <p>Use your own account to sign in. A workspace owner or admin can invite you to join an existing team and assign a role. Your access can differ between workspaces.</p>
        <h2>Plans and billing</h2>
        <p>Each workspace has its own plan and usage limits. Owners manage the subscription. Owners and admins can check usage in Billing.</p>
        <NextLink href="/pricing">How pricing works</NextLink>
        <h2>Questions before you join?</h2>
        <p>For help with an invitation, check with the person who sent it. For general product questions, see the setup guides or contact options.</p>
        <NextLink href="/help">Visit the Help Center</NextLink>
      </Reading>
    </>
  );
}
