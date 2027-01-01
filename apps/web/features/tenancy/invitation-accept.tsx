"use client";
import { invitationTokenInput, joinInvitationInput } from "@folio/contracts/tenancy";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SubmitButton } from "../../components/shared/submit-button";
import { useFocusRefused } from "../../lib/focus";
import { usePlatform } from "../../lib/platform-context";
import {
  announceSessionChange,
  fieldChecker,
  loadSession,
  PasswordRequirements,
  rules,
} from "../auth/public";
import { ApiFailure, failureMessage, failureReference, tenancyApi, type Identity, type Schema } from "./api";
import { roleLabel } from "./labels";
import { WorkspaceMark } from "./workspace-switcher";

type Preview = Schema["InvitationPreview"];

/**
 * Accept an invitation. The secret stays in the URL fragment, which never reaches a server log, and is only posted.
 * The invitation shows with or without a session. Someone with no account creates one here and joins at once; someone
 * with an account signs in first, with the token still in a fragment. Nothing is written to browser storage.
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

/** A view that replaces the form: heading, what happened, and the way forward. */
function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <header className="auth-header">
        <h1>{title}</h1>
      </header>
      <div className="auth-actions">{children}</div>
    </>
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
      <Notice title="Invitation link incomplete">
        <p>Open the complete invitation link from your email. If it still does not work, ask for a new invitation.</p>
      </Notice>
    );
  }
  if (sessionFailed) {
    return (
      <Notice title="Your invitation">
        <p role="alert">We could not check your session. Check your connection and try again.</p>
        <button className="primary-action" type="button" onClick={() => void checkSession(new AbortController().signal)}>
          Try again
        </button>
      </Notice>
    );
  }
  return (
    <Invitation
      key={`${token}:${identity?.id ?? ""}`}
      token={token}
      identity={identity ?? null}
      onSignedOut={() => setIdentity(null)}
      onJoined={(workspaceId) => {
        window.history.replaceState(null, "", "/invitations/accept");
        router.replace(`/w/${workspaceId}`);
      }}
    />
  );
}

function Invitation({
  token,
  identity,
  onSignedOut,
  onJoined,
}: {
  token: string;
  identity: Identity | null;
  onSignedOut: () => void;
  onJoined: (workspaceId: string) => void;
}) {
  const platform = usePlatform().name;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [joining, setJoining] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((n) => n + 1);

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

  // Signing out first: the sign-in page sends a signed-in visitor straight back here.
  const switchAccount = () => {
    setLeaving(true);
    loadSession({ kind: "logout" }, new AbortController().signal)
      .then(() => {
        announceSessionChange();
        onSignedOut();
      })
      .catch((error: unknown) => {
        setLeaving(false);
        setFailure(error);
      });
  };
  const anotherAccount = (
    <button type="button" className="auth-link-button" disabled={leaving} onClick={switchAccount}>
      Use another account
    </button>
  );

  const code = failure instanceof ApiFailure ? failure.code : undefined;
  if (code === "INVITATION_EMAIL_MISMATCH") {
    const invited = failure instanceof ApiFailure ? failure.details.email : undefined;
    return (
      <Notice title="This invitation is for another email address">
        <p>
          It was sent to {invited ?? "a different address"}, but you are signed in as {identity?.email}.
        </p>
        {anotherAccount}
      </Notice>
    );
  }
  if (code === "INVITATION_INVALID") {
    return (
      <Notice title="This invitation is no longer valid">
        <p>It may have expired, been revoked or replaced by a newer one, or already been used. Ask for a new invitation.</p>
        <Link className="secondary-action" href={identity ? "/workspaces" : "/login"}>
          {identity ? "Go to your workspaces" : "Go to sign in"}
        </Link>
      </Notice>
    );
  }
  if (failure) {
    return (
      <Notice title="Your invitation">
        <ErrorState message={failureMessage(failure)} requestId={failureReference(failure)} />
        <button className="primary-action" type="button" disabled={joining} onClick={retry}>
          Try again
        </button>
      </Notice>
    );
  }
  if (!preview) return <InvitationLoading />;
  return (
    <>
      <header className="auth-header">
        <h1>Join {preview.workspaceName}</h1>
        <p className="auth-intro">{preview.invitedByName} invited you to work with the team.</p>
      </header>
      <div className="mt-6 flex items-center gap-3 rounded-control border border-solid border-border-subtle p-4">
        <WorkspaceMark name={preview.workspaceName} className="size-10 text-sm" />
        <span className="grid min-w-0">
          <strong className="[overflow-wrap:anywhere]">{preview.workspaceName}</strong>
          <span className="text-sm text-ink-muted">Your role: {roleLabel[preview.role]}</span>
        </span>
      </div>
      {identity ? (
        <div className="auth-actions">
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
            {joining ? "Joining…" : "Accept invitation"}
          </button>
          <p className="auth-note [overflow-wrap:anywhere]">
            Signed in as {identity.email}. {anotherAccount}
          </p>
        </div>
      ) : preview.hasAccount ? (
        <div className="auth-actions">
          <Link className="primary-action" href={`/login#invitation=${token}`}>
            Sign in to accept
          </Link>
          <p className="auth-note [overflow-wrap:anywhere]">{preview.email} already has a {platform} account.</p>
        </div>
      ) : (
        <JoinForm token={token} email={preview.email} onJoined={onJoined} onAccountExists={retry} />
      )}
    </>
  );
}

