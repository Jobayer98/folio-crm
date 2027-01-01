"use client";
import { mfaCode } from "@folio/contracts/auth";
import { useState, type ReactNode } from "react";
import { CodeField } from "../../components/shared/code-field";
import { ErrorState } from "../../components/shared/error-state";
import { ApiFailure, failureMessage, failureReference } from "../tenancy/public";

/** A form that sends one code of the authenticator app. `children` are its buttons. */
export function CodeForm({ id, error, pending, onCode, children }: {
  id: string;
  /** Why the last code failed. */
  error: unknown;
  pending: boolean;
  onCode: (code: string) => void;
  children: ReactNode;
}) {
  const [code, setCode] = useState("");
  // What was typed since the last answer: an old refusal does not stand beside a new code.
  const [touched, setTouched] = useState(false);
  const [invalid, setInvalid] = useState<string>();
  const refused = error instanceof ApiFailure && error.code === "INVALID_CODE";
  const shown = !pending && !touched;
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const parsed = mfaCode.safeParse(code);
        if (!parsed.success) return setInvalid(parsed.error.issues[0]?.message);
        setInvalid(undefined);
        setTouched(false);
        onCode(parsed.data);
      }}
    >
      {error !== null && !refused && shown && <ErrorState message={failureMessage(error)} requestId={failureReference(error)} />}
      <CodeField
        id={id}
        label="6-digit code"
        autoFocus
        // Not disabled, which would take the focus away from whoever has to type the next code.
        readOnly={pending}
        value={code}
        onChange={(next) => {
          setCode(next);
          setTouched(true);
          setInvalid(undefined);
        }}
        error={invalid ?? (refused && shown ? failureMessage(error) : undefined)}
      />
      {children}
    </form>
  );
}
