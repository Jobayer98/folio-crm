import type { Metadata } from "next";
import { AuthLayout } from "../../features/auth/auth-layout";
import { SignedIn } from "../../features/tenancy/session";
import { WorkspaceEntry } from "../../features/tenancy/workspace-entry";

export const metadata: Metadata = { title: "Workspaces · Folio CRM" };

export default function WorkspacesPage() {
  return (
    <SignedIn
      fallback={
        <AuthLayout mode="workspaces">
          <p role="status">Checking session…</p>
        </AuthLayout>
      }
    >
      <WorkspaceEntry />
    </SignedIn>
  );
}
