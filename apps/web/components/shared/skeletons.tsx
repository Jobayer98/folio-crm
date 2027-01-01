import { ChevronLeft, ChevronsUpDown, Ellipsis, Plus, Search } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Skeleton } from "../ui/skeleton";

// Pieces for loading placeholders. A screen's placeholder is built from that screen's own layout: the same containers,
// its fixed words (headings, column names, field labels, filter options), and one of these wherever data will appear.
// All are decorative: the caller marks its region `aria-busy`, announces the load, and hides the rest from screen
// readers.

/** 0 to count - 1: the rows of a placeholder have no identity beyond their place. */
export const times = (count: number) => Array.from({ length: count }, (_, place) => place);

/** Widths that differ row to row, so placeholders read as words rather than stripes. Fixed, not random. */
const widths = ["w-40", "w-32", "w-48", "w-36", "w-44", "w-28"];
const shortWidths = ["w-24", "w-28", "w-20", "w-32", "w-16", "w-24"];
export const widthAt = (place: number) => widths[place % widths.length] as string;
export const shortWidthAt = (place: number) => shortWidths[place % shortWidths.length] as string;

const barHeight = { "h-4": "h-2.5", "h-5": "h-3", "h-6": "h-3.5", "h-7": "h-5", "h-8": "h-6" };

/** A line of text still to come: a bar centred in the height the words will take, so nothing moves when they arrive. */
export function TextSkeleton({ className, line = "h-5" }: { className?: string; line?: keyof typeof barHeight }) {
  return (
    <div className={cn("flex max-w-full items-center", line, className)}>
      <Skeleton className={cn("w-full", barHeight[line])} />
    </div>
  );
}

export function BadgeSkeleton({ className }: { className?: string }) {
  return <Skeleton className={cn("h-5.5 w-16 shrink-0", className)} />;
}

/** A member's initials and name. */
export function PersonSkeleton({ className = "w-24" }: { className?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Skeleton className="size-6 shrink-0 rounded-full" />
      <TextSkeleton className={className} />
    </div>
  );
}

/** A button, in the shape and weight of the one that will appear. `className` sets its width. */
export function ButtonSkeleton({ primary, small, className = "w-24" }: { primary?: boolean; small?: boolean; className?: string }) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-control border px-4",
        small ? "h-8" : "h-(--control-height)",
        primary ? "border-transparent bg-action-tint" : "border-border bg-surface",
        className,
      )}
    >
      <Skeleton className="h-2.5 w-full" />
    </div>
  );
}

/** The menu button at the end of a row or card. */
export function MenuSkeleton({ className }: { className?: string }) {
  return (
    <span className={cn("grid size-8 shrink-0 place-items-center text-border", className)}>
      <Ellipsis className="size-4" />
    </span>
  );
}

/** A search box, select or text field, with the words it starts with. */
export function ControlSkeleton({ text, kind, className }: { text?: string; kind?: "search" | "select"; className?: string }) {
  return (
    <div
      className={cn(
        "flex h-(--control-height) min-w-0 items-center gap-2 rounded-control border border-border bg-surface px-3 text-sm text-ink-subtle",
        className,
      )}
    >
      {kind === "search" && <Search className="size-4 shrink-0" />}
      <span className="min-w-0 flex-1 truncate">{text}</span>
      {kind === "select" && <ChevronsUpDown className="size-4 shrink-0" />}
    </div>
  );
}

/** A labelled form field. */
export function FieldSkeleton({
  label,
  required,
  kind,
  multiline,
  hint,
  className,
}: {
  label: string;
  required?: boolean;
  kind?: "select";
  multiline?: boolean;
  hint?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <span className="text-meta font-medium text-ink">
        {label}
        {required && <span className="text-danger"> *</span>}
      </span>
      {multiline ? <div className="h-20 rounded-control border border-border bg-surface" /> : <ControlSkeleton kind={kind} />}
      {hint && <TextSkeleton line="h-4" className="w-3/5" />}
    </div>
  );
}

/** The segmented switch with its real options, the first one chosen. */
export function SegmentsSkeleton({ labels }: { labels: readonly string[] }) {
  return (
    <div className="segmented">
      {labels.map((label, place) => (
        <span key={label} aria-current={place === 0 ? "page" : undefined} className="segmented-item">
          {label}
        </span>
      ))}
    </div>
  );
}

const card = "rounded-surface border border-border-subtle bg-surface";