/** A new account for the invited address: a name and a password. The link already proves the address. */
function JoinForm({
  token,
  email,
  onJoined,
  onAccountExists,
}: {
  token: string;
  email: string;
  onJoined: (workspaceId: string) => void;
  onAccountExists: () => void;
}) {
  const router = useRouter();
  const form = useForm<{ name: string; password: string }>({ defaultValues: { name: "", password: "" } });
  const {
    handleSubmit,
    setError,
    watch,
    formState: { errors },
  } = form;
  const checked = fieldChecker(form);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const busy = useRef(false);
  const { passwordMinLength } = usePlatform();
  const focusRefused = useFocusRefused(pending, () => (errors.password ? document.getElementById("password") : null));

  const submit = handleSubmit(async (values) => {
    const input = joinInvitationInput.safeParse({ token, ...values });
    if (!input.success) {
      input.error.issues.forEach((issue, index) => {
        const field = issue.path[0];
        if (field === "name" || field === "password")
          setError(field, { message: issue.message }, { shouldFocus: index === 0 });
      });
      return;
    }
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setFailure(null);
    let joined: { workspaceId: string };
    try {
      joined = await tenancyApi.joinInvitation(input.data);
    } catch (error) {
      busy.current = false;
      setPending(false);
      if (error instanceof ApiFailure && error.code === "ACCOUNT_EXISTS") onAccountExists();
      else setFailure(error);
      if (error instanceof ApiFailure && error.details.password) {
        setError("password", { message: error.details.password });
        focusRefused();
      }
      return;
    }
    try {
      await loadSession({ kind: "login", input: { email, password: input.data.password } }, new AbortController().signal);
      announceSessionChange();
      onJoined(joined.workspaceId);
    } catch {
      // They have joined; only signing in failed. The sign-in page takes it from there.
      router.replace("/login");
    }
  });

  return (
    <form noValidate onSubmit={submit}>
      {failure !== null && <ErrorState message={failureMessage(failure)} requestId={failureReference(failure)} />}
      <FormField id="invited-email" label="Email" type="email" autoComplete="username" value={email} readOnly />
      <FormField
        id="name"
        label="Full name"
        autoComplete="name"
        required
        {...checked("name", rules.name)}
        error={errors.name?.message}
      />
      <FormField
        id="password"
        label="Password"
        type="password"
        autoComplete="new-password"
        required
        hint={<PasswordRequirements value={watch("password")} />}
        {...checked("password", rules.newPassword(passwordMinLength))}
        error={errors.password?.message}
      />
      <SubmitButton pending={pending} pendingLabel="Joining…">
        Create account and join
      </SubmitButton>
    </form>
  );
}
