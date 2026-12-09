"use client";
import type { components } from "@folio/contracts";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { AuthStatusView } from "./auth-status-view";
import { useAccountMutation } from "./mutation";
import { AuthFailure, authMessage, authReference } from "./transport";

/**
 * Client pause between sends. A courtesy that stops repeated clicks; the server's registration limit (20 per 15 minutes
 * per address) is the enforced one, and a 429 extends the pause to its Retry-After.
 */
const resendPause = 60;

/**
 * "Check your email" after registering (REQ-IDN-001). Shows the address the person just typed, offers another link by
 * repeating the same registration (the API sends a new link for a pending account with matching credentials), and the
 * ways out: spam guidance, a different address, sign in. The submitted details live only in this page's memory, so a
 * reload ends the view and the person registers again with the same details for another link.
 */
export function VerificationPending({
  input,
  onChangeEmail,
}: {
  input: components["schemas"]["RegisterInput"];
  onChangeEmail: () => void;
}) {
  const resend = useAccountMutation();
  const [availableAt, setAvailableAt] = useState(() => Date.now() + resendPause * 1000);
  const [now, setNow] = useState(() => Date.now());
  const [resent, setResent] = useState(0);
  const wait = Math.max(0, Math.ceil((availableAt - now) / 1000));
  useEffect(() => {
    if (wait === 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [wait]);

  const send = () =>
    resend.mutate(
      { route: "register", input },
      {
        onSuccess: () => {
          setResent((count) => count + 1);
          setAvailableAt(Date.now() + resendPause * 1000);
          setNow(Date.now());
        },
        onError: (error) => {
          if (error instanceof AuthFailure && error.code === "RATE_LIMITED") {
            setAvailableAt(Date.now() + (error.retryAfter ?? resendPause) * 1000);
            setNow(Date.now());
          }
        },
      },
    );

  const error = resend.error;
  // The same credentials were accepted a moment ago, so a conflict now means the address was verified meanwhile.
  const verifiedMeanwhile = error instanceof AuthFailure && error.code === "REGISTRATION_CONFLICT";
  return (
    <AuthStatusView
      tone="info"
      title="Check your email"
      focusHeading
      message={
        <>
          We sent a verification link to <strong className="auth-recipient">{input.email}</strong>. Open the link within
          24 hours to verify your account.
        </>
      }
      actions={
        <>
          {resend.isError &&
            (verifiedMeanwhile ? (
              <ErrorState tone="warning" message="This email address may already be verified. Try signing in." />
            ) : (
              <ErrorState message={authMessage(error)} requestId={authReference(error)} />
            ))}
          {resent > 0 && !resend.isError && !resend.isPending && (
            <p role="status" className="auth-note">
              We sent a new link. Links sent earlier also work until they expire.
            </p>
          )}
          <div className="auth-resend">
            <button
              className="secondary-action"
              type="button"
              disabled={resend.isPending || wait > 0}
              aria-describedby="resend-wait"
              onClick={send}
            >
              {resend.isPending && <span className="button-spinner" aria-hidden="true" />}
              {resend.isPending ? "Sending…" : "Resend verification email"}
            </button>
            <p id="resend-wait" className="auth-note">
              {wait > 0 ? `You can resend in ${wait} ${wait === 1 ? "second" : "seconds"}.` : "You can resend now."}
            </p>
          </div>
        </>
      }
    >
      <p>Can’t find it? Check your spam or junk folder.</p>
      <p>
        Wrong address?{" "}
        <button type="button" className="auth-link-button" onClick={onChangeEmail}>
          Use a different email address
        </button>
      </p>
      <p>
        <Link href="/login">Back to sign in</Link>
      </p>
    </AuthStatusView>
  );
}
