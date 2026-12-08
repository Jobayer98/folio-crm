import { cn } from "../../lib/cn";

type Option<V extends string> = { value: V; label: string; description?: string | undefined; disabled?: boolean | undefined };

/**
 * A labelled group of native radio buttons, shown as selectable rows (ui-ux §5: radio buttons). Native on purpose:
 * arrow keys move between options and screen readers announce the group, its choice and its position. The legend
 * carries the red `*` when a choice is required (D55).
 */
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
}) {
  return (
    <fieldset
      className={cn("m-0 grid min-w-0 gap-2 border-0 p-0", className)}
      disabled={disabled}
      aria-describedby={hint ? `${name}-hint` : undefined}
    >
      <legend className={cn("mb-2 p-0 text-sm font-semibold", required && "label-required")}>{legend}</legend>
      <div className="grid gap-2">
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
              <input
                id={id}
                type="radio"
                name={name}
                value={option.value}
                checked={checked}
                disabled={option.disabled}
                onChange={() => onChange(option.value)}
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-(--action)"
              />
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium text-ink">{option.label}</span>
                {option.description && <span className="text-xs text-ink-muted">{option.description}</span>}
              </span>
            </label>
          );
        })}
      </div>
      {hint && (
        <span id={`${name}-hint`} className="text-sm text-ink-muted">
          {hint}
        </span>
      )}
    </fieldset>
  );
}
