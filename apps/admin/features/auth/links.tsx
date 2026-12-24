"use client";
import { Link2Off } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PasswordField, TextField } from "../../components/fields";
import { Button, Callout, FailureCallout } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { CodeStep } from "./code-step";
import { AuthFrame } from "./frame";
import { required, useForm } from "../../lib/form";
import { PasswordRules, newPasswordErrors } from "../../components/password-rules";

/**
 * The secret of a link from an email. It stands after the `#`, which browsers do not send to a server, and leaves the
 * address at once so that it does not stay in the history. `null` until read.
 */
function useLinkToken(): string | null {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const found = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (found) window.history.replaceState(window.history.state, "", window.location.pathname);
    // A repeated effect finds the address already clean and keeps what the first one read.
    setToken((before) => found ?? before ?? "");
  }, []);
  return token;
}

const BadLink = ({ next }: { next: React.ReactNode }) => (
  <AuthFrame icon={Link2Off} title="This link does not work" intro="It has expired, was already used, or is incomplete.">
    {next}
  </AuthFrame>
);
const linkEnded = (error: unknown) => error instanceof ApiFailure && (error.code === "LINK_INVALID" || error.details.token !== undefined);

function NewPassword({ submit, form }: { submit: string; form: ReturnType<typeof useForm> }) {
  const [password, setPassword] = useState("");
  return (
    <form className="stack" method="post" noValidate onSubmit={form.onSubmit}>
      {form.failed !== undefined && <FailureCallout error={form.failed} />}
      <PasswordField label="New password" name="password" required autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} error={form.errors.password} />
      <PasswordRules value={password} />
      <PasswordField label="Repeat new password" name="confirm" required autoComplete="new-password" error={form.errors.confirm} />
      <Button type="submit" variant="primary" className="btn-block" pending={form.pending} pendingLabel="Saving…">
        {submit}
      </Button>
    </form>
  );
}

export function ResetPassword() {
  const token = useLinkToken();
  const [done, setDone] = useState(false);
  const [ended, setEnded] = useState(false);
  const form = useForm(newPasswordErrors, async ({ password }) => {
    try {
      await api("POST", "reset-password", { body: { token, password } });
      setDone(true);
    } catch (error) {
      if (!linkEnded(error)) throw error;
      setEnded(true);
    }
  });
  if (token === "" || ended) {
    return (
      <BadLink
        next={
          <Link className="btn btn-primary btn-block" href="/forgot-password">
            Ask for a new link
          </Link>
        }
      />
    );
  }
  return (
    <AuthFrame title="Choose a new password" intro="Use a password you do not use anywhere else.">
      {done ? (
        <>
          <Callout tone="success">Your password is changed. Every session was signed out.</Callout>
          <Link className="btn btn-primary btn-block" href="/login">
            Sign in
          </Link>
        </>
      ) : (
        <NewPassword submit="Change password" form={form} />
      )}
    </AuthFrame>
  );
}

export function AcceptInvitation() {
  const token = useLinkToken();
  const [accepted, setAccepted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [again, setAgain] = useState<string>();
  const form = useForm(newPasswordErrors, async ({ password }) => {
    try {
      await api<Schema["OperatorSignInStepResponse"]>("POST", "accept-invitation", { body: { token, password } });
      setAccepted(true);
    } catch (error) {
      if (!linkEnded(error)) throw error;
      setEnded(true);
    }
  });
  if (again !== undefined) {
    return (
      <AuthFrame title="Sign in to go on" intro={again || "Your password is saved."}>
        <Link className="btn btn-primary btn-block" href="/login">
          Sign in
        </Link>
      </AuthFrame>
    );
  }
  if (accepted) return <CodeStep enrolling next="/" onStartAgain={(why) => setAgain(why ?? "")} />;
  if (token === "" || ended) return <BadLink next={<Callout tone="neutral">Ask the Super Admin who invited you to send it again.</Callout>} />;
  return (
    <AuthFrame title="Welcome to Platform Admin" intro="Choose a password. After that you set up your authenticator app.">
      <NewPassword submit="Save and continue" form={form} />
    </AuthFrame>
  );
}

export function ForgotPassword() {
  const [sentTo, setSentTo] = useState<string>();
  const form = useForm(
    (values) => required(values, { email: "Enter your work email." }),
    async ({ email = "" }) => {
      await api("POST", "forgot-password", { body: { email: email.trim() } });
      setSentTo(email.trim());
    },
  );
  return (
    <AuthFrame title="Reset your password" intro="Enter your work email. We send a link if it belongs to an administrator.">
      {sentTo ? (
        <Callout tone="success">
          If an administrator account exists for <strong>{sentTo}</strong>, a reset link is on its way. It works once and expires in 30 minutes.
        </Callout>
      ) : (
        <form className="stack" method="post" noValidate onSubmit={form.onSubmit}>
          {form.failed !== undefined && <FailureCallout error={form.failed} />}
          <TextField label="Work email" name="email" type="email" required autoComplete="username" error={form.errors.email} />
          <Button type="submit" variant="primary" className="btn-block" pending={form.pending} pendingLabel="Sending…">
            Send reset link
          </Button>
        </form>
      )}
      <Link className="small" href="/login">
        Back to sign in
      </Link>
    </AuthFrame>
  );
}
