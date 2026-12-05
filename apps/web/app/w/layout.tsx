import type { ReactNode } from "react";
import { ShellSkeleton } from "../../features/tenancy/app-shell";
import { SignedIn } from "../../features/tenancy/session";

// One session gate and query cache for every workspace page, so switching workspace keeps the cache and can
// cancel and drop the previous workspace's entries explicitly (AC-TEN-010).
export default function WorkspaceAreaLayout({ children }: { children: ReactNode }) {
  return <SignedIn fallback={<ShellSkeleton />}>{children}</SignedIn>;
}
