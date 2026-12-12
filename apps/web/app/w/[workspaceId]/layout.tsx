import type { ReactNode } from "react";
import { GlobalSearch } from "../../../features/analytics/public";
import { AppShell } from "../../../features/tenancy/app-shell";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <AppShell search={<GlobalSearch />}>{children}</AppShell>;
}
