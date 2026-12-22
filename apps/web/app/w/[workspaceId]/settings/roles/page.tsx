import type { Metadata } from "next";
import { RolesSettings } from "../../../../../features/tenancy/roles-settings";

export const metadata: Metadata = { title: "Roles & permissions · Folio CRM" };

export default function RolesPage() {
  return <RolesSettings />;
}
