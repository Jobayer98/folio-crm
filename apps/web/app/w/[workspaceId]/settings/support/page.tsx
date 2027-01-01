import type { Metadata } from "next";
import { SupportSettings } from "../../../../../features/tickets/public";

export const metadata: Metadata = { title: "Support settings" };

export default function SupportSettingsPage() {
  return <SupportSettings />;
}
