import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { MembersSkeleton } from "../../../../../features/tenancy/members-settings";

export default function Loading() {
  return (
    <PageSkeleton className="gap-8">
      <PageHeader level={2} title="Members" description="Everyone in this workspace, their role and their teams." />
      <MembersSkeleton />
    </PageSkeleton>
  );
}
