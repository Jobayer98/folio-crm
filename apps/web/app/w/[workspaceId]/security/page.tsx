import type { Metadata } from "next";
import { AccountSecurity } from "../../../../features/account/public";

export const metadata: Metadata = { title: "Security · Folio CRM" };

export default function SecurityPage() {
  return <AccountSecurity />;
}
