import type { ReactNode } from "react";
import { MfaGate } from "../../../features/account/public";
import { GlobalSearch } from "../../../features/analytics/public";
import { AnnouncementBanner } from "../../../features/announcements/public";
import { BillingBanner } from "../../../features/billing/public";
import { NotificationBell } from "../../../features/notifications/public";
import { HelpMenu } from "../../../features/support/public";
import { AppShell } from "../../../features/tenancy/app-shell";
import { DemoBanner } from "../../../features/tenancy/public";

const Actions = () => (
  <>
    <HelpMenu />
    <NotificationBell />
  </>
);

/** What Folio tells everyone comes before what concerns this workspace's subscription. */
const Banners = () => (
  <>
    <DemoBanner />
    <AnnouncementBanner />
    <BillingBanner />
  </>
);

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <MfaGate>
      <AppShell search={<GlobalSearch />} actions={<Actions />} banner={<Banners />}>
        {children}
      </AppShell>
    </MfaGate>
  );
}
