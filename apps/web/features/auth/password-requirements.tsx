"use client";
import { longEnough, passwordRule } from "@folio/contracts/platform-settings";
import { Circle, CircleCheck } from "lucide-react";
import { usePlatform } from "../../lib/platform-context";

/**
 * The password policy as the API enforces it: the length an operator asks for, counted in characters rather than bytes,
 * and no character-class rules. Shown as the field's hint, so it is read with the field; it is not a live region, so
 * typing does not announce on every key.
 */
export function PasswordRequirements({ value }: { value: string }) {
  const { passwordMinLength } = usePlatform();
  const met = longEnough(value, passwordMinLength);
  return (
    <span className={met ? "password-rule password-rule--met" : "password-rule"}>
      {met ? <CircleCheck aria-hidden="true" /> : <Circle aria-hidden="true" />}
      <span className="sr-only">{met ? "Requirement met: " : "Requirement: "}</span>
      {passwordRule(passwordMinLength)}
    </span>
  );
}
