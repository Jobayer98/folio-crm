"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { resetInput, verification } from "@folio/contracts/auth";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SubmitButton } from "../../components/shared/submit-button";
import { AuthFooter, AuthLayout } from "../../features/auth/auth-layout";
import { AuthStatusView } from "../../features/auth/auth-status-view";
import { fieldChecker, rules } from "../../features/auth/field-check";
import { useAccountMutation } from "../../features/auth/mutation";
import { PasswordRequirements } from "../../features/auth/password-requirements";
import { announceSessionChange } from "../../features/auth/session";
import { AuthFailure, authMessage, authReference } from "../../features/auth/transport";
import { useFocusRefused } from "../../lib/focus";
import { usePlatform } from "../../lib/platform-context";

const requestLink = (
  <Link className="primary-action" href="/forgot-password">
    Request a new link
  </Link>
);

export default function ResetPassword() {
  const [token, setToken] = useState<string | null>(null);
  const [complete, setComplete] = useState(false);
  useEffect(() => {
    function readLink() {
      const result = verification.safeParse({
        token: new URLSearchParams(location.hash.slice(1)).get("token"),
      });
      setComplete(false);
      setToken(result.success ? result.data.token : "");
    }
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);
  return (
    <AuthLayout>
      {complete ? (
        <AuthStatusView
          tone="success"
          title="Password updated"
          focusHeading
          message="You’ve been signed out on all devices. Sign in again with your new password."
          actions={
            <Link href="/login" className="primary-action">
              Sign in
            </Link>
          }
        />
      ) : token === null ? (
        <>
          <h1>Reset your password</h1>
          <p role="status" className="auth-intro">
            Reading reset link…
          </p>
        </>
      ) : !token ? (
        <AuthStatusView
          tone="error"
          title="This reset link is incomplete"
          message="Open the complete reset link from your email."
          actions={requestLink}
        />
      ) : (
        <ResetForm
          key={token}
          token={token}
          onComplete={() => {
            window.history.replaceState(null, "", "/reset-password");
            setToken("");
            setComplete(true);
            // A reset ends every session: other tabs re-check, and this tab forgets the identity it knew.
            announceSessionChange({ here: true });
          }}
        />
      )}
    </AuthLayout>
  );
}

function ResetForm({ token, onComplete }: { token: string; onComplete: () => void }) {
  const mutation = useAccountMutation();
  const { passwordMinLength } = usePlatform();
  const formElement = useRef<HTMLFormElement>(null);
  const focusRefused = useFocusRefused(mutation.isPending, () => formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? null);
  const form = useForm<{ password: string; confirmation: string }>({
    defaultValues: { password: "", confirmation: "" },
  });
  const {
    handleSubmit,
    setError,
    getValues,
    watch,
    formState: { errors },
  } = form;
  const checked = fieldChecker(form);
  if (mutation.error instanceof AuthFailure && mutation.error.code === "INVALID_RESET")
    return (
      <AuthStatusView
        tone="error"
        title="This reset link can’t be used"
        focusHeading
        message={authMessage(mutation.error)}
        actions={requestLink}
      />
    );
  return (
    <>
      <header className="auth-header">
        <h1>Reset your password</h1>
        <p className="auth-intro">Choose a new password. Updating it signs you out on all devices.</p>
      </header>
      <form
        noValidate
        ref={formElement}
        onSubmit={handleSubmit(({ password, confirmation }) => {
          const result = resetInput.safeParse({ token, password });
          if (!result.success) {
            setError("password", { message: "Use 12 to 128 characters." }, { shouldFocus: true });
            return;
          }
          if (password !== confirmation) {
            setError("confirmation", { message: "Passwords must match." }, { shouldFocus: true });
            return;
          }
          mutation.mutate({ route: "reset-password", input: result.data }, {
            onSuccess: onComplete,
            onError: (error) => {
              if (!(error instanceof AuthFailure) || !error.details.password) return;
              setError("password", { message: error.details.password });
              focusRefused();
            },
          });
        })}
      >
        {mutation.isError && <ErrorState message={authMessage(mutation.error)} requestId={authReference(mutation.error)} />}
        <FormField
          id="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          hint={<PasswordRequirements value={watch("password")} />}
          {...checked("password", rules.newPassword(passwordMinLength))}
          error={errors.password?.message}
        />
        <FormField
          id="confirmation"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          required
          {...checked(
            "confirmation",
            rules.matches(() => getValues("password")),
          )}
          error={errors.confirmation?.message}
        />
        <SubmitButton pending={mutation.isPending} pendingLabel="Updating…">
          Update password
        </SubmitButton>
      </form>
      <AuthFooter>
        <Link href="/login">Back to sign in</Link>
      </AuthFooter>
    </>
  );
}
