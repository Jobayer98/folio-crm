"use client";
import { CircleAlert, FileInput, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TableSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { usePickList } from "../customization/public";
import { failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { lastSevenDaysText, sourceStatusLabel } from "./labels";
import { useCaptureForms } from "./queries";
import { SourceDialog } from "./source-dialog";

const columns = [
  { label: "Form", cell: "titleAndDetail" },
  { label: "Status", cell: "badge" },
  { label: "Activity", className: "hidden md:table-cell" },
  { label: "New leads go to", cell: "person", className: "hidden md:table-cell" },
] as const;

/** Settings → Integrations → Forms: the web forms Folio hosts for the workspace, and where a new one starts. */
export function FormsSection({ canManage }: { canManage: boolean }) {
  const workspaceId = useWorkspaceId();
  const router = useRouter();
  const forms = useCaptureForms(workspaceId, true);
  const leadSources = usePickList(workspaceId, "LEAD_SOURCE");
  const [creating, setCreating] = useState(false);
  const scope = failureScope(forms);
  const rows = forms.data?.pages.flatMap((page) => page.data) ?? [];
  const newForm = (
    <Button size="sm" onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      New form
    </Button>
  );
  return (
    <section aria-labelledby="forms-title" className="grid min-w-0 gap-3" aria-busy={forms.isPending || undefined}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id="forms-title" className="m-0 text-base font-semibold text-ink">
            Forms
          </h2>
          <p className="m-0 text-sm text-ink-muted">Enquiry forms Folio hosts. Link to one, or show it on your website.</p>
        </div>
        {canManage && rows.length > 0 && newForm}
      </div>
      {scope === "load" ? (
        <ErrorState message={failureMessage(forms.error)} requestId={failureReference(forms.error)} onRetry={() => void forms.refetch()} />
      ) : !forms.data ? (
        <>
          <LoadingStatus label="Loading forms" />
          <TableSkeleton columns={columns} rows={2} />
        </>
      ) : (
        <>
          {scope === "refresh" && <RefreshFailure requestId={failureReference(forms.error)} onRetry={() => void forms.refetch()} />}
          {rows.length === 0 ? (
            <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
              <FileInput className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
              <h3 className="m-0 text-base font-semibold text-ink">No forms yet</h3>
              <p className="m-0 max-w-md text-sm text-ink-muted">
                {canManage ? "Create one to take enquiries without building anything on your website." : "Owners and Admins create forms here."}
              </p>
              {canManage && <div className="mt-2">{newForm}</div>}
            </div>
          ) : (
            <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
              <table aria-labelledby="forms-title" className="w-full border-collapse text-left text-sm max-md:block">
                <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
                  <tr>
                    {columns.map((column, place) => (
                      <th key={column.label} scope="col" className={`px-4 py-2.5 font-medium ${place > 1 ? "max-md:hidden" : ""}`}>
                        {column.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="max-md:block">
                  {rows.map((row) => {
                    const status = sourceStatusLabel[row.status] ?? { label: row.status, tone: "neutral" as const };
                    return (
                      <tr
                        key={row.id}
                        className="border-t border-border-subtle align-middle first:border-t-0 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:px-4 max-md:py-3"
                      >
                        <td className="px-4 py-3 max-md:p-0">
                          <span className="grid min-w-0">
                            <Link href={`/w/${workspaceId}/settings/forms/${row.id}`} className="font-medium [overflow-wrap:anywhere]">
                              {row.displayName}
                            </Link>
                            <span className="text-xs text-ink-muted">{leadSources.label(row.leadSource)}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3 max-md:p-0">
                          <span className="flex flex-wrap gap-1.5">
                            <Badge tone={status.tone}>{status.label}</Badge>
                            {row.attentionCode && (
                              <Badge tone="warning">
                                <CircleAlert aria-hidden="true" />
                                Needs attention
                              </Badge>
                            )}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-ink-muted tabular-nums max-md:hidden">{lastSevenDaysText(row.lastSevenDays)}</td>
                        <td className="px-4 py-3 text-ink-muted max-md:hidden">{row.defaultOwner?.name ?? "Nobody (unassigned)"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {forms.hasNextPage && (
            <div>
              <Button size="sm" pending={forms.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void forms.fetchNextPage()}>
                Show more forms
              </Button>
            </div>
          )}
        </>
      )}
      {creating && (
        <SourceDialog open onOpenChange={setCreating} onDone={() => undefined} onCreated={(form) => router.push(`/w/${workspaceId}/settings/forms/${form.id}`)} />
      )}
    </section>
  );
}
