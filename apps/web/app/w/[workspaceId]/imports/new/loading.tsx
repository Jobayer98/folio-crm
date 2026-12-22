import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { BackSkeleton, ButtonSkeleton, TextSkeleton, times } from "../../../../../components/shared/skeletons";
import { Skeleton } from "../../../../../components/ui/skeleton";

// Route loading boundary for the import wizard: its title, the four steps and a panel, as they will appear.
export default function Loading() {
  return (
    <PageSkeleton>
      <div className="grid gap-3">
        <BackSkeleton label="Back" />
        <PageHeader title="Import" description="Add records from a spreadsheet. Nothing is saved until you confirm." />
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4" aria-hidden="true">
        {times(4).map((place) => (
          <Skeleton key={place} className="h-9 rounded-control" />
        ))}
      </div>
      <div className="grid gap-4 rounded-control border border-border-subtle p-4 md:p-6" aria-hidden="true">
        <TextSkeleton className="w-56" />
        <Skeleton className="h-40 rounded-control" />
        <div className="flex justify-end">
          <ButtonSkeleton primary className="w-40" />
        </div>
      </div>
    </PageSkeleton>
  );
}
