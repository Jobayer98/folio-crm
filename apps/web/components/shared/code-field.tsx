"use client";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";
import { FormField } from "./form-field";

type Props = Omit<ComponentProps<typeof FormField>, "value" | "onChange" | "type" | "inputMode" | "autoComplete" | "maxLength"> & {
  value: string;
  onChange: (digits: string) => void;
};

/** The six digits of an authenticator app. Takes them as apps show them, with a space in the middle, and offers what the phone suggests. */
export function CodeField({ value, onChange, className, ...props }: Props) {
  return (
    <FormField
      {...props}
      required
      inputMode="numeric"
      autoComplete="one-time-code"
      // Room for pasting "482 913"; only six digits are kept.
      maxLength={12}
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
      className={cn("tabular-nums tracking-[0.3em]", className)}
    />
  );
}
