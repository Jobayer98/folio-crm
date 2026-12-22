import { PageHeader } from "../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../components/shared/page-skeleton";
import { MyMailboxSkeleton } from "../../../../features/communication/public";

// Route loading boundary for "My mailbox": its title, what Folio keeps, and the list.
export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader title="My mailbox" description="Connect your work mailbox, and email with your contacts and leads appears on their records." />
      <MyMailboxSkeleton />
    </PageSkeleton>
  );
}
