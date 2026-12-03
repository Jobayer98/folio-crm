"use client";
import { useForm } from "react-hook-form";
import { registration } from "@folio/contracts/auth";
import type { components } from "@folio/contracts";
import { FormField } from "../../components/shared/form-field";
import { useAccountMutation } from "../../features/auth/mutation";
import { AuthLayout } from "../../features/auth/auth-layout";
import { authMessage } from "../../features/auth/transport";
import Link from "next/link";

type Fields = components["schemas"]["RegisterInput"] & { confirmPassword: string };
export default function Register() {
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors },
  } = useForm<Fields>();
  const mutation = useAccountMutation();
  return (
    <AuthLayout mode="register">
      <h1>{mutation.isSuccess ? "Verify your email" : "Create Your Account"}</h1>
      {!mutation.isSuccess && <p className="auth-intro">Get started with Folio CRM</p>}
      {mutation.isSuccess ? (
        <div className="auth-actions">
          <p role="status">Check your inbox for a verification link. It expires in 24 hours.</p>
          <Link href="/login">Return to sign in</Link>
        </div>
      ) : (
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
            mutation.mutate({ route: "register", input: result.data }, { onSuccess: () => reset() });
          })}
        >
          <FormField
            id="name"
            label="Name"
            autoComplete="name"
            required
            {...register("name")}
            error={errors.name?.message}
          />
          <FormField
            id="email"
            label="Email"
            type="email"
            autoComplete="email"
            required
            {...register("email")}
            error={errors.email?.message}
          />
          <FormField
            id="password"
            label="Password"
            type="password"
            autoComplete="new-password"
            required
            {...register("password")}
            error={errors.password?.message}
          />
          <FormField
            id="confirm-password"
            label="Confirm Password"
            type="password"
            autoComplete="new-password"
            required
            {...register("confirmPassword")}
            error={errors.confirmPassword?.message}
          />
          {mutation.isError && <p role="alert">{authMessage(mutation.error)}</p>}
          <button className="primary-action" type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Creating account…" : "Register"}
          </button>
          {mutation.isPending && <span role="status">Submitting registration…</span>}
        </form>
      )}
    </AuthLayout>
  );
}
