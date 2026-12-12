import { ControlSkeleton, PersonSkeleton, TextSkeleton, shortWidthAt, times, widthAt } from "../../components/shared/skeletons";

export function EntriesSkeleton() {
  return (
    <div aria-hidden="true" className="overflow-hidden rounded-surface border border-border-subtle bg-surface">
      {times(8).map((row) => (
        <div
          key={row}
          className="grid gap-2 border-t border-border-subtle py-3 pr-4 pl-13 first:border-t-0 lg:grid-cols-[12rem_10rem_minmax(0,1fr)_10rem] lg:items-center"
        >
          <TextSkeleton className="w-36" />
          <PersonSkeleton />
          <TextSkeleton className={widthAt(row)} />
          <TextSkeleton className={shortWidthAt(row)} />
        </div>
      ))}
    </div>
  );
}

const filters = [
  ["Kind of record", "Any record", "md:w-44"],
  ["Member", "Anyone", "md:w-60"],
  ["From", "YYYY-MM-DD", "md:w-40"],
  ["To", "YYYY-MM-DD", "md:w-40"],
] as const;

/** The filters and the entries, in their places. */
export function AuditSkeleton() {
  return (
    <div className="grid min-w-0 gap-4">
      <div aria-hidden="true" className="flex flex-wrap gap-3">
        {filters.map(([label, text, width]) => (
          <div key={label} className={`grid w-full gap-1.5 ${width}`}>
            <span className="text-meta font-medium text-ink">{label}</span>
            <ControlSkeleton kind="select" text={text} />
          </div>
        ))}
      </div>
      <EntriesSkeleton />
    </div>
  );
}
