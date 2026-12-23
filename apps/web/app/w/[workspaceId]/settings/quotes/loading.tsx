import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { QuoteSettingsSkeleton, quoteSettingsHeader } from "../../../../../features/sales-operations/public";

export default function Loading() {
  return (
    <PageSkeleton className="max-w-content gap-8">
      <PageHeader level={2} {...quoteSettingsHeader} />
      <QuoteSettingsSkeleton />
    </PageSkeleton>
  );
}
