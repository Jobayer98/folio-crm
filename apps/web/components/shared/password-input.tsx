"use client";
import { Eye, EyeOff } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { Input } from "../ui/input";

type Props = Omit<ComponentProps<"input">, "type"> & {
  id: string;
  /** The field's visible label, used to name the visibility button ("Show password", "Show new password"). */
  label: string;
  icon?: ReactNode;
};

/**
 * A password input with its own visibility button. The button is a native button outside the input's value, so it
 * works by keyboard (Space and Enter), names its effect, and never submits the form. Each field toggles on its own.
 */
export function PasswordInput({ id, label, disabled, icon, ...props }: Props) {
  const [visible, setVisible] = useState(false);
  const name = `${visible ? "Hide" : "Show"} ${label.toLowerCase()}`;
  return (
    <div className="field-control">
      {icon}
      <Input {...props} id={id} disabled={disabled} type={visible ? "text" : "password"} />
      <button
        className="password-toggle"
        type="button"
        aria-controls={id}
        aria-label={name}
        title={name}
        disabled={disabled}
        onClick={() => setVisible(!visible)}
      >
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </button>
    </div>
  );
}
