"use client";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { verification } from "@folio/contracts/auth";
import { ErrorState } from "../../components/shared/error-state";
import { AuthLayout } from "../../features/auth/auth-layout";
import { AuthStatusView } from "../../features/auth/auth-status-view";
import { useAccountMutation } from "../../features/auth/mutation";
import { authMessage, authReference, AuthFailure } from "../../features/auth/transport";
import { usePlatform } from "../../lib/platform-context";

export default function Verify() {
  const canRegister = usePlatform().registration === "OPEN";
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
    <AuthLayout>
      {token === null ? (
        <>
          <h1>Verify your email address</h1>
          <p role="status" className="auth-intro">
            Reading verification link…
          </p>
        </>
      ) : verified ? (
        <AuthStatusView
          tone="success"
          title="Email verified"
          focusHeading
          message="Your email is verified. Sign in to set up or open your workspace."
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
          message="Open the complete verification link from your email. If your email app split it across lines, copy the whole link into your browser."
          actions={
            canRegister && (
              <Link className="secondary-action" href="/register">
                Go to registration
              </Link>
            )
          }
        >
          <p>
            Already verified? <Link href="/login">Sign in</Link>
          </p>
        </AuthStatusView>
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
  const { name: platform, registration } = usePlatform();
  const canRegister = registration === "OPEN";
  const mutation = useAccountMutation();
  if (mutation.error instanceof AuthFailure && mutation.error.code === "INVALID_VERIFICATION")
    // Invalid, expired and already used look the same on purpose (one code, so the response says nothing about a link
    // or an account). An account verified earlier can sign in; otherwise the person registers again with the same
    // details, which sends a fresh link.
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
            {canRegister && (
              <Link className="secondary-action" href="/register">
                Get a new link
              </Link>
            )}
          </>
        }
      >
        <p>Links work once and expire after 24 hours. If you already verified your email, sign in.</p>
        <p>{canRegister ? "For a new link, register again with the same email address and password." : authMessage(new AuthFailure("REGISTRATION_CLOSED"))}</p>
      </AuthStatusView>
    );
  return (
    <>
      <span className="auth-status-icon auth-status-icon--info" aria-hidden="true">
        <ShieldCheck />
      </span>
      <header className="auth-header">
        <h1>Verify your email address</h1>
        <p className="auth-intro">Confirm your email address to activate your {platform} account.</p>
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
          {mutation.isPending ? "Verifying…" : mutation.isError ? "Try again" : "Verify email address"}
        </button>
        {mutation.isPending && (
          <span role="status" className="sr-only">
            Checking link…
          </span>
        )}
        <p className="auth-note">If you didn’t create this account, close this page. Nothing changes until you verify.</p>
      </div>
    </>
  );
}
