"use client";
import { Eye, ShieldCheck } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CopyField } from "../../components/shared/copy-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { ButtonSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { failureMessage, failureReference, failureScope, useSession } from "../tenancy/public";
import { accountApi, type MfaSetup, type MfaStatus } from "./api";
import { CodeForm } from "./code-form";
import { useMfaCommand, useMfaStatus } from "./queries";
import { RecoveryCodes } from "./recovery-codes";

export const securityDescription = "How you sign in to Folio. This applies to your account in every workspace.";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function Panel({ badge, children }: { badge?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby="two-step-title" className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <div className="flex flex-wrap items-center gap-3 border-b border-border-subtle px-4 py-3">
        <h2 id="two-step-title" className="m-0 flex items-center gap-2 text-base font-semibold text-ink">
          <ShieldCheck className="size-4 text-ink-muted" aria-hidden="true" />
          Two-step sign-in
        </h2>
        {badge}
      </div>
      <div className="grid gap-4 px-4 py-4 text-sm text-ink">{children}</div>
    </section>
  );
}

export function AccountSecuritySkeleton() {
  return (
    <div aria-hidden="true">
      <Panel>
        <TextSkeleton className="w-full max-w-xl" />
        <TextSkeleton className="w-3/4 max-w-lg" />
        <ButtonSkeleton primary className="w-48" />
      </Panel>
    </div>
  );
}

/** Your account → Security: two-step sign-in with an authenticator app, and its recovery codes. */
export function AccountSecurity() {
  return (
    <div className="grid min-w-0 max-w-content gap-6">
      <PageHeader title="Security" description={securityDescription} />
      <TwoStepSignIn />
    </div>
  );
}

/**
 * Turning it on and off, and its recovery codes. `onBusy` says when a key or codes are on the screen that leaving would
 * lose; pass a stable function.
 */
export function TwoStepSignIn({ onBusy }: { onBusy?: (busy: boolean) => void }) {
  const { identity } = useSession();
  const status = useMfaStatus();
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  // A key counts only until it is on, which another tab can have done.
  const busy = codes !== null || (setup !== null && !status.data?.enabled);
  useEffect(() => onBusy?.(busy), [onBusy, busy]);
  const turnedOff = (message: string) => {
    setSetup(null);
    setToast(message);
  };
  const showCodes = (made: readonly string[]) => {
    setCodes(made);
    setSetup(null);
  };
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const scope = failureScope(status);

  const content = () => {
    if (identity.demo) {
      return (
        <p className="m-0 flex items-start gap-2 rounded-control border border-border-subtle bg-surface-subtle p-3 text-sm text-ink-muted">
          <Eye className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          The demo account is shared, so its sign-in can't be changed. Create your own account to use two-step sign-in.
        </p>
      );
    }
    // The codes stay whatever happens to the status behind them: nobody can show them again.
    if (codes) {
      return (
        <Panel badge={<Badge tone="success">On</Badge>}>
          <RecoveryCodes
            codes={codes}
            onDone={() => {
              setCodes(null);
              setToast("Two-step sign-in is on.");
            }}
          />
        </Panel>
      );
    }
    if (scope === "load") return <ErrorState message={failureMessage(status.error)} requestId={failureReference(status.error)} onRetry={() => void status.refetch()} />;
    if (!status.data) {
      return (
        <div aria-busy="true">
          <LoadingStatus label="Loading your sign-in settings" />
          <AccountSecuritySkeleton />
        </div>
      );
    }
    return (
      <>
        {scope === "refresh" && <RefreshFailure requestId={failureReference(status.error)} onRetry={() => void status.refetch()} />}
        {status.data.enabled ? <TurnedOn status={status.data} onCodes={showCodes} onDone={turnedOff} /> : <TurnedOff setup={setup} onSetup={setSetup} onCodes={showCodes} />}
      </>
    );
  };
  return (
    <>
      {content()}
      <Toast message={toast} onDismiss={dismiss} />
    </>
  );
}

