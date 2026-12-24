"use client";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useRef, useState } from "react";
import { TextField } from "../../components/fields";
import { Button, ErrorState, FailureCallout, Loading, Skeleton } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { AuthFrame } from "./frame";
import { useForm } from "../../lib/form";

/** The six digits of the authenticator; at a first sign-in, after setting it up. */
export function CodeStep({ enrolling, next, onStartAgain }: { enrolling: boolean; next: string; onStartAgain: (why?: string) => void }) {
  const [code, setCode] = useState("");
  const [left, setLeft] = useState<number>();
  const startAgain = useRef(onStartAgain);
  startAgain.current = onStartAgain;

  const form = useForm(
    (): Record<string, string> => (/^\d{6}$/.test(code) ? {} : { code: "Enter the six digits." }),
    async () => {
      setLeft(undefined);
      try {
        await api("POST", "verify", { body: { code } });
        // A full page load: nothing of an earlier session stays in memory.
        window.location.replace(next);
        await new Promise(() => {});
      } catch (error) {
        setCode("");
        if (!(error instanceof ApiFailure) || error.status !== 401) throw error;
        const attempts = error.code === "INVALID_CODE" ? Number(error.details.attemptsLeft) : 0;
        if (attempts > 0) return setLeft(attempts);
        startAgain.current(error.code === "INVALID_CODE" ? "Too many wrong codes. Start again with your password." : "Your sign-in took too long. Start again with your password.");
      }
    },
  );

  const input = (
    <form className="stack" method="post" noValidate onSubmit={form.onSubmit}>
      {form.failed !== undefined && <FailureCallout error={form.failed} />}
      <TextField
        label="Verification code"
        name="code"
        inputClass="code-input"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        maxLength={6}
        autoFocus={!enrolling}
        value={code}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
        error={left === undefined ? form.errors.code : `That code is not correct. ${left} ${left === 1 ? "attempt" : "attempts"} left.`}
      />
      <Button type="submit" variant="primary" className="btn-block" pending={form.pending} pendingLabel="Verifying…">
        {enrolling ? "Confirm and sign in" : "Verify and sign in"}
      </Button>
    </form>
  );
  const other = (
    <div className="row between small">
      <button type="button" className="btn btn-link" onClick={() => onStartAgain()}>
        Use another account
      </button>
      {!enrolling && <span className="muted">Lost your device? Ask a Super Admin.</span>}
    </div>
  );
  if (!enrolling) {
    return (
      <AuthFrame title="Enter your verification code" intro="Open your authenticator app and enter the 6-digit code. Required for every administrator.">
        {input}
        {other}
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title="Set up your authenticator" intro="From now on you sign in with your password and a code from your phone.">
      <Authenticator onEnded={() => startAgain.current("Your sign-in took too long. Start again with your password.")}>{input}</Authenticator>
      {other}
    </AuthFrame>
  );
}

function Authenticator({ onEnded, children }: { onEnded: () => void; children: React.ReactNode }) {
  const [key, setKey] = useState<Schema["OperatorAuthenticator"]>();
  const [failed, setFailed] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const asked = useRef(false);
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setKey((await api<Schema["OperatorAuthenticatorResponse"]>("POST", "enrol")).data);
      setFailed(undefined);
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 401) ended.current();
      else setFailed(error);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    // Each request makes a new key and ends the one before, so a repeated effect must not ask again.
    if (asked.current) return;
    asked.current = true;
    void load();
  }, [load]);
  if (failed !== undefined) return <ErrorState error={failed} onRetry={load} retrying={loading} />;
  if (!key) {
    return (
      <Loading label="Preparing your key">
        <Skeleton height={200} />
        <Skeleton width="70%" />
      </Loading>
    );
  }
  return (
    <>
      <ol className="auth-steps">
        <li>Install an authenticator app on your phone, for example Google Authenticator or 1Password.</li>
        <li>Scan this code with it, or type the key.</li>
        <li>Enter the six digits it shows.</li>
      </ol>
      <div className="enrol-code">
        <QRCodeSVG value={key.uri} size={176} title="Code for your authenticator app" />
      </div>
      <div className="field">
        <span className="label">Key to type instead</span>
        <code className="chip mono">{key.secret.match(/.{1,4}/g)?.join(" ")}</code>
      </div>
      {children}
    </>
  );
}
