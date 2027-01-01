import type { Metadata } from "next";
import { AccountSecurityPage } from "../../../features/account/public";
import { SignedIn } from "../../../features/tenancy/session";
import { WorkspacesLoading } from "../../../features/tenancy/workspace-entry";

export const metadata: Metadata = { title: "Security · Folio CRM" };

export default function SecurityPage() {
  return (
    <SignedIn fallback={<WorkspacesLoading label="Loading your sign-in settings" />}>
      <AccountSecurityPage />
    </SignedIn>
  );
}
