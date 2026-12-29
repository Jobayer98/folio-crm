import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { RequestSkeleton } from "../../../../../features/support/public";

export default function Loading() {
  return (
    <PageSkeleton className="max-w-record">
      <RequestSkeleton />
    </PageSkeleton>
  );
}
