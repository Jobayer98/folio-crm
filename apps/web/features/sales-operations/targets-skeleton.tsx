import { PageHeader } from "../../components/shared/page-header";
import { PageSkeleton } from "../../components/shared/page-skeleton";
import { MenuSkeleton, PersonSkeleton, SegmentsSkeleton, TextSkeleton, shortWidthAt, times } from "../../components/shared/skeletons";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { targetsPage } from "./target-labels";

const card = "rounded-surface border border-border-subtle bg-surface";

export function TargetsToolbarSkeleton() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <SegmentsSkeleton labels={targetsPage.kinds.map((kind) => kind.label)} />
      {/* Between the two arrows, which are as wide as a control is high. */}
      <div className="mx-[calc(var(--control-height)+0.25rem)] grid h-(--control-height) min-w-40 content-center justify-items-center">
        <TextSkeleton className="w-16" />
        <TextSkeleton className="w-32" line="h-4" />
      </div>
    </div>
  );
}

export function TargetsSkeleton() {
  return (
    <div aria-hidden="true">
      <div className={cn(card, "hidden min-w-0 overflow-hidden md:block")}>
        <table className="w-full border-separate border-spacing-0 text-left text-sm">
          <thead className="text-xs font-medium text-ink-subtle [&_th]:shadow-[inset_0_-1px_0_var(--border-subtle)]">
            <tr>
              {targetsPage.columns.map((label, place) => (
                <th key={label} className={cn("px-4 py-2.5 font-medium", (place === 1 || place === 2) && "text-right", place === 3 && "w-2/5")}>
                  {label}
                </th>
              ))}
              <th className="w-14 px-2 py-2.5" />
            </tr>
          </thead>
          <tbody className="[&_tr:last-child>td]:border-b-0">
            {times(5).map((row) => (
              <tr key={row} className="align-middle [&>td]:border-b [&>td]:border-border-subtle">
                <td className="px-4 py-3">
                  <PersonSkeleton className={shortWidthAt(row)} />
                </td>
                <td className="px-4 py-3">
                  <TextSkeleton className="ml-auto w-24" />
                  <TextSkeleton className="ml-auto w-14" line="h-4" />
                </td>
                <td className="px-4 py-3">
                  <TextSkeleton className="ml-auto w-20" />
                </td>
                <td className="px-4 py-3">
                  <ProgressSkeleton />
                </td>
                <td className="px-2 py-2">
                  <MenuSkeleton />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={cn(card, "grid overflow-hidden md:hidden")}>
        {times(4).map((row) => (
          <div key={row} className="grid gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
            <PersonSkeleton className={shortWidthAt(row)} />
            <TextSkeleton className="w-48" />
            <ProgressSkeleton />
          </div>
        ))}
      </div>
    </div>
  );
}

function ProgressSkeleton() {
  return (
    <div className="grid gap-1.5">
      <div className="flex justify-between gap-3">
        <TextSkeleton className="w-10" />
        <TextSkeleton className="w-24" />
      </div>
      <Skeleton className="h-1.5 w-full rounded-full" />
    </div>
  );
}

/** What replaces the page area at once when the link is followed. */
export function TargetsPageSkeleton() {
  return (
    <PageSkeleton>
      <PageHeader title={targetsPage.title} description={targetsPage.description} />
      <div aria-hidden="true">
        <TargetsToolbarSkeleton />
      </div>
      <TargetsSkeleton />
    </PageSkeleton>
  );
}
