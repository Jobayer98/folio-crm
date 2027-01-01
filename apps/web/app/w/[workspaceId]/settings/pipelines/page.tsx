import type { Metadata } from "next";
import { PipelineSettings } from "../../../../../features/sales/public";

export const metadata: Metadata = { title: "Pipelines" };

export default function PipelinesPage() {
  return <PipelineSettings />;
}
