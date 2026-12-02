"use client";
import { useForm } from "react-hook-form";
import { registration } from "@folio/contracts/auth";
import type { components } from "@folio/contracts";
import { FormField } from "../../components/shared/form-field";
import { useAccountMutation } from "../../features/auth/mutation";
import "../../features/auth/form.css";

type Fields = components["schemas"]["RegisterInput"];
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
    <main className="auth">
      <h1>Create your Folio account</h1>
      {mutation.isSuccess ? (
        <p role="status">Check your inbox for a verification link. It expires in 24 hours.</p>
      ) : (
        <form
          noValidate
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
            label="Password (12–128 characters)"
            type="password"
            autoComplete="new-password"
            required
            {...register("password")}
            error={errors.password?.message}
          />
          {mutation.isError && <p role="alert">{mutation.error.message}</p>}
          <button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Creating account…" : "Create account"}
          </button>
          <span role="status">{mutation.isPending && "Submitting registration…"}</span>
        </form>
      )}
    </main>
  );
}
