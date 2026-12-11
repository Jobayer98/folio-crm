import { ChevronsUpDown } from "lucide-react";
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
  /** For filter toolbars, where the first option already says what is being chosen. */
  hideLabel?: boolean;
};

/**
 * Labelled native select. Native on purpose: long code lists keep type-ahead, platform pickers on mobile and
 * screen-reader support without extra dependencies.
 */
export function SelectField({ id, label, options, emptyLabel, hint, error, hideLabel, className, ...props }: Props) {
  // A `required` select shows the red `*` through the label's class.
  const describedBy = [hint && !error && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <label htmlFor={id} className={cn("text-meta font-medium text-ink", props.required && "label-required", hideLabel && "sr-only")}>
        {label}
      </label>
      <div className={cn("relative w-full min-w-0", className)}>
        <select
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={cn(
            "h-(--control-height) w-full min-w-0 cursor-pointer appearance-none rounded-control border border-border bg-surface pr-9 pl-3 font-sans text-[length:inherit] text-ink transition-colors duration-(--motion-fast) ease-standard hover:border-ink-muted motion-reduce:transition-none disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink disabled:opacity-100 aria-invalid:border-danger",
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
        <ChevronsUpDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
      </div>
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
