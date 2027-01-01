"use client";
import Link from "next/link";
import type { components } from "@folio/contracts";
import { loginInput } from "@folio/contracts/auth";
import { Lock, Mail } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useCallback } from "react";
import { useForm } from "react-hook-form";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SubmitButton } from "../../components/shared/submit-button";
import { AuthCard } from "../../features/auth/auth-card";
import { AuthFooter } from "../../features/auth/auth-layout";
import { type CodeProof, CodeStep } from "../../features/auth/code-step";
import { fieldChecker, rules } from "../../features/auth/field-check";
import { CodeRequired, type SessionAction, announceSessionChange, knownIdentity, loadSession, subscribeSession } from "../../features/auth/session";
import { AuthFailure, authMessage, authReference } from "../../features/auth/transport";
import { signedInPath } from "../../features/tenancy/entry";
import { usePlatform } from "../../lib/platform-context";

/**
 * Sign in, and with `demo` a way to look around without an account; `/login#demo` takes it at once. The form shows at once: the session check runs behind it and only navigates (signed in) or reports a
 * failure beside the form; it never replaces the form or clears what was typed. Signing in keeps one pending state
 * on the button until the next page replaces this one.
 */
export function Login({ demo }: { demo: boolean }) {
  const router = useRouter();
  const { registration } = usePlatform();
  const [signedIn, setSignedIn] = useState(false);
  // The failure of the session check (offers a retry) or of signing in; a 401 on the check is "signed out", not one.
  const [failure, setFailure] = useState<{ cause: unknown; retry: boolean } | null>(null);
  const [submitting, setSubmitting] = useState<"login" | "demo" | "code" | null>(null);
  // Set while the password was right and the code is still to come. In memory only: a reload starts again.
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  // Came for the demo from another page. It waits for the session check: somebody signed in goes to their own work.
  const wantsDemo = useRef(false);
  // An invitee sent here from /invitations/accept carries the link secret in the fragment, never in the query.
  // `undefined` until read, so a signed-in user is not sent on before the destination is known.
  const [invitation, setInvitation] = useState<string | null>();
  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("invitation");
    setInvitation(value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null);
  }, []);
  const check = useRef<AbortController | null>(null);
  // Set from the first submit until this page is left or the attempt fails: a second submit is ignored.
  const signingIn = useRef<AbortController | null>(null);
  const form = useForm<components["schemas"]["LoginInput"]>();
  const {
    handleSubmit,
    setError,
    resetField,
    formState: { errors },
  } = form;
  const checked = fieldChecker(form);

  const enter = useCallback(async (action: SessionAction & { kind: "login" | "demo" | "code" }) => {
    if (signingIn.current) return;
    check.current?.abort();
    check.current = null;
    wantsDemo.current = false;
    const controller = new AbortController();
    signingIn.current = controller;
    setSubmitting(action.kind);
    setFailure(null);
    try {
      await loadSession(action, controller.signal);
      if (controller.signal.aborted) return;
      announceSessionChange();
      // The button stays pending until navigation replaces this page.
      setSignedIn(true);
    } catch (cause) {
      if (controller.signal.aborted) return;
      signingIn.current = null;
      setSubmitting(null);
      if (cause instanceof CodeRequired) return setChallengeToken(cause.challengeToken);
      // The last wrong code or too much time: the password is asked again, and the form says why.
      const over = cause instanceof AuthFailure && (cause.code === "MFA_CHALLENGE_OVER" || (cause.code === "INVALID_CODE" && !cause.attemptsLeft));
      if (over) {
        setChallengeToken(null);
        resetField("password");
      }
      setFailure({ cause, retry: false });
    }
  }, [resetField]);

  // `quiet` checks (back in the tab, a change in another tab) report nothing when they fail: the form still works.
  const revalidate = useCallback(async ({ quiet }: { quiet: boolean }) => {
    if (signingIn.current || check.current) return;
    const controller = new AbortController();
    check.current = controller;
    try {
      const user = await loadSession({ kind: "restore" }, controller.signal);
      if (controller.signal.aborted) return;
      setFailure((previous) => (previous?.retry ? null : previous));
      if (user) setSignedIn(true);
      else if (wantsDemo.current) void enter({ kind: "demo" });
    } catch (cause) {
      if (controller.signal.aborted) return;
      setSubmitting(null);
      if (!quiet) setFailure({ cause, retry: true });
    } finally {
      if (check.current === controller) check.current = null;
    }
  }, [enter]);

  useEffect(() => {
    if (demo && window.location.hash === "#demo") {
      // Without it, coming back to this page later does not start the demo again.
      window.history.replaceState(window.history.state, "", window.location.pathname);
      wantsDemo.current = true;
      setSubmitting("demo");
    }
    const known = knownIdentity();
    // Just signed out in this tab: nothing to check. Just signed in: go on without asking again.
    if (known) setSignedIn(true);
    else if (known === undefined) void revalidate({ quiet: false });
    else if (wantsDemo.current) void enter({ kind: "demo" });
    const unsubscribe = subscribeSession(() => {
      check.current?.abort();
      check.current = null;
      void revalidate({ quiet: true });
    });
    const onVisible = () => {
      if (!document.hidden) void revalidate({ quiet: true });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisible);
      check.current?.abort();
      check.current = null;
      signingIn.current?.abort();
      signingIn.current = null;
    };
  }, [demo, enter, revalidate]);

  // A signed-in user goes straight on: to the invitation they came for, otherwise into their workspace (onboarding
  // when they have none). The API authorizes each of those pages again; this is navigation only.
  useEffect(() => {
    if (!signedIn || invitation === undefined) return;
    const user = knownIdentity();
    if (invitation || !user) {
      router.replace(invitation ? `/invitations/accept#token=${invitation}` : "/workspaces");
      return;
    }
    const controller = new AbortController();
    void signedInPath(user.id, controller.signal).then((path) => {
      if (!controller.signal.aborted) router.replace(path);
    });
    return () => controller.abort();
  }, [signedIn, invitation, router]);
  if (challengeToken) {
    return (
      <AuthCard mode="login" eyebrow="Two-step sign-in" title="Enter your code" description="Open your authenticator app and enter the 6-digit code for Folio.">
        <CodeStep
          pending={submitting !== null}
          failure={failure}
          onSubmit={(proof: CodeProof) => void enter({ kind: "code", input: { challengeToken, ...proof } })}
          onStartAgain={() => {
            setChallengeToken(null);
            setFailure(null);
            resetField("password");
          }}
        />
      </AuthCard>
    );
  }
  return (
    <AuthCard
      mode="login"
      eyebrow="Welcome back"
      title="Sign in to your account"
      description={invitation ? "Sign in to continue to your invitation." : "Access your CRM and get back to your work."}
    >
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
          void enter({ kind: "login", input: result.data });
        })}
      >
        {failure && (
          <ErrorState
            message={authMessage(failure.cause)}
            requestId={authReference(failure.cause)}
            onRetry={failure.retry ? () => void revalidate({ quiet: false }) : undefined}
          />
        )}
        <FormField
          id="email"
          label="Work email"
          icon={<Mail aria-hidden="true" />}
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
          icon={<Lock aria-hidden="true" />}
          type="password"
          autoComplete="current-password"
          required
          labelAction={<Link href="/forgot-password">Forgot password?</Link>}
          {...checked("password", rules.currentPassword)}
          error={errors.password?.message}
        />
        <SubmitButton pending={submitting === "login"} disabled={submitting !== null} pendingLabel="Signing in…">
          Sign in
        </SubmitButton>
      </form>
      {demo && (
        <div className="auth-demo">
          <button type="button" className="secondary-action" disabled={submitting !== null} onClick={() => void enter({ kind: "demo" })}>
            {submitting === "demo" && <span className="button-spinner" aria-hidden="true" />}
            {submitting === "demo" ? "Opening the demo…" : "Try the demo"}
          </button>
          <p>No account needed. Look around a sample company; nothing can be changed.</p>
        </div>
      )}
      <AuthFooter>
        {registration === "OPEN" ? (
          <>
            New to the platform? <Link href="/register">Create an account</Link>
          </>
        ) : (
          "New accounts are by invitation."
        )}
      </AuthFooter>
    </AuthCard>
  );
}
