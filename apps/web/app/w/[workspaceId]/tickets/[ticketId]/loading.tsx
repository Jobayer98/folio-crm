import { RecordPageSkeleton } from "../../../../../components/shared/page-skeleton";
import { TicketSkeleton } from "../../../../../features/tickets/public";

export default function Loading() {
  return (
    <RecordPageSkeleton back="Tickets">
      <TicketSkeleton />
    </RecordPageSkeleton>
  );
}
