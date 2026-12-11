import { RecordPageSkeleton } from "../../../../../components/shared/page-skeleton";
import { DealSkeleton } from "../../../../../features/sales/public";

export default function Loading() {
  return (
    <RecordPageSkeleton back="Deals">
      <DealSkeleton />
    </RecordPageSkeleton>
  );
}
