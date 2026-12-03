"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { verification } from "@folio/contracts/auth";
import { useAccountMutation } from "../../features/auth/mutation";
import { AuthLayout } from "../../features/auth/auth-layout";
import { authMessage, AuthFailure } from "../../features/auth/transport";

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
      <h1>{verified ? "Verification complete" : "Verify your email"}</h1>
      <div className="auth-actions">
        {token === null ? (
          <p role="status">Reading verification link…</p>
        ) : verified ? (
          <>
            <p role="status">Your email is verified.</p>
            <Link className="primary-action" href="/login">
              Sign in
            </Link>
          </>
        ) : !token ? (
          <>
            <p role="alert">Open the complete verification link from your email.</p>
            <Link href="/register">Go to registration</Link>
          </>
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
      </div>
    </AuthLayout>
  );
}

function ConfirmEmail({ token, onVerified }: { token: string; onVerified: () => void }) {
  const mutation = useAccountMutation();
  const invalid = mutation.error instanceof AuthFailure && mutation.error.code === "INVALID_VERIFICATION";
  return (
    <>
      {!invalid && <p>Confirm that you created this Folio CRM account.</p>}
      {mutation.isError && <p role="alert">{authMessage(mutation.error)}</p>}
      {invalid ? (
        <>
          <Link className="primary-action" href="/login">
            Sign in
          </Link>
          <Link href="/register">Return to registration</Link>
        </>
      ) : (
        <button
          className="primary-action"
          type="button"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate({ route: "verify", input: { token } }, { onSuccess: onVerified })}
        >
          {mutation.isPending ? "Verifying…" : mutation.isError ? "Try again" : "Verify email"}
        </button>
      )}
      {mutation.isPending && <span role="status">Checking link…</span>}
    </>
  );
}
