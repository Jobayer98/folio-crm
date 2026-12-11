import type { Metadata } from "next";
import { ButtonSkeleton, FieldSkeleton } from "../../components/shared/skeletons";
import { AuthLayout } from "../../features/auth/auth-layout";
import { Onboarding } from "../../features/tenancy/onboarding";
import { SignedIn } from "../../features/tenancy/session";

export const metadata: Metadata = { title: "Create a workspace · Folio CRM" };

export default function OnboardingPage() {
  return (
    <SignedIn
      fallback={
        <AuthLayout mode="onboarding">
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
      <Onboarding />
    </SignedIn>
  );
}
