import { RecordPageSkeleton } from "../../../../../components/shared/page-skeleton";
import { ContactSkeleton } from "../../../../../features/customers/public";

export default function Loading() {
  return (
    <RecordPageSkeleton back="Contacts">
      <ContactSkeleton />
    </RecordPageSkeleton>
  );
}
