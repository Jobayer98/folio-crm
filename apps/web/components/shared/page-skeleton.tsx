import { Skeleton } from "../ui/skeleton";
import { LoadingStatus } from "./loading-status";

/**
 * Route-level loading content (`loading.tsx`): what replaces the page area at once when a link is followed, while the
 * next page's code and payload arrive. The shell around it (sidebar, header, settings tabs) stays mounted. Shaped
 * like a page header and its first block, the part every workspace page starts with; the page then shows its own
 * data skeleton. Never used for data loading inside a page.
 */
export function PageSkeleton() {
  return (
    <div className="grid max-w-work grid-cols-1 gap-5" aria-busy="true">
      <LoadingStatus label="Loading page" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <Skeleton className="h-(--control-height) w-28" />
      </div>
      <Skeleton className="h-64 rounded-surface" />
    </div>
  );
}
