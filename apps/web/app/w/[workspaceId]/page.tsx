import type { Metadata } from "next";
import { WorkspaceHome } from "../../../features/home/public";

export const metadata: Metadata = { title: "Home · Folio CRM" };

export default function WorkspaceHomePage() {
  return <WorkspaceHome />;
}
