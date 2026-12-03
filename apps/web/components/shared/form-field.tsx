"use client";
import { useState, type ComponentProps } from "react";

type Props = ComponentProps<"input"> & { id: string; label: string; error?: string | undefined };
export function FormField({ id, label, error, type, ...props }: Props) {
  const [visible, setVisible] = useState(false);
  const password = type === "password";
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field-control">
        <input
          {...props}
          id={id}
          type={password && visible ? "text" : type}
          aria-invalid={Boolean(error)}
          aria-describedby={[props["aria-describedby"], error && `${id}-error`].filter(Boolean).join(" ") || undefined}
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
      {error && (
        <span role="alert" id={`${id}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}
