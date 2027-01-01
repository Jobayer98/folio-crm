"use client";
import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";

/** Figures side by side, divided by hairlines also where they wrap. */
export function FigureRow({ children }: { children: ReactNode }) {
  return (
    <dl className="m-0 grid grid-cols-2 overflow-hidden rounded-surface border border-border-subtle bg-surface lg:grid-cols-4 [&>div]:-mt-px [&>div]:-ml-px [&>div]:border-t [&>div]:border-l [&>div]:border-border-subtle">
      {children}
    </dl>
  );
}

/** One figure with its meaning behind a button. Without a value it shows a dash, and `note` says why. */
export function Figure({ label, definition, value, note }: { label: string; definition: string; value: string | null; note: string }) {
  return (
    <div className="grid min-w-0 content-start gap-1 p-4 md:p-5">
      <dt className="flex min-w-0 items-center gap-1 text-meta text-ink-muted">
        <span className="min-w-0">{label}</span>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`What ${label.toLowerCase()} means`}
              className="inline-grid size-6 shrink-0 cursor-pointer place-items-center rounded-control border-0 bg-transparent p-0 text-ink-subtle hover:bg-surface-muted hover:text-ink"
            >
              <Info className="size-3.5" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 text-ink-muted" aria-label={label}>
            {definition}
          </PopoverContent>
        </Popover>
      </dt>
      <dd className="m-0 text-lg font-semibold tracking-tight text-ink tabular-nums [overflow-wrap:anywhere] md:text-xl">
        {value ?? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">No figure.</span>
          </>
        )}
      </dd>
      <dd className="m-0 text-xs text-ink-subtle">{note}</dd>
    </div>
  );
}
