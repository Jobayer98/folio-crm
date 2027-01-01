import type { Metadata } from "next";
import { SupportAccessSettings } from "../../../../../features/support/public";

export const metadata: Metadata = { title: "Support access" };

export default function SupportAccessPage() {
  return <SupportAccessSettings />;
}
