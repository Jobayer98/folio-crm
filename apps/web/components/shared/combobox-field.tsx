"use client";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { Popover } from "radix-ui";
import { type KeyboardEvent, useId, useMemo, useRef, useState } from "react";
import { cn } from "../../lib/cn";

export interface ComboboxOption {
  value: string;
  label: string;
  /** Muted text after the label, such as a role or a calling code. Also searched. */
  detail?: string;
}

/**
 * Searchable single choice (hand-built ARIA combobox, no new dependency). A button shows the current choice; opening it
 * shows a search box and a filtered listbox in a popover that fits the viewport (scrolls inside, never the page), so
 * long lists such as 249 countries stay usable on a 320 px phone. Keyboard: Arrow keys move, Enter chooses, Escape
 * closes and returns focus to the button. Screen readers get combobox, listbox and option roles with
 * aria-activedescendant.
 *
 * With `onQueryChange` the options come from the caller (a server search such as the company picker): the field
 * reports what is typed and shows the options as given, `loading` while they load, and `selectedLabel` for a chosen
 * value that the current options do not include.
 */
export function ComboboxField({
  id,
  label,
  value,
  onChange,
  options,
  placeholder = "Choose",
  searchPlaceholder = "Search",
  emptyText = "No matches.",
  hint,
  error,
  disabled,
  required,
  hideLabel,
  className,
  onQueryChange,
  loading,
  selectedLabel,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly ComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  hint?: string | undefined;
  error?: string | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  /** Keeps the label for screen readers only, for compact toolbars. */
  hideLabel?: boolean;
  className?: string;
  /** Searches outside the field: called with the search text; `options` are then shown unfiltered. */
  onQueryChange?: ((query: string) => void) | undefined;
  /** The caller's options are loading. */
  loading?: boolean | undefined;
  /** Shown for a value that is not among the current options. */
  selectedLabel?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const selected =
    options.find((option) => option.value === value) ??
    (value && selectedLabel ? { value, label: selectedLabel } : undefined);
  const matches = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle || onQueryChange) return options;
    return options.filter((option) =>
      `${option.label} ${option.detail ?? ""}`.toLocaleLowerCase().includes(needle),
    );
  }, [options, query, onQueryChange]);
  const describedBy =
    [required && `${id}-required`, hint && !error && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") ||
    undefined;

  const show = (next: boolean) => {
    setOpen(next);
    setQuery("");
    onQueryChange?.("");
    setActive(Math.max(0, options.findIndex((option) => option.value === value)));
  };
  const choose = (option: ComboboxOption) => {
    onChange(option.value);
    setOpen(false);
  };
  const move = (index: number) => {
    const next = Math.min(Math.max(index, 0), matches.length - 1);
    setActive(next);
    listRef.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") move(active + 1);
    else if (event.key === "ArrowUp") move(active - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(matches.length - 1);
    else if (event.key === "Enter") {
      const option = matches[active];
      if (option) choose(option);
    } else return;
    event.preventDefault();
  };

  return (
    <div className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <label htmlFor={id} className={cn("text-meta font-medium text-ink", required && "label-required", hideLabel && "sr-only")}>
        {label}
      </label>
      <Popover.Root open={open} onOpenChange={show}>
        <Popover.Trigger asChild>
          <button
            id={id}
            type="button"
            disabled={disabled}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            className="flex h-(--control-height) w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-control border border-border bg-surface px-3 text-left font-sans text-[length:inherit] text-ink hover:border-ink-muted disabled:cursor-not-allowed disabled:bg-surface-muted aria-invalid:border-danger"
          >
            <span className={cn("min-w-0 truncate", !selected && "text-ink-subtle")}>
              {selected ? selected.label : placeholder}
              {selected?.detail && <span className="text-ink-muted"> {selected.detail}</span>}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={4}
            collisionPadding={8}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (event.currentTarget as HTMLElement).querySelector("input")?.focus();
            }}
            className="motion-popover z-popover grid w-[max(var(--radix-popover-trigger-width),min(20rem,calc(100vw-1rem)))] max-w-[calc(100vw-1rem)] gap-1 rounded-surface border border-border-subtle bg-surface p-1 shadow-overlay"
          >
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
              <input
                type="text"
                role="combobox"
                aria-label={`${label}: search`}
                aria-expanded="true"
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={matches[active] ? `${listId}-${active}` : undefined}
                placeholder={searchPlaceholder}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  onQueryChange?.(event.target.value);
                  setActive(0);
                }}
                onKeyDown={onKey}
                className="h-(--control-height) w-full min-w-0 rounded-control border border-border-subtle bg-surface-subtle pr-3 pl-9 font-sans text-[length:inherit] text-ink outline-none focus:border-action"
              />
            </div>
            <div
              ref={listRef}
              id={listId}
              role="listbox"
              aria-label={label}
              aria-busy={loading || undefined}
              className="max-h-[min(18rem,calc(var(--radix-popover-content-available-height,21.5rem)-3.5rem))] overflow-y-auto overscroll-contain"
            >
              {(matches.length === 0 || loading) && (
                <p className="m-0 px-3 py-2 text-sm text-ink-muted">{loading ? "Searching…" : emptyText}</p>
              )}
              {matches.map((option, index) => (
                <div
                  key={option.value}
                  id={`${listId}-${index}`}
                  data-index={index}
                  role="option"
                  tabIndex={-1}
                  aria-selected={option.value === value}
                  // Focus stays in the search box (aria-activedescendant); options take the pointer and Enter.
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => choose(option)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") choose(option);
                  }}
                  onMouseMove={() => setActive(index)}
                  className={cn(
                    "flex min-h-10 cursor-pointer items-center gap-2 rounded-item px-3 py-2 text-sm text-ink",
                    index === active && "bg-surface-muted",
                  )}
                >
                  <Check
                    className={cn("size-4 shrink-0 text-action", option.value !== value && "invisible")}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {option.label}
                    {option.detail && <span className="text-ink-muted"> {option.detail}</span>}
                  </span>
                </div>
              ))}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {required && (
        <span id={`${id}-required`} className="sr-only">
          Required.
        </span>
      )}
      {hint && !error && (
        <span id={`${id}-hint`} className="text-meta text-ink-subtle">
          {hint}
        </span>
      )}
      {error && (
        <span role="alert" id={`${id}-error`} className="text-meta text-danger">
          {error}
        </span>
      )}
    </div>
  );
}
