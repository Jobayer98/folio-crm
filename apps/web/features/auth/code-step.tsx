"use client";
import type { components } from "@folio/contracts";
import { mfaCode, recoveryCode } from "@folio/contracts/auth";
import { useEffect, useState } from "react";
import { CodeField } from "../../components/shared/code-field";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SubmitButton } from "../../components/shared/submit-button";
import { Button } from "../../components/ui/button";
import { AuthFailure, authMessage, authReference } from "./transport";

export type CodeProof = Omit<components["schemas"]["VerifyMfaChallengeInput"], "challengeToken">;

const wrong = (left: number) => `That code is not correct. ${left} ${left === 1 ? "attempt" : "attempts"} left.`;

/** The second step of signing in: a code from the authenticator app, or a recovery code when the phone is gone. */
export function CodeStep({ pending, failure, onSubmit, onStartAgain }: {
  pending: boolean;
  /** Why the last try failed; a new object for each try. */
  failure: { cause: unknown } | null;
  onSubmit: (proof: CodeProof) => void;
  onStartAgain: () => void;
}) {
  const [recovery, setRecovery] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const refused = failure?.cause instanceof AuthFailure && failure.cause.code === "INVALID_CODE" ? failure.cause : undefined;

  // A refused code is of no more use, so the field is ready for the next one.
  useEffect(() => {
    if (!refused) return;
    setValue("");
    setError(wrong(refused.attemptsLeft ?? 0));
  }, [refused]);

  const change = (next: string) => {
    setValue(next);
    setError(undefined);
  };
  // Read-only and not disabled while pending, which would take the focus away before the next try.
  const field = { required: true, autoFocus: true, readOnly: pending, value, error } as const;
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const parsed = (recovery ? recoveryCode : mfaCode).safeParse(value);
        if (!parsed.success) return setError(parsed.error.issues[0]?.message);
        setError(undefined);
        onSubmit(recovery ? { recoveryCode: parsed.data } : { code: parsed.data });
      }}
    >
      {failure && !refused && <ErrorState message={authMessage(failure.cause)} requestId={authReference(failure.cause)} />}
      {recovery ? (
        <FormField
          key="recovery"
          id="recovery-code"
          label="Recovery code"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={20}
          hint="One of the 10 codes you saved. Each works once."
          {...field}
          onChange={(event) => change(event.target.value)}
        />
      ) : (
        <CodeField key="code" id="code" label="6-digit code" {...field} onChange={change} />
      )}
      <SubmitButton pending={pending} pendingLabel="Signing in…">
        Sign in
      </SubmitButton>
      <div className="flex flex-wrap justify-between gap-2">
        <Button
          variant="ghost"
          disabled={pending}
          onClick={() => {
            setRecovery(!recovery);
            change("");
          }}
        >
          {recovery ? "Use your authenticator app" : "Use a recovery code"}
        </Button>
        <Button variant="ghost" disabled={pending} onClick={onStartAgain}>
          Start again
        </Button>
      </div>
    </form>
  );
}
