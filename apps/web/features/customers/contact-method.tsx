"use client";
import type { ReactNode } from "react";

/**
 * D62: "email or phone" is required as a group, so the pair is one fieldset whose legend carries the red `*` (D56)
 * and a hint; neither input is marked required on its own. A missing pair shows one error for the group. Used by the
 * contact and lead forms.
 */
export function ContactMethodGroup({
  idPrefix,
  error,
  children,
}: {
  idPrefix: string;
  error?: string | undefined;
  children: ReactNode;
}) {
  const hintId = `${idPrefix}-contact-method-hint`;
  const errorId = `${idPrefix}-contact-method-error`;
  return (
    <fieldset aria-describedby={error ? errorId : hintId} className="m-0 grid min-w-0 gap-3 border-0 p-0">
      <legend className="label-required mb-2 p-0 text-sm font-semibold">Email or phone</legend>
      {children}
      {error ? (
        <span role="alert" id={errorId} className="text-sm text-danger">
          {error}
        </span>
      ) : (
        <span id={hintId} className="text-sm text-ink-muted">
          Enter an email address, a phone number or both.
        </span>
      )}
    </fieldset>
  );
}
