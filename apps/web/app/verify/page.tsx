"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { verification } from "@folio/contracts/auth";
import { useAccountMutation } from "../../features/auth/mutation";
import "../../features/auth/form.css";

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
    <main className="auth">
      <h1>Verify your email</h1>
      {token === null ? (
        <p role="status">Reading verification link…</p>
      ) : verified ? (
        <p role="status">Your email is verified.</p>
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
    </main>
  );
}

function ConfirmEmail({ token, onVerified }: { token: string; onVerified: () => void }) {
  const mutation = useAccountMutation();
  return (
    <>
      <p>Confirm that you created this Folio CRM account.</p>
      {mutation.isError && (
        <p role="alert">
          {mutation.error.message} <Link href="/register">Return to registration</Link>
        </p>
      )}
      <button
        type="button"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate({ route: "verify", input: { token } }, { onSuccess: onVerified })}
      >
        {mutation.isPending ? "Verifying…" : "Verify email"}
      </button>
      <span role="status">{mutation.isPending && "Checking link…"}</span>
    </>
  );
}
