import type { Metadata } from "next";
import { ForgotPassword } from "../../features/auth/links";

export const metadata: Metadata = { title: "Reset your password · Folio Platform Admin" };

export default function Page() {
  return <ForgotPassword />;
}
