"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { verification } from "@folio/contracts/auth";
import { ErrorState } from "../../components/shared/error-state";
import { AuthLayout } from "../../features/auth/auth-layout";
import { AuthStatusView } from "../../features/auth/auth-status-view";
import { useAccountMutation } from "../../features/auth/mutation";
import { authMessage, authReference, AuthFailure } from "../../features/auth/transport";

export default function Verify() {
  const [token, setToken] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    function readLink() {
      const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
      setVerified(false);
      setToken(verification.safeParse({ token: value }).success ? value : "");
    }
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);
  return (
    <AuthLayout mode="verify">
      {token === null ? (
        <>
          <h1>Verify your email</h1>
          <p role="status" className="auth-intro">
            Reading verification link…
          </p>
        </>
      ) : verified ? (
        <AuthStatusView
          tone="success"
          title="Email verified"
          focusHeading
          message="Your email is verified."
          actions={
            <Link className="primary-action" href="/login">
              Sign in
            </Link>
          }
        />
      ) : !token ? (
        <AuthStatusView
          tone="error"
          title="This verification link is incomplete"
          message="Open the complete verification link from your email."
          actions={
            <Link className="secondary-action" href="/register">
              Go to registration
            </Link>
          }
        />
      ) : (
        <ConfirmEmail
          key={token}
          token={token}
          onVerified={() => {
            window.history.replaceState(null, "", "/verify");
            setToken("");
            setVerified(true);
          }}
        />
      )}
    </AuthLayout>
  );
}

function ConfirmEmail({ token, onVerified }: { token: string; onVerified: () => void }) {
  const mutation = useAccountMutation();
  if (mutation.error instanceof AuthFailure && mutation.error.code === "INVALID_VERIFICATION")
    // Invalid, expired and already used look the same. An account verified earlier can sign in; otherwise the person
    // registers again, which sends a fresh link.
    return (
      <AuthStatusView
        tone="error"
        title="This verification link can’t be used"
        focusHeading
        message={authMessage(mutation.error)}
        actions={
          <>
            <Link className="primary-action" href="/login">
              Sign in
            </Link>
            <Link className="secondary-action" href="/register">
              Return to registration
            </Link>
          </>
        }
      />
    );
  return (
    <>
      <header className="auth-header">
        <h1>Verify your email</h1>
        <p className="auth-intro">Confirm that you created this Folio CRM account.</p>
      </header>
      <div className="auth-actions">
        {mutation.isError && <ErrorState message={authMessage(mutation.error)} requestId={authReference(mutation.error)} />}
        <button
          className="primary-action"
          type="button"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate({ route: "verify", input: { token } }, { onSuccess: onVerified })}
        >
          {mutation.isPending && <span className="button-spinner" aria-hidden="true" />}
          {mutation.isPending ? "Verifying…" : mutation.isError ? "Try again" : "Verify email"}
        </button>
        {mutation.isPending && (
          <span role="status" className="sr-only">
            Checking link…
          </span>
        )}
      </div>
    </>
  );
}
