import { validPassword } from "@folio/contracts/auth";
import { Circle, CircleCheck } from "lucide-react";

/**
 * The password policy as the backend enforces it (`validPassword` in @folio/contracts: 12 to 128 characters, counted
 * as characters rather than bytes; no character-class rules). Shown as the field's hint, so it is read with the field;
 * it is not a live region, so typing does not announce on every key.
 */
export function PasswordRequirements({ value }: { value: string }) {
  const met = validPassword(value);
  return (
    <span className={met ? "password-rule password-rule--met" : "password-rule"}>
      {met ? <CircleCheck aria-hidden="true" /> : <Circle aria-hidden="true" />}
      <span className="sr-only">{met ? "Requirement met: " : "Requirement: "}</span>
      Use 12 to 128 characters.
    </span>
  );
}
