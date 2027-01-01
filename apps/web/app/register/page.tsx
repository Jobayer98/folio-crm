"use client";
import { Lock, Mail, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { registration } from "@folio/contracts/auth";
import type { components } from "@folio/contracts";
import Link from "next/link";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SubmitButton } from "../../components/shared/submit-button";
import { AuthCard } from "../../features/auth/auth-card";
import { AuthFooter, AuthLayout } from "../../features/auth/auth-layout";
import { fieldChecker, rules } from "../../features/auth/field-check";
import { useAccountMutation } from "../../features/auth/mutation";
import { PasswordRequirements } from "../../features/auth/password-requirements";
import { AuthFailure, authMessage, authReference } from "../../features/auth/transport";
import { VerificationPending } from "../../features/auth/verification-pending";
import { useFocusRefused } from "../../lib/focus";
import { usePlatform } from "../../lib/platform-context";

type RegisterInput = components["schemas"]["RegisterInput"];
export default function Register() {
  const form = useForm<RegisterInput>({ defaultValues: { name: "", email: "", password: "" } });
  const {
    handleSubmit,
    setError,
    reset,
    watch,
    formState: { errors },
  } = form;
  const checked = fieldChecker(form);
  const mutation = useAccountMutation();
  const { registration: mode, passwordMinLength } = usePlatform();
  const formElement = useRef<HTMLFormElement>(null);
  const focusRefused = useFocusRefused(mutation.isPending, () => formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? null);
  // The details just sent, kept in memory only for "Resend" and "Use a different email address".
  const [sent, setSent] = useState<RegisterInput | null>(null);
  const [changingEmail, setChangingEmail] = useState(false);
  useEffect(() => {
    if (!changingEmail) return;
    form.setFocus("email");
    setChangingEmail(false);
  }, [changingEmail, form]);
  if (sent)
    return (
      <AuthLayout>
        <VerificationPending
          input={sent}
          onChangeEmail={() => {
            // Back to the form with the name and password kept; the earlier address is not reused.
            reset({ name: sent.name, email: "", password: sent.password });
            mutation.reset();
            setSent(null);
            setChangingEmail(true);
          }}
        />
      </AuthLayout>
    );
  if (mode !== "OPEN")
    return (
      <AuthCard mode="register" eyebrow="Create account" title="Registration is closed" description={authMessage(new AuthFailure("REGISTRATION_CLOSED"))}>
        <p className="auth-note">An invitation comes by email. Its link creates your account and opens the workspace.</p>
        <AuthFooter>
          Already have an account? <Link href="/login">Sign in</Link>
        </AuthFooter>
      </AuthCard>
    );
  return (
    <AuthCard
      mode="register"
      eyebrow="Create account"
      title="Create your account"
      description="It only takes a minute to get started."
    >
      <form
        noValidate
        ref={formElement}
        onSubmit={handleSubmit((values) => {
          const result = registration.safeParse(values);
          if (!result.success) {
            result.error.issues.forEach((issue, i) => {
              const key = issue.path[0];
              if (key === "name" || key === "email" || key === "password")
                setError(key, { message: issue.message }, { shouldFocus: i === 0 });
            });
            return;
          }
          mutation.mutate(
            { route: "register", input: result.data },
            {
              onSuccess: () => {
                setSent(result.data);
                reset();
              },
              onError: (error) => {
                if (!(error instanceof AuthFailure)) return;
                for (const field of ["email", "password"] as const) {
                  const message = error.details[field];
                  if (message) {
                    setError(field, { message });
                    focusRefused();
                  }
                }
              },
            },
          );
        })}
      >
        {mutation.isError && <ErrorState message={authMessage(mutation.error)} requestId={authReference(mutation.error)} />}
        <FormField
          id="name"
          label="Full name"
          icon={<UserRound aria-hidden="true" />}
          autoComplete="name"
          required
          {...checked("name", rules.name)}
          error={errors.name?.message}
        />
        <FormField
          id="email"
          label="Work email"
          icon={<Mail aria-hidden="true" />}
          type="email"
          autoComplete="email"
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
          autoComplete="new-password"
          required
          hint={<PasswordRequirements value={watch("password")} />}
          {...checked("password", rules.newPassword(passwordMinLength))}
          error={errors.password?.message}
        />
        <SubmitButton
          pending={mutation.isPending}
          pendingLabel="Creating account…"
          pendingStatus="Submitting registration…"
        >
          Create account
        </SubmitButton>
      </form>
      <AuthFooter>
        Already have an account? <Link href="/login">Sign in</Link>
      </AuthFooter>
    </AuthCard>
  );
}
