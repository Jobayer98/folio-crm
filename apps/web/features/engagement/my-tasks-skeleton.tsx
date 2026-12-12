import { TextSkeleton, times, widthAt } from "../../components/shared/skeletons";
import { Skeleton } from "../../components/ui/skeleton";

/** Task rows as they load: the checkbox, a title and the record under it. */
export function TaskListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="grid gap-2">
      <TextSkeleton className="w-24" />
      <div className="grid overflow-hidden rounded-surface border border-border-subtle bg-surface">
        {times(rows).map((row) => (
          <div key={row} className="flex items-start gap-3 border-t border-border-subtle px-4 py-3 first:border-t-0">
            <Skeleton className="mt-0.5 size-4.5 rounded-inline" />
            <div className="grid min-w-0 flex-1 gap-1">
              <TextSkeleton className={widthAt(row)} />
              <TextSkeleton line="h-4" className="w-36" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
