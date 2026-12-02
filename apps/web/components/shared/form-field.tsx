import type { ComponentProps } from "react";

type Props = ComponentProps<"input"> & { id: string; label: string; error?: string | undefined };
export function FormField({ id, label, error, ...props }: Props) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        {...props}
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <span role="alert" id={`${id}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}
