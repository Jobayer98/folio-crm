import type { ReactNode } from "react";
import { GlobalSearch } from "../../../features/analytics/public";
import { AnnouncementBanner } from "../../../features/announcements/public";
import { BillingBanner } from "../../../features/billing/public";
import { NotificationBell } from "../../../features/notifications/public";
import { AppShell } from "../../../features/tenancy/app-shell";

/** What Folio tells everyone comes before what concerns this workspace's subscription. */
const Banners = () => (
  <>
    <AnnouncementBanner />
    <BillingBanner />
  </>
);

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell search={<GlobalSearch />} actions={<NotificationBell />} banner={<Banners />}>
      {children}
    </AppShell>
  );
}
