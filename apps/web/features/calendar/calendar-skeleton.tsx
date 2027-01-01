import { PageHeader } from "../../components/shared/page-header";
import { PageSkeleton } from "../../components/shared/page-skeleton";
import { ControlSkeleton, TextSkeleton, shortWidthAt, times, widthAt } from "../../components/shared/skeletons";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { calendarPage, weekdays } from "./labels";
import type { CalendarView } from "./range";

const card = "rounded-surface border border-border-subtle bg-surface";

function TabsSkeleton() {
  return (
    <div className="flex gap-1 overflow-hidden shadow-[inset_0_-1px_0_var(--border-subtle)]">
      {calendarPage.tabs.map((tab, place) => (
        <span key={tab.id} className={cn("flex h-10 shrink-0 items-center whitespace-nowrap border-b-2 border-transparent px-3 text-sm font-medium text-ink-muted", place === 0 && "border-action text-ink")}>
          {tab.label}
        </span>
      ))}
    </div>
  );
}

export function CalendarToolbarSkeleton() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Skeleton className="h-(--control-height) w-18" />
      <TextSkeleton className="w-48" />
      <div className="segmented md:ml-auto">
        {calendarPage.views.map(({ value, label }) => (
          <span key={value} aria-current={value === "week" ? "page" : undefined} className="segmented-item">
            {label}
          </span>
        ))}
      </div>
      <ControlSkeleton kind="select" text="My calendar" className="w-52 max-w-full" />
    </div>
  );
}

/** The grid of the view that loads; on phones every view is a list. */
export function CalendarSkeleton({ view }: { view: CalendarView }) {
  const columns = view === "day" ? 1 : 7;
  return (
    <div aria-hidden="true">
      <div className={cn(card, "hidden overflow-hidden md:block")}>
        {view === "month" ? (
          <div className="grid grid-cols-7">
            {times(35).map((cell) => (
              <div key={cell} className="grid h-28 content-start gap-2 border-t border-l border-border-subtle p-2">
                <TextSkeleton line="h-4" className="w-6" />
                {cell % 3 === 0 && <Skeleton className="h-5 w-full" />}
              </div>
            ))}
          </div>
        ) : (
          <div className="grid" style={{ gridTemplateColumns: `4rem repeat(${columns}, minmax(0, 1fr))` }}>
            <div className="border-b border-border-subtle" />
            {times(columns).map((column) => (
              <div key={column} className="flex h-11 items-center border-b border-l border-border-subtle p-2">
                <TextSkeleton className="w-14" />
              </div>
            ))}
            <div className="h-140" />
            {times(columns).map((column) => (
              <div key={column} className="relative h-140 border-l border-border-subtle">
                <Skeleton className="absolute inset-x-1 h-12" style={{ top: `${3 + ((column * 5) % 9) * 2.5}rem` }} />
              </div>
            ))}
          </div>
        )}
      </div>
      <div className={cn(card, "grid overflow-hidden md:hidden")}>
        {times(5).map((row) => (
          <div key={row} className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 border-t border-border-subtle px-4 py-3 first:border-t-0">
            <TextSkeleton className="w-14" />
            <div className="grid">
              <TextSkeleton className={widthAt(row)} />
              <TextSkeleton line="h-4" className={shortWidthAt(row)} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function WorkingHoursSkeleton() {
  return (
    <div aria-hidden="true" className="grid max-w-record gap-5">
      <TextSkeleton className="w-80 max-w-full" />
      <div className="grid max-w-sm gap-1.5">
        <span className="label-required text-meta font-medium text-ink">Time zone</span>
        <ControlSkeleton kind="select" />
      </div>
      <div className={cn(card, "grid overflow-hidden")}>
        {weekdays.map((day) => (
          <div key={day} className="grid gap-3 border-t border-border-subtle px-5 py-3 first:border-t-0 md:grid-cols-[11rem_minmax(0,1fr)]">
            <div className="flex h-(--control-height) items-center gap-3">
              <Skeleton className="h-5 w-9 rounded-full" />
              <span className="text-sm font-medium text-ink">{day}</span>
            </div>
            <div className="flex items-center gap-2 max-md:hidden">
              <ControlSkeleton className="w-28" />
              <ControlSkeleton className="w-28" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ConnectedCalendarsSkeleton() {
  return (
    <div aria-hidden="true" className={cn(card, "grid max-w-work grid-cols-1 overflow-hidden")}>
      {times(2).map((row) => (
        <div key={row} className="flex items-center gap-4 border-t border-border-subtle px-4 py-3 first:border-t-0">
          <Skeleton className="size-8" />
          <div className="grid min-w-0 flex-1 grid-cols-1">
            <TextSkeleton className="w-48 max-w-full" />
            <TextSkeleton line="h-4" className="w-32" />
          </div>
          <ControlSkeleton className="w-24" />
        </div>
      ))}
    </div>
  );
}

/** What replaces the page area at once when the link is followed. */
export function CalendarPageSkeleton() {
  return (
    <PageSkeleton>
      <PageHeader title={calendarPage.title} description={calendarPage.description} />
      <div aria-hidden="true" className="grid gap-6">
        <TabsSkeleton />
        <CalendarToolbarSkeleton />
      </div>
      <CalendarSkeleton view="week" />
    </PageSkeleton>
  );
}

export function BookingPagesSkeleton() {
  return (
    <div aria-hidden="true" className="grid max-w-work grid-cols-1 gap-4">
      {times(2).map((row) => (
        <div key={row} className={cn(card, "grid gap-3 px-4 py-4")}>
          <div className="flex items-center gap-3">
            <TextSkeleton className="w-28" />
            <Skeleton className="h-5.5 w-20" />
            <ControlSkeleton className="ml-auto w-20" />
          </div>
          <TextSkeleton className="w-64 max-w-full" />
        </div>
      ))}
    </div>
  );
}
