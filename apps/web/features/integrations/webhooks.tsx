"use client";
import { CircleAlert, Ellipsis, Inbox, Plus, Webhook as WebhookIcon } from "lucide-react";
import { useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { HiddenPage } from "../../components/shared/hidden-page";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { SelectField } from "../../components/shared/select-field";
import { TableSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { integrationsApi, type Webhook, type WebhookAttempt, type WebhookList } from "./api";
import { attemptErrorText, attemptStatus, webhookEventLabel } from "./labels";
import { useIntegrationsCommand, useWebhookAttempts, useWebhooks } from "./queries";
import { WebhookDialog } from "./webhook-subscription-dialog";

export const webhooksDescription = "Send events to other apps, such as Zapier or Make, or to your own systems. Owners and admins manage them.";

const columns = [
  { label: "Address", cell: "titleAndDetail" },
  { label: "Events", className: "hidden md:table-cell" },
  { label: "Status", cell: "badge" },
  { label: "Last delivery", className: "hidden lg:table-cell" },
] as const;
const attemptColumns = [{ label: "Time" }, { label: "Event" }, { label: "Record" }, { label: "Result", cell: "badge" }, { label: "Took" }] as const;

export function WebhooksSkeleton() {
  return (
    <section className="grid min-w-0 gap-3">
      <h2 className="m-0 text-base font-semibold text-ink">Webhooks</h2>
      <TableSkeleton columns={columns} actions rows={2} />
    </section>
  );
}

const hostOf = (webhook: Webhook) => new URL(webhook.url).host;
const cell = "px-4 py-3 max-md:p-0";
const headCell = "px-4 py-2.5 font-medium";

/** Settings → Webhooks: where Folio sends events, how that goes, and the log of what was sent. */
export function WebhooksSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const allowed = Boolean(membership.data?.permissions.includes("integrations.manage"));
  const settings = useWorkspaceSettings(workspaceId);
  const webhooks = useWebhooks(workspaceId, allowed);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  if (membership.data && !allowed) return <HiddenPage />;
  const zone = settings.data?.timezone;
  const failed = [membership, settings, webhooks].find((query) => failureScope(query) === "load");

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader level={2} title="Webhooks" description={webhooksDescription} />
      {failed ? (
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      ) : !webhooks.data || !zone ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading webhooks" />
          <WebhooksSkeleton />
        </div>
      ) : (
        <>
          {failureScope(webhooks) === "refresh" && <RefreshFailure requestId={failureReference(webhooks.error)} onRetry={() => void webhooks.refetch()} />}
          <WebhookSection workspaceId={workspaceId} list={webhooks.data} zone={zone} onCreate={() => setCreating(true)} onDone={setToast} />
          {webhooks.data.data.length > 0 && <AttemptsSection workspaceId={workspaceId} webhooks={webhooks.data.data} zone={zone} />}
        </>
      )}
      {creating && webhooks.data && <WebhookDialog available={webhooks.data.availableEvents} onClose={() => setCreating(false)} onDone={setToast} />}
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

function WebhookSection({
  workspaceId,
  list,
  zone,
  onCreate,
  onDone,
}: {
  workspaceId: string;
  list: WebhookList;
  zone: string;
  onCreate: () => void;
  onDone: (message: string) => void;
}) {
  const rows = list.data;
  const full = rows.length >= list.limit;
  const test = useIntegrationsCommand(workspaceId, (webhook: Webhook) => integrationsApi.testSubscription(workspaceId, webhook.id));
  const resume = useIntegrationsCommand(workspaceId, (webhook: Webhook) =>
    integrationsApi.resumeSubscription(workspaceId, webhook.id, { expectedVersion: webhook.version }),
  );
  const [tested, setTested] = useState<{ host: string; reason: string } | null>(null);
  const failure = test.error ?? resume.error;
  const reset = () => {
    test.reset();
    resume.reset();
    setTested(null);
  };

  const runTest = (webhook: Webhook) => {
    reset();
    test.mutate(webhook, {
      onSuccess: ({ delivered, errorCode, statusCode, durationMs }) => {
        if (delivered) onDone(`Test delivered to ${hostOf(webhook)} in ${durationMs.toLocaleString()} ms`);
        else setTested({ host: hostOf(webhook), reason: attemptErrorText(errorCode, statusCode) ?? "It was not accepted" });
      },
    });
  };
  const runResume = (webhook: Webhook) => {
    reset();
    resume.mutate(webhook, { onSuccess: () => onDone(`Webhook to ${hostOf(webhook)} resumed`) });
  };

  const add = (
    <Button variant="primary" disabled={full} aria-describedby={full ? "webhooks-limit" : undefined} onClick={onCreate}>
      <Plus aria-hidden="true" />
      New webhook
    </Button>
  );
  return (
    <section aria-labelledby="webhooks-title" className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id="webhooks-title" className="m-0 text-base font-semibold text-ink">
            Webhooks
          </h2>
          <p id="webhooks-limit" className="m-0 text-sm text-ink-muted">
            {rows.length} of {list.limit} webhooks{full && rows.length > 0 ? ". Delete one to add another." : ""}
          </p>
        </div>
        {rows.length > 0 && add}
      </div>
      {rows
        .filter((webhook) => webhook.status === "PAUSED")
        .map((webhook) => (
          <div key={webhook.id} role="status" className="flex flex-wrap items-start gap-3 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3 text-sm">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <div className="grid min-w-0 flex-1 basis-56 gap-0.5">
              <span className="font-medium text-ink [overflow-wrap:anywhere]">The webhook to {hostOf(webhook)} is paused</span>
              <span className="text-ink-muted">
                Deliveries kept failing. Correct the cause and test it, then resume: events of the last 30 days that were not delivered are sent then.
              </span>
            </div>
            <Button size="sm" pending={resume.isPending && resume.variables?.id === webhook.id} pendingLabel="Resuming…" disabled={resume.isPending} onClick={() => runResume(webhook)}>
              Resume
            </Button>
          </div>
        ))}
      {failure ? <ErrorState message={failureMessage(failure)} requestId={failureReference(failure)} /> : null}
      {tested && <ErrorState message={`The test to ${tested.host} failed. ${tested.reason}.`} />}
      {rows.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
          <WebhookIcon className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
          <h3 className="m-0 text-base font-semibold text-ink">No webhooks yet</h3>
          <p className="m-0 max-w-md text-sm text-ink-muted">Pick events and an HTTPS address. Folio signs each message so the receiver can check it.</p>
          <div className="mt-2">{add}</div>
        </div>
      ) : (
        <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
          <table aria-label="Webhooks" className="w-full border-collapse text-left text-sm max-md:block">
            <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
              <tr>
                {columns.map(({ label }) => (
                  <th key={label} scope="col" className={`${headCell} ${label === "Last delivery" ? "max-lg:hidden" : ""}`}>
                    {label}
                  </th>
                ))}
                <th scope="col" className={headCell}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {rows.map((webhook) => (
                <WebhookRow
                  key={webhook.id}
                  workspaceId={workspaceId}
                  webhook={webhook}
                  available={list.availableEvents}
                  zone={zone}
                  testing={test.isPending && test.variables?.id === webhook.id}
                  busy={test.isPending || resume.isPending}
                  onTest={() => runTest(webhook)}
                  onResume={() => runResume(webhook)}
                  onDone={onDone}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function WebhookRow({
  workspaceId,
  webhook,
  available,
  zone,
  testing,
  busy,
  onTest,
  onResume,
  onDone,
}: {
  workspaceId: string;
  webhook: Webhook;
  available: WebhookList["availableEvents"];
  zone: string;
  testing: boolean;
  busy: boolean;
  onTest: () => void;
  onResume: () => void;
  onDone: (message: string) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const remove = useIntegrationsCommand(workspaceId, () => integrationsApi.deleteSubscription(workspaceId, webhook.id));
  const host = hostOf(webhook);
  return (
    <tr className="border-t border-border-subtle align-middle first:border-t-0 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3">
      <td className={cell}>
        <span className="grid min-w-0">
          <span className="font-medium text-ink [overflow-wrap:anywhere]">{webhook.url}</span>
          <span className="text-xs text-ink-muted">Added by {webhook.createdBy.name}</span>
        </span>
      </td>
      <td className={`${cell} text-ink-muted max-md:order-3 max-md:col-span-2`}>{webhook.events.map((event) => webhookEventLabel[event]).join(", ")}</td>
      <td className={`${cell} max-md:order-4 max-md:col-span-2`}>
        {webhook.status === "PAUSED" ? <Badge tone="warning">Paused</Badge> : webhook.failureCount > 0 ? <Badge tone="danger">Failing</Badge> : <Badge tone="success">Active</Badge>}
      </td>
      <td className={`${cell} text-ink-muted tabular-nums max-lg:hidden`}>
        {webhook.lastAttemptAt ? (
          <span className="grid">
            <span>{formatInZone(webhook.lastAttemptAt, zone)}</span>
            {webhook.lastErrorCode && <span className="text-xs">{attemptErrorText(webhook.lastErrorCode, webhook.lastStatusCode)}</span>}
          </span>
        ) : (
          "Nothing sent yet"
        )}
      </td>
      <td className={`${cell} max-md:order-2`}>
        <span className="flex items-center justify-end gap-1">
          <Button size="sm" aria-label={`Test ${host}`} pending={testing} pendingLabel="Testing…" disabled={busy && !testing} onClick={onTest}>
            Test
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for ${host}`}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setDialog("edit")}>Edit…</DropdownMenuItem>
              {webhook.status === "PAUSED" && (
                <DropdownMenuItem disabled={busy} onSelect={onResume}>
                  Resume
                </DropdownMenuItem>
              )}
              <DropdownMenuItem className="text-danger" onSelect={() => setDialog("delete")}>
                Delete…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
        {dialog === "edit" && <WebhookEdit webhook={webhook} available={available} returnFocusTo={trigger} onClose={() => setDialog(null)} onDone={onDone} />}
        <ConfirmDialog
          open={dialog === "delete"}
          onOpenChange={(open) => {
            if (open) return;
            setDialog(null);
            remove.reset();
          }}
          title={`Delete the webhook to ${host}?`}
          description="Folio stops sending to it at once. Its log, its signing secret and events not yet delivered are deleted too. This cannot be undone."
          confirmLabel="Delete webhook"
          pendingLabel="Deleting…"
          pending={remove.isPending}
          error={remove.error ? { message: failureMessage(remove.error), requestId: failureReference(remove.error) } : null}
          onConfirm={() => {
            // The row unmounts once the list refetches, so the result is taken from the promise, not from mutate's callbacks.
            remove.mutateAsync(undefined).then(
              () => onDone(`Webhook to ${host} deleted`),
              () => {},
            );
          }}
          returnFocusTo={trigger}
        />
      </td>
    </tr>
  );
}

/** Holds the webhook as it was when the dialog opened: a refresh behind it must not make an old edit look current. */
function WebhookEdit({ webhook, ...props }: Omit<Parameters<typeof WebhookDialog>[0], "webhook"> & { webhook: Webhook }) {
  const [opened] = useState(webhook);
  return <WebhookDialog webhook={opened} {...props} />;
}

const filters = [
  { value: "all", label: "All results" },
  { value: "FAILED", label: "Failed" },
  { value: "PENDING", label: "Waiting" },
  { value: "DELIVERED", label: "Delivered" },
] as const;

/** What Folio sent to one webhook in the last 30 days, attempt by attempt. */
function AttemptsSection({ workspaceId, webhooks, zone }: { workspaceId: string; webhooks: readonly Webhook[]; zone: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const webhookId = (webhooks.find((webhook) => webhook.id === picked) ?? webhooks[0])?.id ?? "";
  const status = filter === "all" ? "" : filter;
  const attempts = useWebhookAttempts(workspaceId, webhookId, status);
  const rows = attempts.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <section aria-labelledby="attempts-title" className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-0 flex-1 basis-56 gap-0.5">
          <h2 id="attempts-title" className="m-0 text-base font-semibold text-ink">
            Deliveries
          </h2>
          <p className="m-0 text-sm text-ink-muted">What Folio sent in the last 30 days. The message itself is not kept.</p>
        </div>
        {webhooks.length > 1 && (
          <SelectField
            id="attempts-webhook"
            label="Webhook"
            hideLabel
            value={webhookId}
            onValueChange={setPicked}
            options={webhooks.map((webhook) => ({ value: webhook.id, label: webhook.url.replace("https://", "") }))}
            className="w-64 max-w-full"
          />
        )}
        <SelectField id="attempts-status" label="Result" hideLabel value={filter} onValueChange={setFilter} options={filters} className="w-40" />
      </div>
      {failureScope(attempts) === "load" ? (
        <ErrorState message={failureMessage(attempts.error)} requestId={failureReference(attempts.error)} onRetry={() => void attempts.refetch()} />
      ) : !attempts.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading deliveries" />
          <TableSkeleton columns={attemptColumns} rows={3} />
        </div>
      ) : (
        <>
          {failureScope(attempts) === "refresh" && <RefreshFailure requestId={failureReference(attempts.error)} onRetry={() => void attempts.refetch()} />}
          {rows.length === 0 ? (
            <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-4 py-8 text-center">
              <Inbox className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
              <p className="m-0 text-sm font-medium text-ink">{status ? "No deliveries with this result" : "Nothing sent yet"}</p>
              <p className="m-0 max-w-sm text-sm text-ink-muted">
                {status ? "Choose another result to see the rest." : "Deliveries appear here when one of the chosen events happens. Test the webhook to try it now."}
              </p>
            </div>
          ) : (
            <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
              <table aria-label="Deliveries" className="w-full border-collapse text-left text-sm max-md:block">
                <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
                  <tr>
                    {attemptColumns.map(({ label }) => (
                      <th key={label} scope="col" className={headCell}>
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="max-md:block">
                  {rows.map((attempt) => (
                    <AttemptRow key={attempt.id} attempt={attempt} zone={zone} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {attempts.hasNextPage && (
            <div>
              <Button size="sm" pending={attempts.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void attempts.fetchNextPage()}>
                Show more deliveries
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function AttemptRow({ attempt, zone }: { attempt: WebhookAttempt; zone: string }) {
  const { label, tone } = attemptStatus[attempt.status];
  const reason = attemptErrorText(attempt.errorCode, attempt.statusCode);
  const at = attempt.attemptedAt ?? attempt.nextAttemptAt;
  return (
    <tr className="border-t border-border-subtle align-middle first:border-t-0 max-md:grid max-md:gap-y-1 max-md:px-4 max-md:py-3">
      <td className={`${cell} tabular-nums text-ink`}>
        {attempt.status === "PENDING" && <span className="text-ink-muted">Not before </span>}
        {at ? formatInZone(at, zone) : "—"}
      </td>
      <td className={`${cell} text-ink-muted`}>
        {webhookEventLabel[attempt.event]}
        {attempt.attempt > 1 && <span className="text-xs">, attempt {attempt.attempt}</span>}
      </td>
      <td className={`${cell} text-ink-muted [overflow-wrap:anywhere] ${attempt.record ? "" : "max-md:hidden"}`}>
        {attempt.record ? (attempt.record.name ?? "Deleted or hidden record") : "—"}
      </td>
      <td className={cell}>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge tone={tone}>{label}</Badge>
          {reason && <span className="text-ink-muted">{reason}</span>}
        </span>
      </td>
      <td className={`${cell} tabular-nums text-ink-muted ${attempt.durationMs === null ? "max-md:hidden" : ""}`}>
        {attempt.durationMs === null ? "—" : `${attempt.durationMs.toLocaleString()} ms`}
      </td>
    </tr>
  );
}
