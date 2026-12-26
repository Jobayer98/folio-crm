"use client";
import { CircleAlert, Eye, EyeOff } from "lucide-react";
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { Icon } from "./ui";

interface FieldProps {
  label: string;
  hint?: string;
  error?: string | undefined;
  className?: string;
}

/** Label, control, hint and message, tied together for screen readers. */
function Field({ label, hint, error, className, required, children }: FieldProps & { required?: boolean | undefined; children: (ids: { id: string; "aria-describedby": string | undefined; "aria-invalid": true | undefined }) => ReactNode }) {
  const id = useId();
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <div className={`field ${className ?? ""}`}>
      <label htmlFor={id}>
        {label}
        {required && (
          <span className="req" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children({ id, "aria-describedby": described || undefined, "aria-invalid": error ? true : undefined })}
      {hint && (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
      {error && (
        <span className="error-text" id={`${id}-error`}>
          <Icon of={CircleAlert} />
          {error}
        </span>
      )}
    </div>
  );
}

const field = ({ label, hint, error, className }: FieldProps) => ({ label, ...(hint && { hint }), error, ...(className && { className }) });

/** `before` and `after` are units that stand beside what is typed. */
export const TextField = ({ label, hint, error, className, inputClass, before, after, ...input }: FieldProps & Omit<ComponentProps<"input">, "className"> & { inputClass?: string; before?: string; after?: string }) => (
  <Field {...field({ label, error, ...(hint && { hint }), ...(className && { className }) })} required={input.required}>
    {(ids) => {
      const control = <input {...input} {...ids} className={`input ${inputClass ?? ""}`} />;
      if (!before && !after) return control;
      return (
        <div className="input-group">
          {before && <span className="addon">{before}</span>}
          {control}
          {after && <span className="addon">{after}</span>}
        </div>
      );
    }}
  </Field>
);

export const TextArea = ({ label, hint, error, className, ...input }: FieldProps & Omit<ComponentProps<"textarea">, "className">) => (
  <Field {...field({ label, error, ...(hint && { hint }), ...(className && { className }) })} required={input.required}>
    {(ids) => <textarea {...input} {...ids} className="textarea" />}
  </Field>
);

export const SelectField = ({ label, hint, error, className, children, ...input }: FieldProps & Omit<ComponentProps<"select">, "className">) => (
  <Field {...field({ label, error, ...(hint && { hint }), ...(className && { className }) })} required={input.required}>
    {(ids) => (
      <select {...input} {...ids} className="select">
        {children}
      </select>
    )}
  </Field>
);

export function PasswordField({ label, hint, error, className, ...input }: FieldProps & Omit<ComponentProps<"input">, "className" | "type">) {
  const [shown, setShown] = useState(false);
  return (
    <Field {...field({ label, error, ...(hint && { hint }), ...(className && { className }) })} required={input.required}>
      {(ids) => (
        <div className="input-group">
          <input {...input} {...ids} type={shown ? "text" : "password"} className="input" />
          <button type="button" className="btn btn-icon addon-btn" aria-pressed={shown} aria-label={`Show ${label.toLowerCase()}`} onClick={() => setShown(!shown)}>
            <Icon of={shown ? EyeOff : Eye} />
          </button>
        </div>
      )}
    </Field>
  );
}

export const Switch = ({ label, ...input }: { label: string } & Omit<ComponentProps<"input">, "type">) => (
  <span className="switch">
    {/* biome-ignore lint/a11y/useAriaPropsForRole: a checkbox tells its own state. */}
    <input {...input} type="checkbox" role="switch" aria-label={label} />
    <span />
  </span>
);
