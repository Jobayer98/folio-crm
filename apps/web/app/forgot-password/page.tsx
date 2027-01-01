"use client";
import Link from "next/link";
import { useForm } from "react-hook-form";
import type { components } from "@folio/contracts";
import { forgotInput } from "@folio/contracts/auth";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SubmitButton } from "../../components/shared/submit-button";
import { AuthFooter, AuthLayout } from "../../features/auth/auth-layout";
import { AuthStatusView } from "../../features/auth/auth-status-view";
import { fieldChecker, rules } from "../../features/auth/field-check";
import { useAccountMutation } from "../../features/auth/mutation";
import { authMessage, authReference } from "../../features/auth/transport";
import { usePlatform } from "../../lib/platform-context";

export default function ForgotPassword() {
  const platform = usePlatform().name;
  const mutation = useAccountMutation();
  const form = useForm<components["schemas"]["ForgotPasswordInput"]>({ defaultValues: { email: "" } });
  const {
    handleSubmit,
    setError,
    formState: { errors },
  } = form;
  const checked = fieldChecker(form);
  if (mutation.isSuccess)
    // The same answer for every address (verified, unverified or unknown), so this page never reveals an account.
    return (
      <AuthLayout>
        <AuthStatusView
          tone="info"
          title="Check your inbox"
          focusHeading
          message="If this email belongs to a verified account, you’ll receive a reset link. It expires in 30 minutes."
          actions={
            <Link className="secondary-action" href="/login">
              Back to sign in
            </Link>
          }
        />
      </AuthLayout>
    );
  return (
    <AuthLayout
      title="Forgot your password?"
      description={`Enter the email address you use for ${platform} and we’ll send you a link to reset your password.`}
    >
      <form
        noValidate
        onSubmit={handleSubmit((values) => {
          const result = forgotInput.safeParse(values);
          if (!result.success) {
            setError("email", { message: "Enter a valid email address." }, { shouldFocus: true });
            return;
          }
          mutation.mutate({ route: "forgot-password", input: result.data });
        })}
      >
        {mutation.isError && <ErrorState message={authMessage(mutation.error)} requestId={authReference(mutation.error)} />}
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
        <SubmitButton pending={mutation.isPending} pendingLabel="Sending…">
          Send reset link
        </SubmitButton>
      </form>
      <AuthFooter>
        Remembered it? <Link href="/login">Back to sign in</Link>
      </AuthFooter>
    </AuthLayout>
  );
}
