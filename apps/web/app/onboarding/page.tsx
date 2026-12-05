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
          <p role="status">Checking session…</p>
        </AuthLayout>
      }
    >
      <Onboarding />
    </SignedIn>
  );
}
