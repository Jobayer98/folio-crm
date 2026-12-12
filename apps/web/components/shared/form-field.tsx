"use client";
import type { ComponentProps, ReactNode } from "react";
import { Input } from "../ui/input";
import { PasswordInput } from "./password-input";

type Props = ComponentProps<"input"> & {
  id: string;
  label: string;
  error?: string | undefined;
  /** Guidance shown under the field; an error replaces it while it shows. A `required` field shows a red `*`. */
  hint?: ReactNode;
  /** A link or button on the label's row, end-aligned (such as "Forgot password?"). It follows the label in tab order. */
  labelAction?: ReactNode;
  /** A decorative icon inside the input, at its start. */
  icon?: ReactNode;
};
export function FormField({ id, label, error, hint, labelAction, icon, type, ...props }: Props) {
  const describedBy =
    [props["aria-describedby"], hint && !error && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") ||
    undefined;
  const labelElement = (
    <label htmlFor={id} className={props.required ? "label-required" : undefined}>
      {label}
    </label>
  );
  return (
    <div className="field">
      {labelAction ? (
        <div className="field-label-row">
          {labelElement}
          {labelAction}
        </div>
      ) : (
        labelElement
      )}
      {type === "password" ? (
        <PasswordInput {...props} icon={icon} id={id} label={label} aria-invalid={Boolean(error)} aria-describedby={describedBy} />
      ) : (
        <div className="field-control">
          {icon}
          <Input {...props} id={id} type={type} aria-invalid={Boolean(error)} aria-describedby={describedBy} />
        </div>
      )}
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
