import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { TeamsSkeleton } from "../../../../../features/tenancy/teams-settings";

export default function Loading() {
  return (
    <PageSkeleton className="gap-8">
      <PageHeader level={2} title="Teams" description="Group members under a manager. A team's managers see the records of everyone in it." />
      <TeamsSkeleton />
    </PageSkeleton>
  );
}
