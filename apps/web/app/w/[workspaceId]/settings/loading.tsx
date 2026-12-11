import { PageHeader } from "../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../components/shared/page-skeleton";
import { GeneralFieldsSkeleton } from "../../../../features/tenancy/general-settings";

// Route loading boundary for General settings: the settings tabs stay mounted above it.
export default function Loading() {
  return (
    <PageSkeleton className="max-w-content gap-8">
      <PageHeader level={2} title="General" description="Name, currency, time zone and phone defaults for this workspace." />
      <GeneralFieldsSkeleton />
    </PageSkeleton>
  );
}
