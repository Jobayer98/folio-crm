import type { Metadata } from "next";
import { DepartmentsSettings } from "../../../../../features/tenancy/departments-settings";
import { TeamsSettings } from "../../../../../features/tenancy/teams-settings";

export const metadata: Metadata = { title: "Teams · Folio CRM" };

export default function TeamsPage() {
  return (
    <div className="grid min-w-0 gap-12">
      <TeamsSettings />
      <DepartmentsSettings />
    </div>
  );
}
