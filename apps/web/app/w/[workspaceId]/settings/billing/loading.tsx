import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { BillingSkeleton, billingDescription } from "../../../../../features/billing/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader level={2} title="Billing" description={billingDescription} />
      <BillingSkeleton />
    </PageSkeleton>
  );
}
