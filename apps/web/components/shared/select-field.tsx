"use client";
import type { Ref } from "react";
import { cn } from "../../lib/cn";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

type Option = { value: string; label: string };
type Props = {
  id: string;
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  options: readonly Option[];
  /** First, empty choice such as "Any source" or "Not set"; its value is the empty string. */
  emptyLabel?: string | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  /** For filter toolbars, where the first option already says what is being chosen. */
  hideLabel?: boolean | undefined;
  required?: boolean | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  onBlur?: (() => void) | undefined;
  ref?: Ref<HTMLButtonElement> | undefined;
};

/** The primitive does not allow an item with an empty value, which is what "no choice" is to callers. */
const NONE = "__none__";

/** A labelled select with its hint and error. Long searchable lists use ComboboxField instead. */
export function SelectField({ id, label, value, onValueChange, options, emptyLabel, hint, error, hideLabel, required, disabled, className, onBlur, ref }: Props) {
  const describedBy = [hint && !error && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      {/* A `required` select shows the red `*` through the label's class. */}
      <label htmlFor={id} className={cn("text-meta font-medium text-ink", required && "label-required", hideLabel && "sr-only")}>
        {label}
      </label>
      <Select
        value={value === "" && emptyLabel !== undefined ? NONE : value}
        // Inside a form the primitive can report "" while its options are being replaced; no real choice is "".
        onValueChange={(next) => next !== "" && onValueChange(next === NONE ? "" : next)}
        required={required}
        disabled={disabled}
      >
        <SelectTrigger
          id={id}
          ref={ref}
          onBlur={onBlur}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={className}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {emptyLabel !== undefined && <SelectItem value={NONE}>{emptyLabel}</SelectItem>}
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
