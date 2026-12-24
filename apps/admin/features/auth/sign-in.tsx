"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { PasswordField, TextField } from "../../components/fields";
import { Button, Callout, FailureCallout } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { returnPath, withReturn } from "../../lib/return-path";
import { CodeStep } from "./code-step";
import { AuthFrame } from "./frame";
import { required, useForm } from "../../lib/form";

type Step = "password" | "code" | "enrol";

/** Signing in: the password, then the code, or its set-up at the first time. */
export function SignIn() {
  const query = useSearchParams();
  const next = returnPath(query.get("next"));
  const [step, setStep] = useState<Step>("password");
  const [notice, setNotice] = useState(query.has("signedout") ? "You are signed out." : undefined);
  const form = useForm(
    (values) => required(values, { email: "Enter your work email.", password: "Enter your password." }),
    async ({ email = "", password }) => {
      setNotice(undefined);
      const { data } = await api<Schema["OperatorSignInStepResponse"]>("POST", "login", { body: { email: email.trim(), password } });
      setStep(data.step);
    },
  );
  if (step !== "password") {
    return (
      <CodeStep
        enrolling={step === "enrol"}
        next={next}
        onStartAgain={(why) => {
          setStep("password");
          setNotice(why);
        }}
      />
    );
  }
  return (
    <AuthFrame title="Sign in to Platform Admin" intro="Administrator accounts are created by invitation. There is no public registration.">
      {form.failed !== undefined ? <FailureCallout error={form.failed} /> : notice && <Callout tone="neutral">{notice}</Callout>}
      <form className="stack" method="post" noValidate onSubmit={form.onSubmit}>
        <TextField label="Work email" name="email" type="email" required autoComplete="username" error={form.errors.email} />
        <PasswordField label="Password" name="password" required autoComplete="current-password" error={form.errors.password} />
        <div className="row between">
          <span />
          <Link className="small" href="/forgot-password">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" variant="primary" className="btn-block" pending={form.pending} pendingLabel="Checking…">
          Continue
        </Button>
      </form>
    </AuthFrame>
  );
}

export function SessionExpiredLink() {
  const query = useSearchParams();
  return (
    <Link className="btn btn-primary btn-block" href={withReturn("/login", returnPath(query.get("next")))}>
      Sign in again
    </Link>
  );
}
