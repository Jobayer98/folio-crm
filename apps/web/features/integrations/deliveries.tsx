"use client";
import { Inbox, RotateCcw } from "lucide-react";
import { useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { integrationsApi, type Delivery } from "./api";
import { deliveryStatus, deliveryErrorText } from "./labels";
import { useDeliveries, useIntegrationsCommand } from "./queries";

const filters = [
  { value: "all", label: "All statuses" },
  { value: "FAILED", label: "Failed" },
  { value: "REJECTED", label: "Rejected" },
  { value: "PROCESSED", label: "Processed" },
  { value: "RECEIVED", label: "Waiting" },
] as const;

const headings = ["Received", "Status", "Reason", "Attempts"] as const;
const cell = "px-4 py-3 max-md:p-0";
const row = "border-t border-border-subtle align-middle first:border-t-0 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3";

/** What reached the connection lately, as the ledger holds it, with a retry for a failed one (Integrations §J). */
export function DeliveriesSection({ connectionId, zone, canManage, onDone }: { connectionId: string; zone: string; canManage: boolean; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const [filter, setFilter] = useState<string>("all");
  const status = filter === "all" ? "" : filter;
  const deliveries = useDeliveries(workspaceId, connectionId, status, true);
  const replay = useIntegrationsCommand(workspaceId, (deliveryId: string) => integrationsApi.replay(workspaceId, connectionId, deliveryId));
  const rows = deliveries.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <section aria-labelledby="deliveries-title" className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-0 flex-1 basis-56 gap-0.5">
          <h3 id="deliveries-title" className="m-0 text-sm font-semibold text-ink">
            Deliveries
          </h3>
          <p className="m-0 text-sm text-ink-muted">What arrived in the last 30 days. Content is never shown here.</p>
        </div>
        <SelectField id="delivery-status" label="Status" hideLabel value={filter} onValueChange={setFilter} options={filters} className="w-44" />
      </div>
      {replay.error ? <ErrorState message={failureMessage(replay.error)} requestId={failureReference(replay.error)} /> : null}
      {failureScope(deliveries) === "load" ? (
        <ErrorState message={failureMessage(deliveries.error)} requestId={failureReference(deliveries.error)} onRetry={() => void deliveries.refetch()} />
      ) : !deliveries.data ? (
        <div aria-busy="true" className="grid gap-3">
          <LoadingStatus label="Loading deliveries" />
          {[0, 1, 2].map((place) => (
            <Skeleton key={place} className="h-9 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="grid justify-items-center gap-2 px-4 py-8 text-center">
          <Inbox className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
          <p className="m-0 text-sm font-medium text-ink">{status ? "No deliveries with this status" : "Nothing received yet"}</p>
          <p className="m-0 max-w-sm text-sm text-ink-muted">
            {status ? "Choose another status to see the rest." : "Deliveries appear here as soon as the sender's first one arrives."}
          </p>
        </div>
      ) : (
        <>
          {failureScope(deliveries) === "refresh" && <RefreshFailure requestId={failureReference(deliveries.error)} onRetry={() => void deliveries.refetch()} />}
          <div className="min-w-0 overflow-hidden rounded-control border border-border-subtle">
            <table aria-label="Deliveries" className="w-full border-collapse text-left text-sm max-md:block">
              <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
                <tr>
                  {headings.map((heading) => (
                    <th key={heading} scope="col" className="px-4 py-2.5 font-medium">
                      {heading}
                    </th>
                  ))}
                  {canManage && (
                    <th scope="col" className="px-4 py-2.5">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="max-md:block">
                {rows.map((delivery) => (
                  <DeliveryRow
                    key={delivery.id}
                    delivery={delivery}
                    zone={zone}
                    canManage={canManage}
                    pending={replay.isPending && replay.variables === delivery.id}
                    busy={replay.isPending}
                    onRetry={() => replay.mutate(delivery.id, { onSuccess: () => onDone("Queued to be processed again") })}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {deliveries.hasNextPage && (
            <div>
              <Button size="sm" pending={deliveries.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void deliveries.fetchNextPage()}>
                Show more deliveries
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function DeliveryRow({
  delivery,
  zone,
  canManage,
  pending,
  busy,
  onRetry,
}: {
  delivery: Delivery;
  zone: string;
  canManage: boolean;
  pending: boolean;
  busy: boolean;
  onRetry: () => void;
}) {
  const status = deliveryStatus[delivery.status];
  return (
    <tr className={row}>
      <td className={`${cell} tabular-nums text-ink`}>{formatInZone(delivery.receivedAt, zone)}</td>
      <td className={cell}>
        <Badge tone={status.tone}>{status.label}</Badge>
      </td>
      {/* On a phone an empty reason takes no line. */}
      <td className={`${cell} text-ink-muted max-md:col-span-2 ${delivery.errorCode ? "" : "max-md:hidden"}`}>{deliveryErrorText(delivery.errorCode) ?? "—"}</td>
      <td className={`${cell} tabular-nums text-ink-muted max-md:col-span-2`}>
        <span className="md:hidden">Attempts: </span>
        {delivery.attempts}
      </td>
      {canManage && (
        <td className={`${cell} text-right max-md:col-span-2 max-md:text-left`}>
          {delivery.status === "FAILED" && (
            <Button size="sm" pending={pending} pendingLabel="Queuing…" disabled={busy && !pending} onClick={onRetry}>
              <RotateCcw aria-hidden="true" />
              Retry
            </Button>
          )}
        </td>
      )}
    </tr>
  );
}
