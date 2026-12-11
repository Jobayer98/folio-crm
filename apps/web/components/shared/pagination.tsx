"use client";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../../lib/cn";

/**
 * The page numbers to show: all of them up to 7, else the first, the last and the neighbours of the current page,
 * with "…" for each gap. At most 7 entries, so the bar fits a 320 px screen.
 */
export function pageItems(current: number, count: number): Array<number | "gap"> {
  if (count <= 7) return Array.from({ length: count }, (_, index) => index + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, "gap", count];
  if (current >= count - 3) return [1, "gap", count - 4, count - 3, count - 2, count - 1, count];
  return [1, "gap", current - 1, current, current + 1, "gap", count];
}

/**
 * Numbered pagination: Previous, page numbers with gaps, Next. The current page is marked with `aria-current="page"`;
 * every control is a real button with a name ("Page 3", "Next page").
 */
export function Pagination({
  page,
  count,
  onPage,
  disabled,
  label = "Pages",
}: {
  page: number;
  count: number;
  onPage: (page: number) => void;
  disabled?: boolean;
  label?: string;
}) {
  if (count <= 1) return null;
  const button =
    "inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-control border border-transparent bg-transparent px-2 font-sans text-meta font-medium text-ink-muted tabular-nums transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-subtle hover:text-ink disabled:cursor-not-allowed disabled:text-ink-subtle disabled:opacity-60 disabled:hover:bg-transparent motion-reduce:transition-none max-md:h-10 max-md:min-w-10";
  return (
    <nav aria-label={label}>
      <ul className="m-0 flex list-none flex-wrap items-center gap-1 p-0">
        <li>
          <button
            type="button"
            className={cn(button, "px-2.5")}
            aria-label="Previous page"
            disabled={disabled || page <= 1}
            onClick={() => onPage(page - 1)}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
        </li>
        {pageItems(page, count).map((item, index) =>
          item === "gap" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: at most two gaps, positioned by their neighbours.
            <li key={`gap-${index}`} aria-hidden="true" className="px-1 text-sm text-ink-subtle">
              …
            </li>
          ) : (
            <li key={item}>
              <button
                type="button"
                aria-label={`Page ${item}`}
                aria-current={item === page ? "page" : undefined}
                disabled={disabled && item !== page}
                onClick={() => item !== page && onPage(item)}
                className={cn(
                  button,
                  item === page && "bg-action-tint text-action-ink hover:bg-action-tint hover:text-action-ink",
                )}
              >
                {item}
              </button>
            </li>
          ),
        )}
        <li>
          <button
            type="button"
            className={cn(button, "px-2.5")}
            aria-label="Next page"
            disabled={disabled || page >= count}
            onClick={() => onPage(page + 1)}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </nav>
  );
}
