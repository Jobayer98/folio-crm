import { RecordPageSkeleton } from "../../../../../components/shared/page-skeleton";
import { CompanySkeleton } from "../../../../../features/customers/public";

export default function Loading() {
  return (
    <RecordPageSkeleton back="Companies">
      <CompanySkeleton />
    </RecordPageSkeleton>
  );
}
