"use client";
import Link from "next/link";
import { useForm } from "react-hook-form";
import type { components } from "@folio/contracts";
import { forgotInput } from "@folio/contracts/auth";
import { AuthLayout } from "../../features/auth/auth-layout";
import { useAccountMutation } from "../../features/auth/mutation";
import { authMessage } from "../../features/auth/transport";
import { FormField } from "../../components/shared/form-field";

export default function ForgotPassword() {
  const mutation = useAccountMutation();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<components["schemas"]["ForgotPasswordInput"]>();
  return (
    <AuthLayout mode="recovery">
      <h1>{mutation.isSuccess ? "Check your inbox" : "Forgot your password?"}</h1>
      {mutation.isSuccess ? (
        <div className="auth-actions">
          <p role="status">
            If this email belongs to a verified account, you’ll receive a reset link. It expires in 30
            minutes.
          </p>
          <Link href="/login">Return to sign in</Link>
        </div>
      ) : (
        <>
          <p className="auth-intro">Enter the email address you use for Folio CRM.</p>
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
            <FormField
              id="email"
              label="Email"
              type="email"
              autoComplete="email"
              required
              {...register("email")}
              error={errors.email?.message}
            />
            {mutation.isError && <p role="alert">{authMessage(mutation.error)}</p>}
            <button className="primary-action" disabled={mutation.isPending} type="submit">
              {mutation.isPending ? "Sending…" : "Send reset link"}
            </button>
            <Link href="/login">Return to sign in</Link>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
