import type { Metadata } from "next";
import { EraseWorkspace } from "../../../../../features/tenancy/erase-workspace";

export const metadata: Metadata = { title: "Erase workspace" };

export default function EraseWorkspacePage() {
  return <EraseWorkspace />;
}
