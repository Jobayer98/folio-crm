import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { ScoringSkeleton, scoringDescription } from "../../../../../features/leads/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader level={2} title="Lead scoring" description={scoringDescription} />
      <ScoringSkeleton />
    </PageSkeleton>
  );
}
