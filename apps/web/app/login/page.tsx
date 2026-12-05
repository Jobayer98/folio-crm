"use client";
import Link from "next/link";
import type { components } from "@folio/contracts";
import { loginInput } from "@folio/contracts/auth";
import { useEffect, useRef, useState, useCallback } from "react";
import { useForm } from "react-hook-form";
import { FormField } from "../../components/shared/form-field";
import { loadSession, type SessionAction } from "../../features/auth/session";
import { AuthLayout } from "../../features/auth/auth-layout";
import { authMessage } from "../../features/auth/transport";

type Identity = components["schemas"]["IdentityData"];
export default function Login() {
  const [identity, setIdentity] = useState<Identity | null>();
  const [pending, setPending] = useState(true);
  const [error, setErrorMessage] = useState("");
  // An invitee sent here from /invitations/accept carries the link secret in the fragment, never in the query.
  const [invitation, setInvitation] = useState<string | null>(null);
  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("invitation");
    setInvitation(value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null);
  }, []);
  const task = useRef<AbortController | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<components["schemas"]["LoginInput"]>();
  const run = useCallback(
    async (action: SessionAction) => {
      task.current?.abort();
      const controller = new AbortController();
      task.current = controller;
      setPending(true);
      setErrorMessage("");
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
        if (!controller.signal.aborted)
          setErrorMessage(authMessage(cause));
      } finally {
        if (!controller.signal.aborted) {
          setPending(false);
          task.current = null;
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
  return (
    <AuthLayout mode="login">
      <h1>{identity ? "Your account" : "Sign in to CRM"}</h1>
      {error && <p role="alert">{error}</p>}
      {identity === undefined ? (
        pending ? (
          <div className="auth-actions">
            <p role="status">Checking session…</p>
            <div className="auth-loading" aria-hidden="true"><span /><span /></div>
          </div>
        ) : (
          <button className="primary-action" type="button" onClick={() => void run({ kind: "restore" })}>
            Retry session check
          </button>
        )
      ) : identity ? (
        <>
          <p role="status">
            Signed in as {identity.name} ({identity.email}).
          </p>
          <Link className="primary-action" href={invitation ? `/invitations/accept#token=${invitation}` : "/workspaces"}>
            {invitation ? "Continue to your invitation" : "Continue to your workspace"}
          </Link>
          <button className="secondary-action" type="button" disabled={pending} onClick={() => void run({ kind: "logout" })}>
            {pending ? "Signing out…" : "Sign out"}
          </button>
        </>
      ) : (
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
          <FormField
            id="email"
            label="Email"
            type="email"
            autoComplete="username"
            required
            {...register("email")}
            error={errors.email?.message}
          />
          <FormField
            id="password"
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            {...register("password")}
            error={errors.password?.message}
          />
          <button className="primary-action" type="submit" disabled={pending}>
            {pending ? "Signing in…" : "Login"}
          </button>
          <Link href="/register">Create an account</Link>
          <Link href="/forgot-password">Forgot password?</Link>
        </form>
      )}
    </AuthLayout>
  );
}
