"use client";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ChangeEvent, ComponentProps } from "react";
import { DayPicker, type DropdownProps } from "react-day-picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

/** Month and year choosers as shadcn selects, in place of the library's native ones. */
function Dropdown({ options, value, onChange, "aria-label": label }: DropdownProps) {
  return (
    <Select
      value={String(value)}
      onValueChange={(next) => next && onChange?.({ target: { value: next } } as ChangeEvent<HTMLSelectElement>)}
    >
      <SelectTrigger aria-label={label} className="h-8 w-auto gap-1 px-2 text-sm font-medium">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options?.map((option) => (
          <SelectItem key={option.value} value={String(option.value)} disabled={option.disabled}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Chevron({ orientation }: { orientation?: "up" | "down" | "left" | "right" }) {
  const Icon = orientation === "left" ? ChevronLeft : ChevronRight;
  return <Icon className="size-4" aria-hidden="true" />;
}

const navButton =
  "pointer-events-auto inline-grid size-8 cursor-pointer place-items-center rounded-control border-0 bg-transparent p-0 text-ink-muted hover:bg-surface-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-40";

/** shadcn Calendar (react-day-picker) in the app's tokens. */
export function Calendar(props: ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      showOutsideDays
      weekStartsOn={1}
      captionLayout="dropdown"
      classNames={{
        root: "relative w-fit",
        months: "grid gap-4",
        month: "grid gap-2",
        month_caption: "flex h-8 items-center justify-center px-9",
        dropdowns: "flex items-center gap-1",
        nav: "pointer-events-none absolute inset-x-0 top-0 flex h-8 items-center justify-between",
        button_previous: navButton,
        button_next: navButton,
        month_grid: "border-collapse",
        weekday: "size-9 p-0 text-xs font-medium text-ink-subtle",
        day: "p-0 text-center",
        day_button:
          "size-9 cursor-pointer rounded-control border-0 bg-transparent p-0 font-sans text-sm text-inherit hover:bg-surface-muted disabled:cursor-not-allowed disabled:hover:bg-transparent",
        today: "font-semibold text-action",
        selected: "[&>button]:bg-action [&>button]:text-on-brand [&>button]:hover:bg-action-hover",
        outside: "text-ink-subtle",
        disabled: "opacity-40",
        hidden: "invisible",
      }}
      components={{ Dropdown, Chevron }}
      {...props}
    />
  );
}
