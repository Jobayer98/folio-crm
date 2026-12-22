"use client";
import { cn } from "../../lib/cn";
import { RadioGroup, RadioGroupItem } from "../ui/radio-group";

type Option<V extends string> = { value: V; label: string; description?: string | undefined; disabled?: boolean | undefined };

/** A labelled radio group shown as selectable rows. The legend carries the red `*` when a choice is required. */
export function RadioGroupField<V extends string>({
  name,
  legend,
  value,
  options,
  onChange,
  required,
  disabled,
  hint,
  className,
  listClassName,
}: {
  name: string;
  legend: string;
  value: V;
  options: ReadonlyArray<Option<V>>;
  onChange: (value: V) => void;
  required?: boolean | undefined;
  disabled?: boolean | undefined;
  hint?: string | undefined;
  className?: string | undefined;
  /** Layout of the choices, such as two columns from 768 px. */
  listClassName?: string | undefined;
}) {
  return (
    <fieldset
      className={cn("m-0 grid min-w-0 gap-2 border-0 p-0", className)}
      disabled={disabled}
      aria-describedby={hint ? `${name}-hint` : undefined}
    >
      <legend id={`${name}-legend`} className={cn("mb-2 p-0 text-meta font-medium text-ink", required && "label-required")}>
        {legend}
      </legend>
      <RadioGroup
        name={name}
        value={value}
        onValueChange={(next) => onChange(next as V)}
        required={required}
        disabled={disabled}
        aria-labelledby={`${name}-legend`}
        className={cn("grid gap-2", listClassName)}
      >
        {options.map((option) => {
          const id = `${name}-${option.value}`;
          const checked = option.value === value;
          return (
            <label
              key={option.value}
              htmlFor={id}
              className={cn(
                "flex min-w-0 cursor-pointer items-start gap-2.5 rounded-control border border-border bg-surface px-3 py-2.5 text-sm hover:border-ink-muted",
                checked && "border-action bg-action-tint hover:border-action",
                (option.disabled || disabled) && "cursor-not-allowed opacity-60",
              )}
            >
              <RadioGroupItem id={id} value={option.value} disabled={option.disabled} className="mt-0.5" />
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium text-ink">{option.label}</span>
                {option.description && <span className="text-xs text-ink-muted">{option.description}</span>}
              </span>
            </label>
          );
        })}
      </RadioGroup>
      {hint && (
        <span id={`${name}-hint`} className="text-meta text-ink-subtle">
          {hint}
        </span>
      )}
    </fieldset>
  );
}
