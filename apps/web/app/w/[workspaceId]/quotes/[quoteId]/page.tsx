import type { Metadata } from "next";
import { QuoteDetail } from "../../../../../features/sales-operations/public";

export const metadata: Metadata = { title: "Quote" };

export default function QuotePage() {
  return <QuoteDetail />;
}
