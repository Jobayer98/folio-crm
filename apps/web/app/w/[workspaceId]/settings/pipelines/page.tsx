import type { Metadata } from "next";
import { PipelineSettings } from "../../../../../features/sales/public";

export const metadata: Metadata = { title: "Pipelines · Folio CRM" };

export default function PipelinesPage() {
  return <PipelineSettings />;
}
