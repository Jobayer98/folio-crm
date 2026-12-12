"use client";
import { useState } from "react";
import { ButtonSkeleton, FieldSkeleton } from "../../components/shared/skeletons";
import { AuthLayout } from "../../features/auth/auth-layout";
import { Onboarding } from "../../features/tenancy/onboarding";
import { WorkspaceSetup } from "../../features/setup/public";
import { SignedIn } from "../../features/tenancy/session";

export default function OnboardingPage() {
  const [first, setFirst] = useState<{ id: string; name: string } | null>(null);
  return (
    <SignedIn
      fallback={
        <AuthLayout>
          <div className="auth-actions">
            <p role="status" className="sr-only">
              Loading…
            </p>
            {/* The workspace form, before the session is known. */}
            <div aria-hidden="true" className="grid gap-4">
              <FieldSkeleton label="Workspace name" required />
              <FieldSkeleton label="Currency" required kind="select" hint />
              <FieldSkeleton label="Time zone" required kind="select" hint />
              <FieldSkeleton label="Default phone country (optional)" kind="select" />
              <ButtonSkeleton primary className="w-full" />
            </div>
          </div>
        </AuthLayout>
      }
    >
      {first ? <WorkspaceSetup workspace={first} /> : <Onboarding onFirstWorkspace={setFirst} />}
    </SignedIn>
  );
}
