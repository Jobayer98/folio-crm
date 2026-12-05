import type { Metadata } from "next";
import { TeamsSettings } from "../../../../../features/tenancy/teams-settings";

export const metadata: Metadata = { title: "Teams · Folio CRM" };

export default function TeamsPage() {
  return <TeamsSettings />;
}
