import type { ReactNode } from "react";
import { GlobalSearch } from "../../../features/analytics/public";
import { BillingBanner } from "../../../features/billing/public";
import { NotificationBell } from "../../../features/notifications/public";
import { AppShell } from "../../../features/tenancy/app-shell";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell search={<GlobalSearch />} actions={<NotificationBell />} banner={<BillingBanner />}>
      {children}
    </AppShell>
  );
}
