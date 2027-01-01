import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { SupportSettingsSkeleton, supportSettingsHeader } from "../../../../../features/tickets/public";

export default function Loading() {
  return (
    <PageSkeleton className="max-w-content gap-8">
      <PageHeader level={2} {...supportSettingsHeader} />
      <SupportSettingsSkeleton />
    </PageSkeleton>
  );
}
