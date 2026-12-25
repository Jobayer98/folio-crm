import { notFound } from "next/navigation";
import { UserPage } from "../../../../../features/users/user-page";
import { isUserTab } from "../../../../../features/users/tabs";

export default async function Page({ params }: { params: Promise<{ tab: string }> }) {
  const { tab } = await params;
  if (!isUserTab(tab)) notFound();
  return <UserPage tab={tab} />;
}
