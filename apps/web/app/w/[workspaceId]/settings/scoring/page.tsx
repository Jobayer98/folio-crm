import type { Metadata } from "next";
import { ScoringSettings } from "../../../../../features/leads/public";

export const metadata: Metadata = { title: "Lead scoring" };

export default function ScoringPage() {
  return <ScoringSettings />;
}
