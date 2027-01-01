import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { AccessSkeleton, accessDescription, accessTitle } from "../../../../../features/support/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader level={2} title={accessTitle} description={accessDescription} />
      <AccessSkeleton />
    </PageSkeleton>
  );
}
