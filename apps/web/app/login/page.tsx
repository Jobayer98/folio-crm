"use client";
import Link from "next/link";
import type { components } from "@folio/contracts";
import { loginInput } from "@folio/contracts/auth";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useCallback } from "react";
import { useForm } from "react-hook-form";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SubmitButton } from "../../components/shared/submit-button";
import { AuthFooter, AuthLayout } from "../../features/auth/auth-layout";
import { fieldChecker, rules } from "../../features/auth/field-check";
import { loadSession, type SessionAction } from "../../features/auth/session";
import { authMessage, authReference } from "../../features/auth/transport";

type Identity = components["schemas"]["IdentityData"];
export default function Login() {
  const router = useRouter();
  const [identity, setIdentity] = useState<Identity | null>();
  const [pending, setPending] = useState(true);
  const [error, setErrorMessage] = useState("");
  const [reference, setReference] = useState<string | undefined>();
  // An invitee sent here from /invitations/accept carries the link secret in the fragment, never in the query.
  const [invitation, setInvitation] = useState<string | null>(null);
  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("invitation");
    setInvitation(value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null);
  }, []);
  const task = useRef<AbortController | null>(null);
  // The kind of the request in flight: a second sign in or sign out while one is pending is ignored, not restarted.
  const taskKind = useRef<SessionAction["kind"] | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const form = useForm<components["schemas"]["LoginInput"]>();
  const {
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = form;
  const checked = fieldChecker(form);
  const run = useCallback(
    async (action: SessionAction) => {
      if (action.kind !== "restore" && task.current && taskKind.current === action.kind) return;
      task.current?.abort();
      const controller = new AbortController();
      task.current = controller;
      taskKind.current = action.kind;
      setPending(true);
      setErrorMessage("");
      setReference(undefined);
      if (action.kind === "restore") setIdentity(undefined);
      try {
        const user = await loadSession(action, controller.signal);
        if (controller.signal.aborted) return;
        setIdentity(user);
        if (action.kind !== "restore") {
          reset();
          channel.current?.postMessage("identity-changed");
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setErrorMessage(authMessage(cause));
          setReference(authReference(cause));
        }
      } finally {
        if (!controller.signal.aborted) {
          setPending(false);
          task.current = null;
          taskKind.current = null;
        }
      }
    },
    [reset],
  );
  useEffect(() => {
    const updates = new BroadcastChannel("folio-session");
    channel.current = updates;
    const restore = () => {
      void run({ kind: "restore" });
    };
    updates.onmessage = () => {
      reset();
      restore();
    };
    const onVisible = () => {
      if (!document.hidden && !task.current) restore();
    };
    document.addEventListener("visibilitychange", onVisible);
    restore();
    return () => {
      task.current?.abort();
      document.removeEventListener("visibilitychange", onVisible);
      updates.close();
      channel.current = null;
    };
  }, [reset, run]);
  useEffect(() => {
    if (!identity) return;
    const timer = window.setTimeout(() => {
      if (!document.hidden) void run({ kind: "restore" });
    }, 900_000);
    return () => clearTimeout(timer);
  }, [identity, run]);
  // A signed-in user goes straight on: to the invitation they came for, otherwise to workspace entry, which opens the
  // only workspace, offers the choice among several, or starts onboarding when there is none. The API authorizes each
  // of those pages again; this is navigation only.
  const destination = invitation ? `/invitations/accept#token=${invitation}` : "/workspaces";
  useEffect(() => {
    if (identity) router.replace(destination);
  }, [identity, destination, router]);
  return (
    <AuthLayout
      mode="login"
      title="Sign in"
      description={
        invitation ? (
          "Sign in to continue to your invitation."
        ) : (
          "Welcome back. Enter your details to continue to your workspace."
        )
      }
    >
      {identity === undefined ? (
        pending ? (
          <div className="auth-actions">
            <p role="status">Checking session…</p>
            <div className="auth-loading" aria-hidden="true"><span /><span /></div>
          </div>
        ) : (
          <div className="auth-actions">
            {error && <ErrorState message={error} requestId={reference} />}
            <button className="primary-action" type="button" onClick={() => void run({ kind: "restore" })}>
              Retry session check
            </button>
          </div>
        )
      ) : identity ? (
        <div className="auth-actions">
          <p role="status">
            Signed in as {identity.email}. {invitation ? "Opening your invitation…" : "Opening your workspace…"}
          </p>
          <div className="auth-loading" aria-hidden="true"><span /></div>
          <Link href={destination}>Continue if nothing happens</Link>
        </div>
      ) : (
        <>
          <form
            noValidate
            onSubmit={handleSubmit((values) => {
              const result = loginInput.safeParse(values);
              if (!result.success) {
                result.error.issues.forEach((issue, i) => {
                  const key = issue.path[0];
                  if (key === "email" || key === "password")
                    setError(key, { message: issue.message }, { shouldFocus: i === 0 });
                });
                return;
              }
              void run({ kind: "login", input: result.data });
            })}
          >
            {error && <ErrorState message={error} requestId={reference} />}
            <FormField
              id="email"
              label="Email"
              type="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              {...checked("email", rules.email)}
              error={errors.email?.message}
            />
            <FormField
              id="password"
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              labelAction={<Link href="/forgot-password">Forgot password?</Link>}
              {...checked("password", rules.currentPassword)}
              error={errors.password?.message}
            />
            <SubmitButton pending={pending} pendingLabel="Signing in…">
              Sign in
            </SubmitButton>
          </form>
          <AuthFooter>
            New to Folio CRM? <Link href="/register">Create account</Link>
          </AuthFooter>
        </>
      )}
    </AuthLayout>
  );
}
