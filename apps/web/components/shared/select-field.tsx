import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

type Option = { value: string; label: string };
type Props = Omit<ComponentProps<"select">, "children"> & {
  id: string;
  label: string;
  options: readonly Option[];
  /** First, empty choice such as "Choose a currency" or "No default". */
  emptyLabel?: string;
  hint?: string | undefined;
  error?: string | undefined;
};

/**
 * Labelled native select. Native on purpose: long code lists keep type-ahead, platform pickers on mobile and
 * screen-reader support without extra dependencies (DESIGN.md, Components).
 */
export function SelectField({ id, label, options, emptyLabel, hint, error, className, ...props }: Props) {
  // A `required` select shows the red `*` (D55) through the label's class.
  const describedBy = [hint && !error && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="grid min-w-0 content-start gap-2">
      <label htmlFor={id} className={cn("text-sm font-semibold", props.required && "label-required")}>
        {label}
      </label>
      <select
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        className={cn(
          "h-(--control-height) w-full min-w-0 cursor-pointer rounded-control border border-border bg-surface px-3 font-sans text-[length:inherit] text-ink hover:border-ink-muted disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink disabled:opacity-100 aria-invalid:border-danger",
          className,
        )}
        {...props}
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint && !error && (
        <span id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </span>
      )}
      {error && (
        <span role="alert" id={`${id}-error`} className="text-sm text-danger">
          {error}
        </span>
      )}
    </div>
  );
}
