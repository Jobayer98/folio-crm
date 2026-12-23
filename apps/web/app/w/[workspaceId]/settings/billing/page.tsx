import type { Metadata } from "next";
import { BillingSettings } from "../../../../../features/billing/public";

export const metadata: Metadata = { title: "Billing · Folio CRM" };

export default function BillingPage() {
  return <BillingSettings />;
}
