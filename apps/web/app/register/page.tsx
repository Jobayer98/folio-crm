"use client";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { registration } from "@folio/contracts/auth";
import type { components } from "@folio/contracts";
import Link from "next/link";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SubmitButton } from "../../components/shared/submit-button";
import { AuthFooter, AuthLayout } from "../../features/auth/auth-layout";
import { fieldChecker, rules } from "../../features/auth/field-check";
import { useAccountMutation } from "../../features/auth/mutation";
import { PasswordRequirements } from "../../features/auth/password-requirements";
import { authMessage, authReference } from "../../features/auth/transport";
import { VerificationPending } from "../../features/auth/verification-pending";

type RegisterInput = components["schemas"]["RegisterInput"];
type Fields = RegisterInput & { confirmPassword: string };
export default function Register() {
  const form = useForm<Fields>({ defaultValues: { name: "", email: "", password: "", confirmPassword: "" } });
  const {
    handleSubmit,
    setError,
    reset,
    getValues,
    watch,
    formState: { errors },
  } = form;
  const checked = fieldChecker(form);
  const mutation = useAccountMutation();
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
      <AuthLayout mode="verify">
        <VerificationPending
          input={sent}
          onChangeEmail={() => {
            // Back to the form with the name and password kept; the earlier address is not reused.
            reset({ name: sent.name, email: "", password: sent.password, confirmPassword: sent.password });
            mutation.reset();
            setSent(null);
            setChangingEmail(true);
          }}
        />
      </AuthLayout>
    );
  return (
    <AuthLayout
      mode="register"
      title="Create your account"
      description="Start organizing your leads, contacts and deals with your team."
    >
      <form
        noValidate
        onSubmit={handleSubmit(({ confirmPassword, ...values }) => {
          const result = registration.safeParse(values);
          if (!result.success) {
            result.error.issues.forEach((issue, i) => {
              const key = issue.path[0];
              if (key === "name" || key === "email" || key === "password")
                setError(key, { message: issue.message }, { shouldFocus: i === 0 });
            });
            return;
          }
          if (values.password !== confirmPassword) {
            setError("confirmPassword", { message: "Passwords must match." }, { shouldFocus: true });
            return;
          }
          mutation.mutate(
            { route: "register", input: result.data },
            {
              onSuccess: () => {
                setSent(result.data);
                reset();
              },
            },
          );
        })}
      >
        {mutation.isError && <ErrorState message={authMessage(mutation.error)} requestId={authReference(mutation.error)} />}
        <FormField
          id="name"
          label="Name"
          autoComplete="name"
          required
          {...checked("name", rules.name)}
          error={errors.name?.message}
        />
        <FormField
          id="email"
          label="Email"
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
          type="password"
          autoComplete="new-password"
          required
          hint={<PasswordRequirements value={watch("password")} />}
          {...checked("password", rules.newPassword)}
          error={errors.password?.message}
        />
        <FormField
          id="confirm-password"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          required
          {...checked(
            "confirmPassword",
            rules.matches(() => getValues("password")),
          )}
          error={errors.confirmPassword?.message}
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
    </AuthLayout>
  );
}
