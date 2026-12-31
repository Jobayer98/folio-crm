import { BackSkeleton, BadgeSkeleton, PersonSkeleton, TextSkeleton, shortWidthAt, times, widthAt } from "../../components/shared/skeletons";
import { Skeleton } from "../../components/ui/skeleton";

/** The rows of the list, before the first answer. */
export const RequestsSkeleton = () => (
  <div aria-hidden="true" className="overflow-hidden rounded-surface border border-border-subtle bg-surface">
    {times(4).map((row) => (
      <div key={row} className="grid gap-x-6 gap-y-2 border-t border-border-subtle px-4 py-3 first:border-t-0 md:grid-cols-[2fr_1fr_1fr_1fr] md:items-center">
        <div className="grid">
          <TextSkeleton className={widthAt(row)} />
          <TextSkeleton line="h-4" className="w-16" />
        </div>
        <BadgeSkeleton />
        <TextSkeleton className={shortWidthAt(row)} />
        <PersonSkeleton />
      </div>
    ))}
  </div>
);

/** A request's title and first messages. */
export const RequestSkeleton = () => (
  <div aria-hidden="true" className="grid gap-6">
    <BackSkeleton label="Support" />
    <div className="grid gap-2">
      <TextSkeleton line="h-7" className="w-72 max-w-full" />
      <TextSkeleton className="w-48" />
    </div>
    <div className="rounded-surface border border-border-subtle bg-surface">
      {times(2).map((row) => (
        <div key={row} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3 border-t border-border-subtle p-4 first:border-t-0">
          <Skeleton className="size-8 rounded-full" />
          <div className="grid gap-1">
            <TextSkeleton className="w-40" />
            <TextSkeleton className="w-full" />
            <TextSkeleton className={widthAt(row)} />
          </div>
        </div>
      ))}
    </div>
  </div>
);

/** The panel with who has access now, and the table of earlier requests. */
export const AccessSkeleton = () => (
  <div aria-hidden="true" className="grid gap-6">
    <div className="grid gap-3 rounded-surface border border-border-subtle bg-surface p-4">
      <TextSkeleton className="w-48" />
      {times(4).map((row) => (
        <TextSkeleton key={row} className={widthAt(row)} />
      ))}
      <TextSkeleton className="w-40" />
    </div>
    <div className="rounded-surface border border-border-subtle bg-surface">
      {times(3).map((row) => (
        <div key={row} className="border-t border-border-subtle px-4 py-3 first:border-t-0">
          <TextSkeleton className={widthAt(row)} />
        </div>
      ))}
    </div>
  </div>
);
