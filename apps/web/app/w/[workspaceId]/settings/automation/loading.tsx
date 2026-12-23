import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { AutomationSkeleton, automationDescription } from "../../../../../features/automation/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader level={2} title="Automation" description={automationDescription} />
      <AutomationSkeleton />
    </PageSkeleton>
  );
}
