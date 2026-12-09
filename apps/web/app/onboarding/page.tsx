import type { Metadata } from "next";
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
            <div className="auth-loading" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          </div>
        </AuthLayout>
      }
    >
      <Onboarding />
    </SignedIn>
  );
}
