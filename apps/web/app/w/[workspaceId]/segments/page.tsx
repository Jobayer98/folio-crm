import type { Metadata } from "next";
import { SegmentsList } from "../../../../features/segments/public";

export const metadata: Metadata = { title: "Segments · Folio CRM" };

export default function SegmentsPage() {
  return <SegmentsList />;
}
