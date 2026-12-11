import { Columns3, GripVertical, List } from "lucide-react";
import { PageHeader } from "../../components/shared/page-header";
import { PageSkeleton } from "../../components/shared/page-skeleton";
import {
  ButtonSkeleton,
  ControlSkeleton,
  ListToolbarSkeleton,
  MenuSkeleton,
  PersonSkeleton,
  TableSkeleton,
  TextSkeleton,
  times,
  widthAt,
} from "../../components/shared/skeletons";
import { dealList } from "./columns";

/** Cards per placeholder column: a pipeline usually thins out towards its end. */
const cardCounts = [3, 2, 2, 1, 1];

/**
 * The board before its deals arrive: each column's header and cards. `titles` are the stage names once the pipeline is
 * known.
 */
export function BoardColumnsSkeleton({ titles }: { titles?: readonly string[] }) {
  return (
    <div aria-hidden="true" className="flex gap-3 overflow-hidden">
      {times(titles?.length ?? cardCounts.length).map((place) => (
        <div key={place} className="flex w-66 shrink-0 flex-col rounded-surface bg-surface-subtle">
          <div className="grid gap-2 px-3 pt-3 pb-2">
            <div className="flex items-center justify-between gap-2">
              {titles ? (
                <span className="min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">{titles[place]}</span>
              ) : (
                <TextSkeleton className="w-24" />
              )}
              <TextSkeleton line="h-4" className="w-8 shrink-0" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <TextSkeleton line="h-6" className="w-24" />
              <TextSkeleton line="h-4" className="w-12" />
            </div>
            <div className="h-[3px] rounded-full bg-border-subtle" />
          </div>
          <div className="grid min-h-80 content-start gap-2 px-2 pb-2">
            {times(cardCounts[place % cardCounts.length] ?? 1).map((card) => (
              <div key={card} className="grid gap-2 rounded-control border border-border-subtle bg-surface p-3">
                <div className="flex items-center gap-1">
                  <GripVertical className="-ml-1 size-4 shrink-0 text-border" />
                  <div className="min-w-0 flex-1">
                    <TextSkeleton className={widthAt(place + card)} />
                  </div>
                  <MenuSkeleton className="-mr-1 size-6" />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <TextSkeleton className="w-20" />
                  <TextSkeleton line="h-4" className="w-20" />
                </div>
                <PersonSkeleton />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export type DealsView = "list" | "board";

/** What sits under the list or board switch before the pipelines are known. */
export function DealsViewSkeleton({ view }: { view: DealsView }) {
  return (
    <div aria-hidden="true" className="grid min-w-0 grid-cols-1 gap-4">
      {view === "board" ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <TextSkeleton className="w-48" />
            <ControlSkeleton kind="select" text="Any owner" className="w-full md:w-56" />
          </div>
          <BoardColumnsSkeleton />
        </>
      ) : (
        <>
          <ListToolbarSkeleton shape={dealList} />
          <TableSkeleton {...dealList.table} />
        </>
      )}
    </div>
  );
}

/** The deals route before its page arrives, in the view the address asks for. */
export function DealsPageSkeleton({ view }: { view: DealsView }) {
  return (
    <PageSkeleton>
      <PageHeader
        title="Deals"
        description={view === "board" ? "Open deals by stage, and deals closed in the last 30 days." : "Every deal you can see."}
        actions={
          <div aria-hidden="true" className="flex gap-2">
            <ButtonSkeleton className="w-40" />
            <ButtonSkeleton primary className="w-28" />
          </div>
        }
      />
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <div aria-hidden="true" className="segmented">
          <span aria-current={view === "list" ? "page" : undefined} className="segmented-item">
            <List />
            List
          </span>
          <span aria-current={view === "board" ? "page" : undefined} className="segmented-item">
            <Columns3 />
            Board
          </span>
        </div>
        <DealsViewSkeleton view={view} />
      </div>
    </PageSkeleton>
  );
}
