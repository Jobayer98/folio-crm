import { PageHeader } from "../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../components/shared/page-skeleton";
import { times } from "../../../../components/shared/skeletons";
import { Skeleton } from "../../../../components/ui/skeleton";

// Route loading boundary for the exports list: its title and the table's rows.
export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader title="Exports" description="Lists you exported. Large exports are kept here for a few days; only you can download them." />
      <div className="grid gap-2" aria-hidden="true">
        {times(4).map((place) => (
          <Skeleton key={place} className="h-12 rounded-control" />
        ))}
      </div>
    </PageSkeleton>
  );
}
