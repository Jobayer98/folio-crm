import type { Metadata } from "next";
import { SignedIn } from "../../features/tenancy/session";
import { WorkspaceEntry, WorkspacesLoading } from "../../features/tenancy/workspace-entry";

export const metadata: Metadata = { title: "Workspaces · Folio CRM" };

export default function WorkspacesPage() {
  return (
    <SignedIn fallback={<WorkspacesLoading />}>
      <WorkspaceEntry />
    </SignedIn>
  );
}
