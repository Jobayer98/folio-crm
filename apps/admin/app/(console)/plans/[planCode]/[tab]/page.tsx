import { notFound } from "next/navigation";
import { PlanPage } from "../../../../../features/plans/plan-page";
import { isPlanTab } from "../../../../../features/plans/tabs";

export default async function Page({ params }: { params: Promise<{ tab: string }> }) {
  const { tab } = await params;
  if (!isPlanTab(tab)) notFound();
  return <PlanPage tab={tab} />;
}
