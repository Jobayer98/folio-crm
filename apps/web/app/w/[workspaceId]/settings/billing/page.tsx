import type { Metadata } from "next";
import { BillingSettings } from "../../../../../features/billing/public";

export const metadata: Metadata = { title: "Billing" };

export default function BillingPage() {
  return <BillingSettings />;
}
