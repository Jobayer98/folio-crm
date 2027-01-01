import type { Metadata } from "next";
import { ExportsList } from "../../../../features/data-transfer/public";

export const metadata: Metadata = { title: "Exports" };

export default function ExportsPage() {
  return <ExportsList />;
}
