import type { Metadata } from "next";
import { Dashboard } from "../../../../features/reports/public";

export const metadata: Metadata = { title: "Dashboard · Folio CRM" };

export default function DashboardPage() {
  return <Dashboard />;
}
