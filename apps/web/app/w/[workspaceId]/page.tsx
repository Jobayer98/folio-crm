import type { Metadata } from "next";
import { WorkspaceHome } from "../../../features/home/public";

export const metadata: Metadata = { title: "Home" };

export default function WorkspaceHomePage() {
  return <WorkspaceHome />;
}
