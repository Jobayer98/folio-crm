"use client";
import { type KeyboardEvent, useLayoutEffect, useRef } from "react";
import { cn } from "../../lib/cn";
import { scrollToShow } from "../../lib/scroll-to-show";

export interface TabItem<T extends string> {
  id: T;
  label: string;
  /** Shown after the label once known, such as how many tasks wait. */
  count?: string | undefined;
}

/**
 * WAI-ARIA tabs: arrow keys move between them. They stay in one row, which scrolls sideways where it does not fit.
 * The panels are the caller's: each needs `role="tabpanel"`, the ID `{idPrefix}-panel-{id}` and `aria-labelledby="{idPrefix}-tab-{id}"`.
 */
export function Tabs<T extends string>({
  idPrefix,
  label,
  tabs,
  value,
  onChange,
}: {
  idPrefix: string;
  label: string;
  tabs: readonly TabItem<T>[];
  value: T;
  onChange: (tab: T) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const shown = tabs.length;
  // Not `scrollIntoView`, which would also scroll the page down to tabs further below.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run again when the tabs change.
  useLayoutEffect(() => {
    const node = row.current;
    const tab = document.getElementById(`${idPrefix}-tab-${value}`);
    if (!node || !tab) return;
    const show = () => {
      node.scrollLeft = scrollToShow({ scrolled: node.scrollLeft, width: node.clientWidth }, { start: tab.offsetLeft, width: tab.offsetWidth });
    };
    show();
    // A phone that is turned makes the row narrower.
    const resized = new ResizeObserver(show);
    resized.observe(node);
    return () => resized.disconnect();
  }, [idPrefix, value, shown]);
  const onKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = tabs[(tabs.findIndex((tab) => tab.id === value) + step + tabs.length) % tabs.length];
    if (!next) return;
    onChange(next.id);
    document.getElementById(`${idPrefix}-tab-${next.id}`)?.focus();
  };
  return (
    <div
      ref={row}
      role="tablist"
      aria-label={label}
      // The line is a shadow inside: a row that scrolls would cut off a tab that lies over its border.
      className="tab-row relative flex min-w-0 gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--border-subtle)] [scrollbar-width:none]"
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          id={`${idPrefix}-tab-${tab.id}`}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          aria-controls={`${idPrefix}-panel-${tab.id}`}
          tabIndex={value === tab.id ? 0 : -1}
          onKeyDown={onKey}
          onClick={() => onChange(tab.id)}
          className={cn(
            "h-10 shrink-0 cursor-pointer whitespace-nowrap focus-visible:-outline-offset-2 border-0 border-b-2 border-transparent bg-transparent px-3 font-sans text-sm font-medium text-ink-muted hover:text-ink",
            value === tab.id && "border-action text-ink",
          )}
        >
          {tab.label}
          {tab.count !== undefined && (
            <>
              {/* A real space, so the tab is announced as "Unassigned 2". */ " "}
              <span className="ml-0.5 font-normal text-ink-subtle tabular-nums">{tab.count}</span>
            </>
          )}
        </button>
      ))}
    </div>
  );
}
