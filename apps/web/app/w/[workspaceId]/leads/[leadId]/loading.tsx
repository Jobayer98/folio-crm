import { RecordPageSkeleton } from "../../../../../components/shared/page-skeleton";
import { LeadSkeleton } from "../../../../../features/leads/public";

export default function Loading() {
  return (
    <RecordPageSkeleton back="Leads">
      <LeadSkeleton />
    </RecordPageSkeleton>
  );
}
