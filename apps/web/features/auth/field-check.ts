"use client";
import { loginInput, registration } from "@folio/contracts/auth";
import { longEnough, passwordRule } from "@folio/contracts/platform-settings";
import type { FieldErrors, FieldValues, Path, UseFormReturn } from "react-hook-form";
import { afterGesture } from "../../lib/after-gesture";

type Rule = (value: string) => true | string;

/**
 * Registers a field that is checked when the user leaves it (after the gesture that moved focus) and again on submit;
 * once an error shows, it updates as the user types. Same behaviour as the customer and lead forms.
 */
export function fieldChecker<T extends FieldValues>(form: Pick<UseFormReturn<T>, "register" | "trigger" | "formState">) {
  const errors: FieldErrors<T> = form.formState.errors;
  return (field: Path<T>, rule: Rule) =>
    form.register(field, {
      validate: (value: unknown) => rule(typeof value === "string" ? value : ""),
      onBlur: () => afterGesture(() => void form.trigger(field)),
      onChange: () => {
        if (errors[field]) void form.trigger(field);
      },
    });
}

function firstIssue(result: { success: boolean; error?: { issues: { message: string }[] } }, fallback: string) {
  return result.success || (result.error?.issues[0]?.message ?? fallback);
}

/** The same rules the API applies (@folio/contracts), so the field says exactly what the server would reject. */
export const rules = {
  name: (value: string) => firstIssue(registration.shape.name.safeParse(value), "Enter your name."),
  email: (value: string) => firstIssue(registration.shape.email.safeParse(value), "Enter a valid email address."),
  /** `minLength` is what the operator asks for, from `usePlatform`. */
  newPassword: (minLength: number) => (value: string) => longEnough(value, minLength) || passwordRule(minLength),
  /**
   * Sign in: asks for a value first, then applies the same length rule as the submit-time contract check. The two must
   * agree: the blur check also runs right after a click on the submit button, and a looser rule would clear the
   * submit-time error it just set.
   */
  currentPassword: (value: string) =>
    value.length === 0 ? "Enter your password." : firstIssue(loginInput.shape.password.safeParse(value), "Use 12 to 128 characters."),
  matches: (other: () => string) => (value: string) => value === other() || "Passwords must match.",
};
