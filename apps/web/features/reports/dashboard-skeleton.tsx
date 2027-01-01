import { PageHeader } from "../../components/shared/page-header";
import { PageSkeleton } from "../../components/shared/page-skeleton";
import { ControlSkeleton, TextSkeleton, shortWidthAt, times, widthAt } from "../../components/shared/skeletons";
import { Skeleton } from "../../components/ui/skeleton";

const panel = "rounded-surface border border-border-subtle bg-surface";
const metricNames = [
  ["Open pipeline value", "Weighted forecast", "Won value", "Win rate"],
  ["Average deal size", "Sales cycle", "Lead conversion"],
] as const;

const supportFigureNames = ["Tickets", "First reply", "Time to solve", "Targets met"] as const;

export function ToolbarSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-3">
      <div className="flex flex-wrap items-start gap-3">
        <ControlSkeleton kind="select" text="This month" className="w-full md:w-44" />
        <ControlSkeleton kind="select" text="Everyone you can see" className="w-full md:w-60" />
      </div>
      <TextSkeleton className="w-72" />
    </div>
  );
}

/** Bars of a chart still to come. */
export function ChartSkeleton({ title }: { title: string }) {
  return (
    <div aria-hidden="true" className={`grid content-start gap-4 p-5 ${panel}`}>
      <p className="m-0 flex h-9 items-center text-sm font-semibold text-ink">{title}</p>
      {times(4).map((row) => (
        <div key={row} className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-3">
          <TextSkeleton className={shortWidthAt(row)} />
          <Skeleton className="h-7" />
        </div>
      ))}
    </div>
  );
}

/** The team report's table, a row for each member still to come. */
export function TeamSkeleton() {
  return (
    <div aria-hidden="true" className={`grid content-start gap-4 p-5 ${panel}`}>
      <p className="m-0 text-sm font-semibold text-ink">Team</p>
      {times(5).map((row) => (
        <div key={row} className="grid grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))] items-center gap-3">
          <TextSkeleton className={widthAt(row)} />
          {times(3).map((place) => (
            <TextSkeleton key={place} className={shortWidthAt(row + place)} />
          ))}
        </div>
      ))}
    </div>
  );
}

function SupportTableSkeleton({ title, rows }: { title: string; rows: number }) {
  return (
    <div className={`grid content-start gap-4 p-5 ${panel}`}>
      <p className="m-0 text-sm font-semibold text-ink">{title}</p>
      {times(rows).map((row) => (
        <div key={row} className="grid grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))] items-center gap-3">
          <TextSkeleton className={widthAt(row)} />
          {times(3).map((place) => (
            <TextSkeleton key={place} className={shortWidthAt(row + place)} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** The support report: its four figures and its two tables. */
export function SupportReportSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-4">
      <div className={`grid grid-cols-2 lg:grid-cols-4 ${panel}`}>
        {supportFigureNames.map((name, place) => (
          <div key={name} className="grid min-w-0 grid-cols-1 content-start gap-1 p-4 md:p-5">
            <span className="text-meta text-ink-muted">{name}</span>
            <TextSkeleton line="h-8" className="w-28" />
            <TextSkeleton line="h-4" className={shortWidthAt(place)} />
          </div>
        ))}
      </div>
      <SupportTableSkeleton title="By priority" rows={4} />
      <SupportTableSkeleton title="By assignee" rows={3} />
    </div>
  );
}

export function ClosedSkeleton() {
  return (
    <div aria-hidden="true" className={`grid content-start gap-4 p-5 ${panel}`}>
      <p className="m-0 flex h-9 items-center text-sm font-semibold text-ink">Closed in this period</p>
      {times(3).map((row) => (
        <div key={row} className="flex items-center justify-between gap-3">
          <TextSkeleton className={widthAt(row)} />
          <TextSkeleton className="w-16" />
        </div>
      ))}
    </div>
  );
}

/** The figures, the chart and the closed deals, with their names in place. */
export function DashboardContentSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-4">
      {metricNames.map((row) => (
        <div key={row[0]} className={`grid grid-cols-2 lg:grid-cols-4 ${panel}`}>
          {row.map((name, place) => (
            <div key={name} className="grid min-w-0 grid-cols-1 content-start gap-1 p-4 md:p-5">
              <span className="text-meta text-ink-muted">{name}</span>
              <TextSkeleton line="h-8" className="w-28" />
              <TextSkeleton line="h-4" className={shortWidthAt(place)} />
            </div>
          ))}
        </div>
      ))}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <ChartSkeleton title="Open pipeline by stage" />
        <ClosedSkeleton />
      </div>
    </div>
  );
}

export function DashboardPageSkeleton() {
  return (
    <PageSkeleton>
      <PageHeader title="Dashboard" description="How your pipeline is doing." />
      <ToolbarSkeleton />
      <DashboardContentSkeleton />
    </PageSkeleton>
  );
}

export function ReportsPageSkeleton() {
  return (
    <PageSkeleton>
      <PageHeader title="Reports" description="How deals move through your pipelines, where your leads come from, and how your team and your support are doing." />
      <ToolbarSkeleton />
      <ChartSkeleton title="Open pipeline by stage" />
    </PageSkeleton>
  );
}
