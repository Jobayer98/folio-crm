import type { Metadata } from "next";
import { ImportsList } from "../../../../features/data-transfer/public";

export const metadata: Metadata = { title: "Imports · Folio CRM" };

export default function ImportsPage() {
  return <ImportsList />;
}
