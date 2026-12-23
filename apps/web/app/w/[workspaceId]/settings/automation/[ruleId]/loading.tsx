import { PageSkeleton } from "../../../../../../components/shared/page-skeleton";
import { RuleBuilderSkeleton } from "../../../../../../features/automation/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <RuleBuilderSkeleton />
    </PageSkeleton>
  );
}
