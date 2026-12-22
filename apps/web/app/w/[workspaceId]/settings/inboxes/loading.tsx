import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { InboxesSkeleton, inboxesDescription } from "../../../../../features/communication/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader level={2} title="Inboxes" description={inboxesDescription} />
      <InboxesSkeleton />
    </PageSkeleton>
  );
}
