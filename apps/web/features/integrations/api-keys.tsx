"use client";
import { Clock, KeyRound, Plus } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { TableSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { formatDay, formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { integrationsApi, type ApiKey } from "./api";
import { CreateApiKeyDialog } from "./api-key-dialog";
import { HiddenPage } from "../../components/shared/hidden-page";
import { keyAbilityText } from "./labels";
import { useApiKeys, useIntegrationsCommand } from "./queries";

export const apiKeysDescription = "Keys let your own tools use Folio's public API. Owners and admins create and revoke them.";

/** How long before its last day a key is marked, so there is time to replace it. */
const SOON_DAYS = 14;

const columns = [
  { label: "Name", cell: "titleAndDetail" },
  { label: "May", className: "hidden md:table-cell" },
  { label: "Reads records", className: "hidden md:table-cell" },
  { label: "Expires" },
  { label: "Last used", className: "hidden lg:table-cell" },
] as const;

export function ApiKeysSkeleton() {
  return (
    <section className="grid min-w-0 gap-3">
      <h2 className="m-0 text-base font-semibold text-ink">Keys</h2>
      <TableSkeleton columns={columns} rows={3} />
    </section>
  );
}

const expiresSoon = (key: ApiKey) => key.status === "ACTIVE" && Date.parse(key.expiresAt) - Date.now() < SOON_DAYS * 86_400_000;

/** Settings → API keys: who may call the public API, what each key may do, and until when. */
export function ApiKeysSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const allowed = Boolean(membership.data?.permissions.includes("integrations.manage"));
  const settings = useWorkspaceSettings(workspaceId);
  const keys = useApiKeys(workspaceId, allowed);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  if (membership.data && !allowed) return <HiddenPage />;
  const zone = settings.data?.timezone;
  const failed = [membership, settings, keys].find((query) => failureScope(query) === "load");
  const rows = keys.data?.pages.flatMap((page) => page.data) ?? [];
  const soon = rows.filter(expiresSoon);

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader level={2} title="API keys" description={apiKeysDescription} />
      {failed ? (
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      ) : !keys.data || !zone ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading API keys" />
          <ApiKeysSkeleton />
        </div>
      ) : (
        <section aria-labelledby="keys-title" className="grid min-w-0 gap-3">
          {failureScope(keys) === "refresh" && <RefreshFailure requestId={failureReference(keys.error)} onRetry={() => void keys.refetch()} />}
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid min-w-0 flex-1 gap-0.5">
              <h2 id="keys-title" className="m-0 text-base font-semibold text-ink">
                Keys
              </h2>
              <p className="m-0 text-sm text-ink-muted">A key is shown once. It can do only what you chose and stops on its expiry date.</p>
            </div>
            {rows.length > 0 && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" />
                New key
              </Button>
            )}
          </div>
          {soon.map((key) => (
            <div key={key.id} role="status" className="flex items-start gap-3 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3 text-sm">
              <Clock className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <div className="grid min-w-0 gap-0.5">
                <span className="font-medium text-ink [overflow-wrap:anywhere]">
                  {key.name} expires on {formatDay(key.expiresAt, zone)}
                </span>
                <span className="text-ink-muted">Create a new key and update the tool that uses it before then.</span>
              </div>
            </div>
          ))}
          {rows.length === 0 ? (
            <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
              <KeyRound className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
              <h3 className="m-0 text-base font-semibold text-ink">No API keys</h3>
              <p className="m-0 max-w-md text-sm text-ink-muted">Create a key when a tool of yours needs to send leads or read records.</p>
              <Button variant="primary" className="mt-2" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" />
                New key
              </Button>
            </div>
          ) : (
            <KeyTable workspaceId={workspaceId} rows={rows} zone={zone} onDone={setToast} />
          )}
          {keys.hasNextPage && (
            <div>
              <Button size="sm" pending={keys.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void keys.fetchNextPage()}>
                Show more keys
              </Button>
            </div>
          )}
          <p className="m-0 text-sm text-ink-muted">Every change made with a key appears in the audit log under the key's name.</p>
        </section>
      )}
      {creating && <CreateApiKeyDialog onClose={() => setCreating(false)} onDone={setToast} />}
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

const cell = "px-4 py-3 max-md:p-0";

function KeyTable({ workspaceId, rows, zone, onDone }: { workspaceId: string; rows: readonly ApiKey[]; zone: string; onDone: (message: string) => void }) {
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const revoke = useIntegrationsCommand(workspaceId, (id: string) => integrationsApi.revokeApiKey(workspaceId, id));
  return (
    <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
      <table aria-label="API keys" className="w-full border-collapse text-left text-sm max-md:block">
        <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">Name</th>
            <th scope="col" className="px-4 py-2.5 font-medium">May</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Reads records</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Expires</th>
            <th scope="col" className="px-4 py-2.5 font-medium max-lg:hidden">Last used</th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="max-md:block">
          {rows.map((key) => {
            const active = key.status === "ACTIVE";
            return (
              <tr
                key={key.id}
                className="border-t border-border-subtle align-middle first:border-t-0 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3"
              >
                <td className={cell}>
                  <span className="grid min-w-0">
                    <span className={`font-medium [overflow-wrap:anywhere] ${active ? "text-ink" : "text-ink-muted"}`}>{key.name}</span>
                    <span className="font-mono text-xs text-ink-muted">fk_{key.prefix}…</span>
                  </span>
                </td>
                <td className={`${cell} text-ink-muted max-md:order-3 max-md:col-span-2`}>{keyAbilityText(key.ceiling)}</td>
                <td className={`${cell} text-ink-muted max-md:hidden`}>{key.visibility === "WORKSPACE" ? "Yes" : "No"}</td>
                <td className={`${cell} text-ink-muted tabular-nums max-md:order-4 max-md:col-span-2`}>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                      {active && <span className="md:hidden">Expires </span>}
                      {formatDay(key.expiresAt, zone)}
                    </span>
                    {key.status === "REVOKED" && <Badge tone="outline">Revoked</Badge>}
                    {key.status === "EXPIRED" && <Badge tone="neutral">Expired</Badge>}
                    {expiresSoon(key) && <Badge tone="warning">Expires soon</Badge>}
                  </span>
                </td>
                <td className={`${cell} text-ink-muted tabular-nums max-lg:hidden`}>{key.lastUsedAt ? formatInZone(key.lastUsedAt, zone) : "Never"}</td>
                <td className={`${cell} text-right max-md:order-2`}>
                  {active && (
                    <Button size="sm" aria-label={`Revoke ${key.name}`} onClick={() => setRevoking(key)}>
                      Revoke
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (open) return;
          setRevoking(null);
          revoke.reset();
        }}
        title={`Revoke ${revoking?.name ?? "key"}?`}
        description="The tool that uses this key stops working at once. A revoked key cannot be restored; you would create a new one."
        confirmLabel="Revoke key"
        pendingLabel="Revoking…"
        pending={revoke.isPending}
        error={revoke.error ? { message: failureMessage(revoke.error), requestId: failureReference(revoke.error) } : null}
        onConfirm={() => {
          if (!revoking) return;
          revoke.mutate(revoking.id, {
            onSuccess: (key) => {
              setRevoking(null);
              onDone(`${key.name} revoked`);
            },
          });
        }}
      />
    </div>
  );
}
