import type { Metadata } from "next";
import { ImportsList } from "../../../../features/data-transfer/public";

export const metadata: Metadata = { title: "Imports" };

export default function ImportsPage() {
  return <ImportsList />;
}
