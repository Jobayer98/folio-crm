import { notFound } from "next/navigation";
import { BusinessPage } from "../../../../../features/businesses/business-page";
import { isBusinessTab } from "../../../../../features/businesses/tabs";

export default async function Page({ params }: { params: Promise<{ tab: string }> }) {
  const { tab } = await params;
  if (!isBusinessTab(tab)) notFound();
  return <BusinessPage tab={tab} />;
}