function TurnedOff({ setup, onSetup, onCodes }: { setup: MfaSetup | null; onSetup: (setup: MfaSetup | null) => void; onCodes: (codes: readonly string[]) => void }) {
  const start = useMfaCommand(() => accountApi.start(), onSetup);
  const confirm = useMfaCommand(accountApi.confirm, onCodes);
  if (!setup) {
    return (
      <Panel badge={<Badge tone="outline">Off</Badge>}>
        <p className="m-0 max-w-xl text-ink-muted">
          After your password, Folio asks for a 6-digit code from an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password. A stolen password alone can't open your account.
        </p>
        {start.isError && <ErrorState message={failureMessage(start.error)} requestId={failureReference(start.error)} />}
        <div>
          <Button variant="primary" pending={start.isPending} pendingLabel="Preparing your key…" onClick={() => start.mutate(undefined)}>
            Turn on two-step sign-in
          </Button>
        </div>
      </Panel>
    );
  }
  return (
    <Panel badge={<Badge tone="info">Setting up</Badge>}>
      <ol className="m-0 grid gap-6 pl-5">
        <li>
          <h3 className="m-0 text-sm font-medium">Scan this code with your authenticator app</h3>
          <div className="mt-3 flex flex-wrap items-start gap-5">
            <QRCodeSVG value={setup.uri} size={176} marginSize={2} title="Code for your authenticator app" className="shrink-0 rounded-control border border-border-subtle" />
            <div className="min-w-0 flex-[1_1_16rem]">
              <CopyField id="mfa-key" label="Key to type instead" value={setup.secret} hint="For an app that can't scan. Keep it to yourself." />
            </div>
          </div>
        </li>
        <li>
          <h3 className="m-0 mb-3 text-sm font-medium">Enter the 6-digit code the app shows</h3>
          <div className="max-w-xs">
            <CodeForm id="mfa-confirm" error={confirm.error} pending={confirm.isPending} onCode={(code) => confirm.mutate(code)}>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="primary" pending={confirm.isPending} pendingLabel="Turning on…">
                  Turn on
                </Button>
                <Button
                  variant="ghost"
                  disabled={confirm.isPending}
                  onClick={() => {
                    confirm.reset();
                    onSetup(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </CodeForm>
          </div>
        </li>
      </ol>
    </Panel>
  );
}

function TurnedOn({ status, onCodes, onDone }: { status: MfaStatus; onCodes: (codes: readonly string[]) => void; onDone: (message: string) => void }) {
  const [asking, setAsking] = useState<"codes" | "off" | null>(null);
  const left = status.recoveryCodesLeft;
  return (
    <Panel badge={<Badge tone="success">On</Badge>}>
      <p className="m-0 text-ink-muted">
        {status.enabledAt && `On since ${dateFormat.format(new Date(status.enabledAt))}. `}Each sign-in asks for a code from your authenticator app.
      </p>
      <p className="m-0">
        {left === 0 ? "You have no recovery codes left. Make new ones, or a lost phone locks you out." : `${left} of 10 recovery codes left.`}
      </p>
      <p className="m-0 text-ink-muted">Making new codes and turning this off both need a code from your app. Folio can't do it for you.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setAsking("codes")}>Make new recovery codes</Button>
        <Button variant="ghost" onClick={() => setAsking("off")}>
          Turn off
        </Button>
      </div>
      {asking === "codes" && (
        <CodeDialog
          title="Make new recovery codes"
          description="Your earlier recovery codes stop working, and your other devices are signed out."
          action={accountApi.renewCodes}
          label="Make new codes"
          pendingLabel="Making new codes…"
          onClose={() => setAsking(null)}
          onSuccess={onCodes}
        />
      )}
      {asking === "off" && (
        <CodeDialog
          danger
          title="Turn off two-step sign-in"
          description="Your password alone will open your account again, and your other devices are signed out. A workspace that requires two-step sign-in closes to you until you turn it on again."
          action={accountApi.disable}
          label="Turn off"
          pendingLabel="Turning off…"
          onClose={() => setAsking(null)}
          onSuccess={() => onDone("Two-step sign-in is off. Your other devices were signed out.")}
        />
      )}
    </Panel>
  );
}

function CodeDialog<Answer>({ title, description, action, label, pendingLabel, danger = false, onClose, onSuccess }: {
  title: string;
  description: string;
  action: (code: string) => Promise<Answer>;
  label: string;
  pendingLabel: string;
  danger?: boolean;
  onClose: () => void;
  onSuccess: (answer: Answer) => void;
}) {
  const command = useMfaCommand(action, (answer) => {
    onSuccess(answer);
    onClose();
  });
  return (
    <Dialog open onOpenChange={(open) => !open && !command.isPending && onClose()}>
      <DialogContent title={title} description={description}>
        <CodeForm id="mfa-current-code" error={command.error} pending={command.isPending} onCode={(code) => command.mutate(code)}>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={command.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant={danger ? "danger" : "primary"} pending={command.isPending} pendingLabel={pendingLabel}>
              {label}
            </Button>
          </DialogFooter>
        </CodeForm>
      </DialogContent>
    </Dialog>
  );
}