/** A record's facts card: its title and field names, with a placeholder for each value. */
export function FactsSkeleton({ title, labels, stacked, wide }: { title: string; labels: readonly string[]; stacked?: boolean; wide?: boolean }) {
  return (
    <div className={cn(card, "p-5")}>
      <p className="m-0 mb-4 text-sm font-semibold text-ink">{title}</p>
      <div className={cn("grid gap-x-6 gap-y-4", !stacked && "md:grid-cols-2", !stacked && !wide && "xl:grid-cols-1")}>
        {labels.map((label, place) => (
          <div key={label} className="min-w-0">
            <span className="block text-xs text-ink-subtle">{label}</span>
            <TextSkeleton className={cn("mt-1", shortWidthAt(place))} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The "‹ Leads" link above a record, before the page can offer it as a link. */
export function BackSkeleton({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-sm font-medium text-ink-muted">
      <ChevronLeft className="size-4" />
      {label}
    </span>
  );
}

/** A record's title block: name, the line of facts under it, and its action buttons. */
export function RecordHeaderSkeleton({ avatar, amount, actions }: { avatar?: boolean; amount?: boolean; actions: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="grid min-w-0 flex-[1_1_20rem] gap-2">
        <div className="flex min-w-0 items-center gap-3">
          {avatar && <Skeleton className="size-11 shrink-0 rounded-full" />}
          <TextSkeleton line="h-7" className="w-56" />
        </div>
        {amount && <TextSkeleton line="h-8" className="w-32" />}
        <div className="flex flex-wrap items-center gap-2">
          <BadgeSkeleton />
          <PersonSkeleton />
          <TextSkeleton className="w-28" />
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
    </div>
  );
}

export type SkeletonColumn = {
  label: string;
  /** Visibility classes matching the real column, such as "hidden lg:table-cell". */
  className?: string;
  /** What the cells hold. The default is a line of text. */
  cell?: "title" | "titleAndDetail" | "person" | "badge" | "amount";
  /** The column the list is sorted by when it opens. */
  sorted?: "asc" | "desc";
};

function Cell({ column, row, place }: { column: SkeletonColumn; row: number; place: number }) {
  switch (column.cell) {
    case "title":
      return <TextSkeleton className={widthAt(row)} />;
    case "titleAndDetail":
      return (
        <div className="grid">
          <TextSkeleton className={widthAt(row)} />
          <TextSkeleton line="h-4" className={shortWidthAt(row + 2)} />
        </div>
      );
    case "person":
      return <PersonSkeleton className={shortWidthAt(row + place)} />;
    case "badge":
      return <BadgeSkeleton className={row % 2 ? "w-20" : "w-16"} />;
    case "amount":
      return <TextSkeleton className="ml-auto w-16" />;
    default:
      return <TextSkeleton className={shortWidthAt(row + place)} />;
  }
}

export type TableShape = {
  columns: readonly SkeletonColumn[];
  /** Whether each row ends in a menu button. */
  actions?: boolean;
  /** What stands under the table: how many rows are shown, and with "pages" also the choice of rows per page. Most tables have neither. */
  foot?: "count" | "pages";
};

/**
 * A list's results before the first answer: the table with its real column names from 768 px, the stacked rows below
 * it, and the line under them when the list has one.
 */
export function TableSkeleton({ columns, actions, foot, rows = 6 }: TableShape & { rows?: number }) {
  const badge = columns.some((column) => column.cell === "badge");
  const amount = columns.some((column) => column.cell === "amount");
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-6">
      <div className={cn(card, "hidden min-w-0 overflow-hidden md:block")}>
        <table className="w-full border-separate border-spacing-0 text-left text-sm">
          <thead className="text-xs font-medium text-ink-muted [&_th]:shadow-[inset_0_-1px_0_var(--border-subtle)]">
            <tr>
              {columns.map((column) => (
                <th key={column.label} className={cn("px-4 py-2.5 font-medium", column.cell === "amount" && "text-right", column.className)}>
                  {column.label}
                  {column.sorted && <span className="ml-1">{column.sorted === "asc" ? "↑" : "↓"}</span>}
                </th>
              ))}
              {actions && <th className="w-14 px-2 py-2.5" />}
            </tr>
          </thead>
          <tbody className="[&_tr:last-child>td]:border-b-0">
            {times(rows).map((row) => (
              <tr key={row} className="align-middle [&>td]:border-b [&>td]:border-border-subtle">
                {columns.map((column, place) => (
                  <td key={column.label} className={cn("px-4 py-3", column.className)}>
                    <Cell column={column} row={row} place={place} />
                  </td>
                ))}
                {actions && (
                  <td className="px-2 py-2">
                    <MenuSkeleton />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={cn(card, "grid overflow-hidden md:hidden")}>
        {times(rows).map((row) => (
          <div key={row} className="flex items-start gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
            <div className="grid min-w-0 flex-1 gap-1">
              <div className="flex items-center justify-between gap-3">
                <TextSkeleton className={widthAt(row)} />
                {amount && <TextSkeleton className="w-16 shrink-0" />}
              </div>
              <TextSkeleton className={shortWidthAt(row + 1)} />
              <div className="flex items-center gap-2">
                {badge && <BadgeSkeleton />}
                <TextSkeleton className={shortWidthAt(row + 3)} />
              </div>
            </div>
            {actions && <MenuSkeleton />}
          </div>
        ))}
      </div>
      {foot && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TextSkeleton className="w-36" />
          {foot === "pages" && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-ink-muted">Rows per page</span>
              <ControlSkeleton kind="select" className="w-20" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export type ListShape = {
  title: string;
  description?: string;
  /** A list without the filter builder. */
  plain?: boolean;
  /** Filter chips above the toolbar. */
  chips?: readonly string[];
  search: string;
  /** The selects after the search box, each with the words it starts with. */
  filters: readonly string[];
  table: TableShape & Required<Pick<TableShape, "foot">>;
};

/** A list's filters, as they look before anything is chosen. */
export function ListToolbarSkeleton({ shape }: { shape: Pick<ListShape, "chips" | "search" | "filters" | "plain"> }) {
  return (
    <div aria-hidden="true" className="grid gap-3">
      {shape.chips && (
        <div className="flex flex-wrap items-center gap-2">
          {shape.chips.map((chip) => (
            <span
              key={chip}
              className="inline-flex h-8 items-center rounded-control border border-border-subtle bg-surface px-3 text-meta font-medium text-ink-muted max-md:h-10"
            >
              {chip}
            </span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <ControlSkeleton kind="search" text={shape.search} className="w-full flex-[1_1_14rem] md:max-w-sm" />
        {shape.filters.map((filter) => (
          <ControlSkeleton key={filter} kind="select" text={filter} className="w-full md:w-48" />
        ))}
        {!shape.plain && (
          <span className="inline-flex h-(--control-height) items-center gap-2 rounded-control border border-dashed border-border bg-surface px-4 text-sm font-medium text-ink">
            <Plus className="size-4" />
            Add filter
          </span>
        )}
        <SegmentsSkeleton labels={["Active", "Archived", "All"]} />
      </div>
    </div>
  );
}
