import type { Metadata } from "next";
import { EraseWorkspace } from "../../../../../features/tenancy/erase-workspace";

export const metadata: Metadata = { title: "Erase workspace · Folio CRM" };

export default function EraseWorkspacePage() {
  return <EraseWorkspace />;
}
