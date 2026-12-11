import type { ReactNode } from "react";
import { ShellSkeleton } from "../../features/tenancy/app-shell";
import { SignedIn } from "../../features/tenancy/session";
import { RouteSkeleton } from "./route-skeleton";

// One session gate and query cache for every workspace page, so switching workspace keeps the cache and can cancel and
// drop the previous workspace's entries explicitly.
export default function WorkspaceAreaLayout({ children }: { children: ReactNode }) {
  const loading = (
    <ShellSkeleton>
      <RouteSkeleton />
    </ShellSkeleton>
  );
  return <SignedIn fallback={loading}>{children}</SignedIn>;
}
