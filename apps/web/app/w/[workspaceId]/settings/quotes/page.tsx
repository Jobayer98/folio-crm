import type { Metadata } from "next";
import { QuoteSettings } from "../../../../../features/sales-operations/public";

export const metadata: Metadata = { title: "Quotes" };

export default function QuoteSettingsPage() {
  return <QuoteSettings />;
}
