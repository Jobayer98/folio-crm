import { PageHeader } from "../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../components/shared/page-skeleton";
import { times } from "../../../../components/shared/skeletons";
import { Skeleton } from "../../../../components/ui/skeleton";

// Route loading boundary for the notifications page: its title, the list and the preferences.
export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader title="Notifications" description="New ones appear here as they happen." />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]" aria-hidden="true">
        <div className="grid gap-2">
          {times(5).map((place) => (
            <Skeleton key={place} className="h-14 rounded-control" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-surface" />
      </div>
    </PageSkeleton>
  );
}
