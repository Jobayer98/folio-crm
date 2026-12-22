"use client";
import { Mail, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { TableSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { ReturnBanner } from "../integrations/public";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { storedFrom } from "./labels";
import { ConnectMailbox, MailboxTable, useConnectedToast } from "./mailboxes";
import { useChannelAccounts, useMailboxProviders } from "./queries";
import { TemplatesSection } from "./templates";

const columns = [
  { label: "Mailbox", cell: "titleAndDetail" },
  { label: "Status", cell: "badge" },
  { label: "Last sync", className: "hidden md:table-cell" },
] as const;

const order = { ACTIVE: 0, PAUSED: 1, DISCONNECTED: 2 } as const;

/** The statement and the list, in their places, before the first answer. */
export function MyMailboxSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-6">
      <div className="grid gap-2 rounded-surface border border-border-subtle bg-surface px-4 py-4">
        <TextSkeleton line="h-5" className="w-40" />
        <TextSkeleton className="w-full max-w-xl" />
        <TextSkeleton className="w-3/4 max-w-lg" />
      </div>
      <TableSkeleton columns={columns} actions rows={1} />
    </div>
  );
}

/** "My mailbox": a member's own mailbox, what Folio keeps from it, and pause or disconnect (BR-COM-001). */
export function MyMailbox() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const allowed = Boolean(membership.data?.permissions.includes("mailbox.connect"));
  const settings = useWorkspaceSettings(workspaceId);
  const accounts = useChannelAccounts(workspaceId, allowed);
  const providers = useMailboxProviders(workspaceId, allowed);
  const [toast, setToast] = useState<string | null>(null);
  useConnectedToast(setToast);
  const zone = settings.data?.timezone;
  const failed = [membership, accounts, providers].find((query) => failureScope(query) === "load");
  const own = (accounts.data ?? []).filter((account) => account.kind === "PERSONAL").sort((a, b) => order[a.status] - order[b.status]);
  const connected = own.some((account) => account.status !== "DISCONNECTED");

  return (
    <div className="grid min-w-0 max-w-work gap-6">
      <PageHeader
        title="My mailbox"
        description="Connect your work mailbox, and email with your contacts and leads appears on their records."
        actions={allowed && connected && providers.data ? <ConnectMailbox kind="PERSONAL" providers={providers.data} label="Connect another mailbox" /> : undefined}
      />
      <ReturnBanner />
      {membership.data && !allowed ? (
        <p className="m-0 text-sm text-ink-muted">Your role in this workspace can't connect a mailbox. Ask an owner or admin if you need one.</p>
      ) : failed ? (
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      ) : !accounts.data || !providers.data || !zone ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading your mailbox" />
          <MyMailboxSkeleton />
        </div>
      ) : (
        <>
          {failureScope(accounts) === "refresh" && <RefreshFailure requestId={failureReference(accounts.error)} onRetry={() => void accounts.refetch()} />}
          <section aria-labelledby="stored-title" className="grid gap-2 rounded-surface border border-border-subtle bg-surface px-4 py-4">
            <h2 id="stored-title" className="m-0 flex items-center gap-2 text-base font-semibold text-ink">
              <ShieldCheck className="size-4 text-success" aria-hidden="true" />
              What Folio keeps
            </h2>
            <ul className="m-0 grid list-disc gap-1 pl-5 text-sm text-ink-muted">
              {storedFrom.PERSONAL.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
          {own.length === 0 ? (
            <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
              <Mail className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
              <h2 className="m-0 text-base font-semibold text-ink">No mailbox connected</h2>
              {providers.data.length === 0 ? (
                <p className="m-0 max-w-md text-sm text-ink-muted">No mailbox provider is set up on this server yet. Ask an owner or admin.</p>
              ) : (
                <>
                  <p className="m-0 max-w-md text-sm text-ink-muted">You'll sign in at your email provider and approve access. Folio never sees your password.</p>
                  <div className="mt-2 flex flex-wrap justify-center gap-2">
                    <ConnectMailbox kind="PERSONAL" providers={providers.data} label="Connect my mailbox" variant="primary" />
                  </div>
                </>
              )}
            </div>
          ) : (
            <section aria-labelledby="mine-title" className="grid min-w-0 gap-3">
              <h2 id="mine-title" className="m-0 text-base font-semibold text-ink">
                Your mailboxes
              </h2>
              <MailboxTable label="Your mailboxes" accounts={own} zone={zone} onDone={setToast} />
              {!connected && providers.data.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  <ConnectMailbox kind="PERSONAL" providers={providers.data} label="Connect my mailbox" variant="primary" />
                </div>
              )}
            </section>
          )}
          {membership.data?.permissions.includes("conversations.reply") && (
            <TemplatesSection workspaceId={workspaceId} canShare={membership.data.permissions.includes("templates.manage")} onDone={setToast} />
          )}
        </>
      )}
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
