"use client";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton } from "../../components/shared/skeletons";
import { failureMessage, failureReference, failureScope, useModule, useWorkspaceId } from "../tenancy/public";
import { fileSize } from "./labels";
import { useStorageUsage } from "./queries";

/** What the workspace's files take, for Owners and Admins, in Settings under General. */
export function StorageUsage() {
  const workspaceId = useWorkspaceId();
  const open = useModule(workspaceId, "files");
  const usage = useStorageUsage(workspaceId, open);
  const { data } = usage;
  const full = data && data.usedBytes >= data.quotaBytes;
  if (!open) return null;
  return (
    <section aria-labelledby="storage-title" className="grid gap-3 border-t border-border-subtle pt-6">
      <h3 id="storage-title" className="m-0 text-base font-semibold text-ink">
        Storage
      </h3>
      {failureScope(usage) === "load" ? (
        <ErrorState message={failureMessage(usage.error)} requestId={failureReference(usage.error)} onRetry={() => void usage.refetch()} />
      ) : !data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading storage" />
          <TextSkeleton className="w-48" />
        </div>
      ) : (
        <>
          {failureScope(usage) === "refresh" && <RefreshFailure requestId={failureReference(usage.error)} onRetry={() => void usage.refetch()} />}
          {data.quotaBytes === 0 ? (
            <p className="m-0 text-sm text-ink-muted">Your plan includes no storage for files.</p>
          ) : (
            <div className="grid gap-1.5 text-sm">
              <div className="flex flex-wrap justify-between gap-x-3">
                <span id="storage-files">Files on leads, contacts, companies and deals</span>
                <span className={full ? "font-medium text-warning tabular-nums" : "text-ink-muted tabular-nums"}>
                  {fileSize(data.usedBytes)} of {fileSize(data.quotaBytes)}
                </span>
              </div>
              <div
                role="progressbar"
                aria-labelledby="storage-files"
                aria-valuemin={0}
                aria-valuemax={Math.max(data.quotaBytes, data.usedBytes)}
                aria-valuenow={data.usedBytes}
                aria-valuetext={`${fileSize(data.usedBytes)} of ${fileSize(data.quotaBytes)}`}
                className="h-1.5 overflow-hidden rounded-full bg-surface-muted"
              >
                <div className={`h-full rounded-full ${full ? "bg-warning" : "bg-action"}`} style={{ width: `${full ? 100 : (data.usedBytes / data.quotaBytes) * 100}%` }} />
              </div>
              {full && <p className="m-0 text-ink-muted">Nobody can attach a file until some are deleted.</p>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
