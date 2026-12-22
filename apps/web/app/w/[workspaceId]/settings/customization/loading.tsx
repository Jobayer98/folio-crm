import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { CustomizationSkeleton, FieldsSkeleton, customizationDescription } from "../../../../../features/customization/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader level={2} title="Customization" description={customizationDescription} />
      <div className="grid gap-8">
        <FieldsSkeleton />
        <CustomizationSkeleton />
      </div>
    </PageSkeleton>
  );
}
