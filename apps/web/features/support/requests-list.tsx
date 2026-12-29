"use client";
import { LifeBuoy, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Person } from "../../components/shared/person";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { SupportRequestSummary } from "./api";
import { StateBadge, pageDescription, pageTitle } from "./labels";
import { useSupportRequests } from "./queries";
import { RequestDialog } from "./request-dialog";
import { RequestsSkeleton } from "./skeletons";

const writer = ({ lastMessageFrom, lastMessageBy }: SupportRequestSummary) => (lastMessageFrom === "YOU" ? "You" : lastMessageFrom === "SUPPORT" ? `${lastMessageBy} from Folio` : lastMessageBy);

/** The questions to Folio's support at `/w/{workspaceId}/support`, the latest message first. */
export function RequestsList() {
  const workspaceId = useWorkspaceId();
  const query = useSupportRequests(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const [writing, setWriting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const zone = settings.data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const rows = query.data?.pages.flatMap((page) => page.data) ?? [];
  const write = (
    <Button variant="primary" onClick={() => setWriting(true)}>
      <Plus aria-hidden="true" />
      New request
    </Button>
  );
  const failure = failureScope(query);
  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader title={pageTitle} description={pageDescription} actions={write} />
      {failure === "refresh" && <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />}
      {failure === "load" ? (
        <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading requests" />
          <RequestsSkeleton />
        </div>
      ) : rows.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
          <LifeBuoy className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
          <h2 className="m-0 text-base font-semibold text-ink">No requests yet</h2>
          <p className="m-0 max-w-md text-sm text-ink-muted">If something doesn’t work or you have a question, write to us. The answer appears here and in your email.</p>
        </div>
      ) : (
        <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
          <table aria-label="Support requests" className="w-full border-collapse text-left text-sm max-md:block">
            <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
              <tr>
                {["Request", "Status", "Last message", "Asked by"].map((label) => (
                  <th key={label} scope="col" className="px-4 py-2.5 font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="max-md:block">
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-border-subtle align-middle first:border-t-0 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3">
                  <td className="px-4 py-3 max-md:p-0">
                    <span className="grid min-w-0">
                      <Link href={`/w/${workspaceId}/support/${row.id}`} className="font-medium [overflow-wrap:anywhere]">
                        {row.subject}
                      </Link>
                      <span className="text-xs text-ink-muted tabular-nums">{row.number}</span>
                    </span>
                  </td>
                  <td className="px-4 py-3 max-md:p-0">
                    <StateBadge state={row.state} />
                  </td>
                  <td className="px-4 py-3 text-ink-muted max-md:col-span-2 max-md:p-0">
                    <span className="[overflow-wrap:anywhere]">{writer(row)}</span>
                    <span className="block text-xs tabular-nums">
                      <time dateTime={row.lastMessageAt}>{formatInZone(row.lastMessageAt, zone)}</time>
                    </span>
                  </td>
                  <td className="px-4 py-3 max-md:col-span-2 max-md:p-0">
                    <Person name={row.requesterName} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {query.hasNextPage && (
        <div>
          <Button size="sm" pending={query.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void query.fetchNextPage()}>
            Show more
          </Button>
        </div>
      )}
      {writing && <RequestDialog onClose={() => setWriting(false)} onSent={({ number }) => setToast(`Sent as ${number}`)} />}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}
