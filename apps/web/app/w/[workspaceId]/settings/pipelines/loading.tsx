import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { PipelinesSkeleton } from "../../../../../features/sales/public";

export default function Loading() {
  return (
    <PageSkeleton className="gap-8">
      <PageHeader level={2} title="Pipelines" description="Your sales stages and their win probabilities. Deals move through the stages from left to right." />
      <PipelinesSkeleton />
    </PageSkeleton>
  );
}
