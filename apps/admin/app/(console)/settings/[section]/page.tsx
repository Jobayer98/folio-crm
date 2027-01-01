import { notFound } from "next/navigation";
import { isSection } from "../../../../features/settings/form";
import { SettingsPage } from "../../../../features/settings/settings-page";

export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  // General has the address of the settings themselves.
  if (!isSection(section) || section === "general") notFound();
  return <SettingsPage section={section} />;
}
