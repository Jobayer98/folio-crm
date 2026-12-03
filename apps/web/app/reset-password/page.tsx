"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { resetInput, verification } from "@folio/contracts/auth";
import { AuthLayout } from "../../features/auth/auth-layout";
import { useAccountMutation } from "../../features/auth/mutation";
import { AuthFailure, authMessage } from "../../features/auth/transport";
import { FormField } from "../../components/shared/form-field";

export default function ResetPassword() {
  const [token, setToken] = useState<string | null>(null);
  const [complete, setComplete] = useState(false);
  useEffect(() => {
    function readLink() {
      const result = verification.safeParse({
        token: new URLSearchParams(location.hash.slice(1)).get("token"),
      });
      setComplete(false);
      setToken(result.success ? result.data.token : "");
    }
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);
  return (
    <AuthLayout mode="recovery">
      <h1>{complete ? "Password updated" : "Reset your password"}</h1>
      {complete ? (
        <div className="auth-actions">
          <p role="status">Sign in again with your new password.</p>
          <Link href="/login" className="primary-action">
            Sign in
          </Link>
        </div>
      ) : token === null ? (
        <p role="status">Reading reset link…</p>
      ) : !token ? (
        <div className="auth-actions">
          <p role="alert">Open the complete reset link from your email.</p>
          <Link href="/forgot-password">Request a new link</Link>
        </div>
      ) : (
        <ResetForm
          key={token}
          token={token}
          onComplete={() => {
            window.history.replaceState(null, "", "/reset-password");
            setToken("");
            setComplete(true);
            const updates = new BroadcastChannel("folio-session");
            updates.postMessage("identity-changed");
            updates.close();
          }}
        />
      )}
    </AuthLayout>
  );
}

function ResetForm({ token, onComplete }: { token: string; onComplete: () => void }) {
  const mutation = useAccountMutation();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<{ password: string; confirmation: string }>();
  if (mutation.error instanceof AuthFailure && mutation.error.code === "INVALID_RESET")
    return (
      <div className="auth-actions">
        <p role="alert">{authMessage(mutation.error)}</p>
        <Link href="/forgot-password">Request a new link</Link>
      </div>
    );
  return (
    <>
      <p className="auth-intro">
        Choose a password of 12 to 128 characters. Updating it signs you out on all devices.
      </p>
      <form
        noValidate
        onSubmit={handleSubmit(({ password, confirmation }) => {
          const result = resetInput.safeParse({ token, password });
          if (!result.success) {
            setError("password", { message: "Use 12 to 128 characters." }, { shouldFocus: true });
            return;
          }
          if (password !== confirmation) {
            setError("confirmation", { message: "Passwords must match." }, { shouldFocus: true });
            return;
          }
          mutation.mutate({ route: "reset-password", input: result.data }, { onSuccess: onComplete });
        })}
      >
        <FormField
          id="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          {...register("password")}
          error={errors.password?.message}
        />
        <FormField
          id="confirmation"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          required
          {...register("confirmation")}
          error={errors.confirmation?.message}
        />
        {mutation.isError && <p role="alert">{authMessage(mutation.error)}</p>}
        <button className="primary-action" type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Updating…" : "Update password"}
        </button>
      </form>
    </>
  );
}
