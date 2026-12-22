"use client";
import { Ellipsis, Link2, Mail } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { formatInZone } from "../engagement/public";
import { useStartConnect } from "../integrations/public";
import { ApiFailure, failureMessage, failureReference, useWorkspaceId } from "../tenancy/public";
import { type ChannelAccount, communicationApi, type MailboxProvider } from "./api";
import { lagText, mailboxState, syncErrorLabel } from "./labels";
import { useCommunicationCommand } from "./queries";

/** The latest sync, why the last one stopped and how far behind it is, or why there is none. */
function lastSync(account: ChannelAccount, zone: string) {
  if (account.status === "DISCONNECTED") return "Not syncing";
  const { lastErrorCode, lagSeconds, lastSuccessAt } = account.sync;
  if (lastErrorCode) return `${syncErrorLabel[lastErrorCode]} · ${lagText(lagSeconds ?? 0)} behind`;
  if (lastSuccessAt) return `Last sync ${formatInZone(lastSuccessAt, zone)}`;
  return "Waiting for the first sync";
}

/** Mailboxes as a table that becomes stacked rows on narrow screens. `inboxName` names the inbox each one feeds. */
export function MailboxTable({
  label,
  accounts,
  zone,
  inboxName,
  onDone,
}: {
  label: string;
  accounts: readonly ChannelAccount[];
  zone: string;
  inboxName?: (inboxId: string | null) => string;
  onDone: (message: string) => void;
}) {
  const headings = inboxName ? ["Mailbox", "Status", "Last sync", "Inbox", "Actions"] : ["Mailbox", "Status", "Last sync", "Actions"];
  return (
    <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
      <table aria-label={label} className="w-full border-collapse text-left text-sm max-md:block">
        <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
          <tr>
            {headings.map((heading) => (
              <th key={heading} scope="col" className={`px-4 py-2.5 font-medium ${heading === "Last sync" || heading === "Inbox" ? "max-md:hidden" : ""}`}>
                {heading === "Actions" ? <span className="sr-only">{heading}</span> : heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-md:block">
          {accounts.map((account) => {
            const state = mailboxState(account);
            return (
              <tr key={account.id} className={rowClass}>
                <td className={`${cellClass} max-md:col-span-2`}>
                  <span className="flex min-w-0 items-center gap-3">
                    <Mail className="box-content size-4 shrink-0 rounded-control bg-surface-muted p-2 text-ink-muted" aria-hidden="true" />
                    <span className="grid min-w-0">
                      <span className="font-medium text-ink [overflow-wrap:anywhere]">{account.address}</span>
                      <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">{account.providerName}</span>
                    </span>
                  </span>
                </td>
                <td className={cellClass}>
                  <Badge tone={state.tone}>{state.label}</Badge>
                </td>
                <td className={`${cellClass} text-ink-muted tabular-nums max-md:hidden`}>{lastSync(account, zone)}</td>
                {inboxName && <td className={`${cellClass} text-ink-muted max-md:hidden`}>{inboxName(account.inboxId)}</td>}
                <td className={`${cellClass} text-right`}>
                  {account.status !== "DISCONNECTED" && <MailboxActions account={account} onDone={onDone} />}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const rowClass =
  "border-t border-border-subtle align-middle first:border-t-0 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-2 max-md:px-4 max-md:py-3";
const cellClass = "px-4 py-3 max-md:p-0";

/** Pause, resume and disconnect. Disconnecting is named before it happens; pausing is undone with resume. */
function MailboxActions({ account, onDone }: { account: ChannelAccount; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const act = useCommunicationCommand(workspaceId, (action: "pause" | "resume" | "disconnect") =>
    communicationApi.act(workspaceId, account.id, action, account.version),
  );
  const done: Record<"pause" | "resume" | "disconnect", string> = {
    pause: `${account.address} is paused`,
    resume: `${account.address} is syncing again`,
    disconnect: `${account.address} was disconnected`,
  };
  const run = (action: "pause" | "resume" | "disconnect") =>
    act.mutate(action, {
      onSuccess: () => {
        setConfirming(false);
        onDone(done[action]);
      },
    });
  const failure = act.error ? { message: failureMessage(act.error), requestId: failureReference(act.error) } : null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for ${account.address}`} disabled={act.isPending}>
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {account.status === "PAUSED" ? (
            <DropdownMenuItem onSelect={() => run("resume")}>Resume sync</DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => run("pause")}>Pause sync</DropdownMenuItem>
          )}
          <DropdownMenuItem className="text-danger" onSelect={() => setConfirming(true)}>
            Disconnect…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {failure && !confirming && (
        <div className="mt-2 text-left">
          <ErrorState tone={act.error instanceof ApiFailure && act.error.status < 500 ? "warning" : "danger"} message={failure.message} requestId={failure.requestId} />
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          if (!open) act.reset();
        }}
        title={`Disconnect ${account.address}?`}
        description={
          account.kind === "SHARED"
            ? "Folio stops reading and sending from this mailbox at once, and its access at the provider is revoked. Conversations already kept stay. To use it again, connect it anew."
            : "Folio stops reading and sending from this mailbox at once, and its access at the provider is revoked. Emails already kept stay on their records. To use it again, connect it anew."
        }
        confirmLabel="Disconnect"
        pendingLabel="Disconnecting…"
        pending={act.isPending}
        error={failure}
        returnFocusTo={trigger}
        onConfirm={() => run("disconnect")}
      />
    </>
  );
}

/**
 * Connecting a mailbox: with one provider the button goes straight to its consent page; with several, a dialog asks
 * which first. The provider brings the member back to the page they started from.
 */
export function ConnectMailbox({
  kind,
  providers,
  label,
  variant = "secondary",
}: {
  kind: "PERSONAL" | "SHARED";
  providers: readonly MailboxProvider[];
  label: string;
  variant?: "secondary" | "primary";
}) {
  const workspaceId = useWorkspaceId();
  const connect = useStartConnect();
  const [choosing, setChoosing] = useState(false);
  const [provider, setProvider] = useState(providers[0]?.code ?? "");
  const start = (code: string) => connect.mutate(() => communicationApi.connect(workspaceId, { provider: code, kind }));
  const only = providers.length === 1 ? providers[0] : undefined;
  const failure = connect.error ? <ErrorState message={failureMessage(connect.error)} requestId={failureReference(connect.error)} /> : null;
  if (providers.length === 0) return null;
  return (
    <>
      <Button
        variant={variant}
        pending={connect.isPending && !choosing}
        pendingLabel="Opening…"
        aria-label={only ? `${label} with ${only.name}` : undefined}
        onClick={() => (only ? start(only.code) : setChoosing(true))}
      >
        <Link2 aria-hidden="true" />
        {label}
      </Button>
      {!choosing && failure && <InlineFailure>{failure}</InlineFailure>}
      <Dialog
        open={choosing}
        onOpenChange={(open) => {
          if (connect.isPending) return;
          setChoosing(open);
          if (!open) connect.reset();
        }}
      >
        <DialogContent title={label} description="You'll sign in at the provider and approve access. Folio never sees your password.">
          <form
            noValidate
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (provider) start(provider);
            }}
          >
            <RadioGroupField
              name="mailbox-provider"
              legend="Provider"
              required
              value={provider}
              onChange={setProvider}
              disabled={connect.isPending}
              options={providers.map((entry) => ({ value: entry.code, label: entry.name }))}
            />
            {failure}
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={connect.isPending}>Cancel</Button>
              </DialogClose>
              <Button type="submit" variant="primary" pending={connect.isPending} pendingLabel="Opening…">
                Continue
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function InlineFailure({ children }: { children: ReactNode }) {
  return <div className="basis-full">{children}</div>;
}

/** The provider's successful return carries `?connected=`: said once, then cleared from the address. */
export function useConnectedToast(show: (message: string) => void) {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("connected")) return;
    show("Mailbox connected.");
    router.replace(pathname);
  }, [router, pathname, show]);
}
