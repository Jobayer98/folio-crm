"use client";
import { invitationTokenInput } from "@folio/contracts/tenancy";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { loadSession } from "../auth/public";
import { ApiFailure, failureMessage, tenancyApi, type Identity, type Schema } from "./api";
import { roleLabel } from "./labels";

type Preview = Schema["InvitationPreview"];

/**
 * Accept invitation. The secret stays in the URL fragment, which never reaches a server log, and is posted only to
 * preview and accept. A signed-out invitee is sent to sign in with the token still in a fragment; nothing is written to
 * browser storage. The preview names the workspace before anyone joins.
 */
function InvitationLoading() {
  return (
    <div className="auth-actions">
      <p role="status" className="sr-only">
        Loading the invitation…
      </p>
      <div className="auth-loading" aria-hidden="true">
        <span />
        <span />
      </div>
    </div>
  );
}

export function InvitationAccept() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [identity, setIdentity] = useState<Identity | null | undefined>();
  const [sessionFailed, setSessionFailed] = useState(false);

  useEffect(() => {
    const read = () => {
      const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
      setToken(invitationTokenInput.safeParse({ token: value }).success ? value : "");
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const checkSession = useCallback(async (signal: AbortSignal) => {
    setSessionFailed(false);
    try {
      const user = await loadSession({ kind: "restore" }, signal);
      if (!signal.aborted) setIdentity(user);
    } catch {
      if (!signal.aborted) setSessionFailed(true);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void checkSession(controller.signal);
    return () => controller.abort();
  }, [checkSession]);

  if (token === null || (identity === undefined && !sessionFailed)) {
    return <InvitationLoading />;
  }
  if (!token) {
    return (
      <>
        <h1>Invitation link incomplete</h1>
        <p>Open the complete invitation link from your email. If it still does not work, ask for a new invitation.</p>
      </>
    );
  }
  if (sessionFailed) {
    return (
      <>
        <p role="alert">We could not check your session. Check your connection and try again.</p>
        <button className="primary-action" type="button" onClick={() => void checkSession(new AbortController().signal)}>
          Try again
        </button>
      </>
    );
  }
  if (!identity) {
    return (
      <>
        <h1>Sign in to see your invitation</h1>
        <p>Sign in with the email address the invitation was sent to.</p>
        <Link className="primary-action" href={`/login#invitation=${token}`}>
          Sign in
        </Link>
        <p>
          New to Folio CRM? <Link href="/register">Create an account</Link> with that email address and verify it, then
          open the invitation link from your email again.
        </p>
      </>
    );
  }
  return (
    <Invitation
      token={token}
      identity={identity}
      onJoined={(workspaceId) => {
        window.history.replaceState(null, "", "/invitations/accept");
        router.replace(`/w/${workspaceId}`);
      }}
    />
  );
}

function Invitation({ token, identity, onJoined }: { token: string; identity: Identity; onJoined: (id: string) => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [joining, setJoining] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setFailure(null);
    // A retry starts from a clean slate, so a stale preview is never shown with a new error.
    if (attempt > 0) setPreview(null);
    tenancyApi
      .previewInvitation(token, controller.signal)
      .then((data) => !controller.signal.aborted && setPreview(data))
      .catch((error: unknown) => !controller.signal.aborted && setFailure(error));
    return () => controller.abort();
  }, [token, attempt]);

  const code = failure instanceof ApiFailure ? failure.code : undefined;
  if (code === "INVITATION_EMAIL_MISMATCH") {
    const invited = failure instanceof ApiFailure ? failure.details.email : undefined;
    return (
      <>
        <h1>This invitation is for another email address</h1>
        <p>
          It was sent to {invited ?? "a different address"}, but you are signed in as {identity.email}. Sign in with the
          invited address to join.
        </p>
        <Link className="primary-action" href={`/login#invitation=${token}`}>
          Use another account
        </Link>
      </>
    );
  }
  if (code === "INVITATION_INVALID") {
    return (
      <>
        <h1>This invitation is no longer valid</h1>
        <p>It may have expired, been revoked or replaced by a newer one, or already been used. Ask for a new invitation.</p>
        <Link className="secondary-action" href="/workspaces">
          Go to your workspaces
        </Link>
      </>
    );
  }
  if (failure) {
    return (
      <>
        <p role="alert">{failureMessage(failure)}</p>
        {failure instanceof ApiFailure && failure.requestId && <p>Reference: {failure.requestId}</p>}
        <button className="primary-action" type="button" disabled={joining} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </>
    );
  }
  if (!preview) return <InvitationLoading />;
  return (
    <>
      <h1>Join {preview.workspaceName}</h1>
      <p>
        {preview.invitedByName} invited you to join <strong>{preview.workspaceName}</strong> as{" "}
        {roleLabel[preview.role]}. You are signed in as {identity.email}.
      </p>
      <button
        className="primary-action"
        type="button"
        disabled={joining}
        onClick={() => {
          setJoining(true);
          tenancyApi
            .acceptInvitation(token)
            .then((joined) => onJoined(joined.workspaceId))
            .catch((error: unknown) => {
              setJoining(false);
              setFailure(error);
            });
        }}
      >
        {joining ? "Joining…" : "Join workspace"}
      </button>
    </>
  );
}
