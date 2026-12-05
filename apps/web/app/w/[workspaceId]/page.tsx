import type { Metadata } from "next";
import { WorkspaceHome } from "../../../features/tenancy/workspace-home";

export const metadata: Metadata = { title: "Home · Folio CRM" };

export default function WorkspaceHomePage() {
  return <WorkspaceHome />;
}
