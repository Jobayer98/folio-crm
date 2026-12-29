import { notFound } from "next/navigation";
import { ProviderPage } from "../../../../../features/providers/provider-page";
import { isProviderTab } from "../../../../../features/providers/tabs";

export default async function Page({ params }: { params: Promise<{ tab: string }> }) {
  const { tab } = await params;
  if (!isProviderTab(tab)) notFound();
  return <ProviderPage tab={tab} />;
}
