import type { Metadata } from "next";
import { GeneralSettings } from "../../../../features/tenancy/general-settings";

export const metadata: Metadata = { title: "Settings · Folio CRM" };

export default function SettingsPage() {
  return <GeneralSettings />;
}
