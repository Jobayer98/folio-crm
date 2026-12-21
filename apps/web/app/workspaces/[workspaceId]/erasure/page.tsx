import type { Metadata } from "next";
import { ErasurePending } from "../../../../features/tenancy/erasure-pending";
import { SignedIn } from "../../../../features/tenancy/session";
import { WorkspacesLoading } from "../../../../features/tenancy/workspace-entry";

export const metadata: Metadata = { title: "Erasure requested · Folio CRM" };

export default function ErasurePendingPage() {
  return (
    <SignedIn fallback={<WorkspacesLoading />}>
      <ErasurePending />
    </SignedIn>
  );
}
