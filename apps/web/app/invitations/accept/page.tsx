import type { Metadata } from "next";
import { AuthLayout } from "../../../features/auth/public";
import { InvitationAccept } from "../../../features/tenancy/invitation-accept";

export const metadata: Metadata = { title: "Join a workspace · Folio CRM" };

export default function AcceptInvitationPage() {
  return (
    <AuthLayout mode="invitation">
      <InvitationAccept />
    </AuthLayout>
  );
}
