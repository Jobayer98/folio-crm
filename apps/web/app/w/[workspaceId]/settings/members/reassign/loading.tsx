import { PageHeader } from "../../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../../components/shared/page-skeleton";
import { BackSkeleton } from "../../../../../../components/shared/skeletons";
import { ReassignSkeleton } from "../../../../../../features/tenancy/reassign-records";

export default function Loading() {
  return (
    <PageSkeleton className="gap-8">
      <div className="grid gap-3">
        <BackSkeleton label="Members" />
        <PageHeader level={2} title="Reassign records" description="Move one member's records and open tasks to a colleague in one step." />
      </div>
      <ReassignSkeleton />
    </PageSkeleton>
  );
}
