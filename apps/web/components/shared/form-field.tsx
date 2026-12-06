"use client";
import { useState, type ComponentProps } from "react";

type Props = ComponentProps<"input"> & {
  id: string;
  label: string;
  error?: string | undefined;
  /** Guidance shown under the field; an error replaces it while it shows. A `required` field shows a red `*` (D55). */
  hint?: string | undefined;
};
export function FormField({ id, label, error, hint, type, ...props }: Props) {
  const [visible, setVisible] = useState(false);
  const password = type === "password";
  return (
    <div className="field">
      <label htmlFor={id} className={props.required ? "label-required" : undefined}>
        {label}
      </label>
      <div className="field-control">
        <input
          {...props}
          id={id}
          type={password && visible ? "text" : type}
          aria-invalid={Boolean(error)}
          aria-describedby={
            [props["aria-describedby"], hint && !error && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined
          }
        />
        {password && (
          <button
            className="password-toggle"
            type="button"
            aria-controls={id}
            aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
            disabled={props.disabled}
            onClick={() => setVisible(!visible)}
          >
            {visible ? "Hide" : "Show"}
          </button>
        )}
      </div>
      {hint && !error && (
        <span className="field-hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
      {error && (
        <span role="alert" id={`${id}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}
