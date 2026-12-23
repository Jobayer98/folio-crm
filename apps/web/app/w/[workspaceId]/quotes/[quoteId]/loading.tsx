import { RecordPageSkeleton } from "../../../../../components/shared/page-skeleton";
import { QuoteSkeleton } from "../../../../../features/sales-operations/public";

export default function Loading() {
  return (
    <RecordPageSkeleton back="Deals">
      <QuoteSkeleton />
    </RecordPageSkeleton>
  );
}
