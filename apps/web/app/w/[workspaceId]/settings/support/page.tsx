import type { Metadata } from "next";
import { SupportSettings } from "../../../../../features/tickets/public";

export const metadata: Metadata = { title: "Support settings · Folio CRM" };

export default function SupportSettingsPage() {
  return <SupportSettings />;
}
