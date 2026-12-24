import type { Metadata } from "next";
import { ResetPassword } from "../../features/auth/links";

export const metadata: Metadata = { title: "Choose a new password · Folio Platform Admin" };

export default function Page() {
  return <ResetPassword />;
}
