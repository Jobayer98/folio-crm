import type { Metadata } from "next";
import { ExportsList } from "../../../../features/data-transfer/public";

export const metadata: Metadata = { title: "Exports · Folio CRM" };

export default function ExportsPage() {
  return <ExportsList />;
}
