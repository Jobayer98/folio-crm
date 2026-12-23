"use client";
import { actionSpec, automationRunStatuses, triggerSpec } from "@folio/contracts/automation";
import { ListChecks } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { TableSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { formatDay, formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { automationApi, recordKinds, type Run, type RunFilters } from "./api";
import { codeText, runReason, runStatusLabel, stepStatusLabel } from "./labels";
import { useAutomationCommand, useRules, useRun, useRuns } from "./queries";

const columns = [
  { label: "When" },
  { label: "Rule" },
  { label: "Record", className: "hidden md:table-cell" },
  { label: "Outcome", cell: "badge" },
] as const;
const cell = "px-4 py-3 max-md:p-0";

/** Every run, newest first: which rule, for which record, and how it ended. A run opens with its steps. */
export function RunHistory({ zone, canManage, filters, onFilter }: { zone: string; canManage: boolean; filters: RunFilters; onFilter: (filters: RunFilters) => void }) {
  const workspaceId = useWorkspaceId();
  const runs = useRuns(workspaceId, filters);
  const rules = useRules(workspaceId, false);
  const [open, setOpen] = useState<string | null>(null);
  const scope = failureScope(runs);
  const rows = runs.data?.pages.flatMap((page) => page.data) ?? [];
  const filtered = Boolean(filters.ruleId || filters.status);
  const options = (rules.data ?? []).map((rule) => ({ value: rule.id, label: rule.name }));
  // A link can name a disabled rule, which the rules in use leave out.
  if (filters.ruleId && !options.some((option) => option.value === filters.ruleId)) {
    options.push({ value: filters.ruleId, label: rows.find((run) => run.ruleId === filters.ruleId)?.ruleName ?? "One rule" });
  }
  return (
    <div className="grid min-w-0 gap-3" aria-busy={runs.isPending || undefined}>
      <search aria-label="Run history filters" className="grid gap-3 md:grid-cols-[minmax(0,18rem)_minmax(0,14rem)]">
        <SelectField id="runs-rule" label="Rule" hideLabel emptyLabel="All rules" value={filters.ruleId} options={options} onValueChange={(ruleId) => onFilter({ ...filters, ruleId })} />
        <SelectField
          id="runs-status"
          label="Outcome"
          hideLabel
          emptyLabel="All outcomes"
          value={filters.status}
          options={automationRunStatuses.map((status) => ({ value: status, label: runStatusLabel[status].label }))}
          onValueChange={(status) => onFilter({ ...filters, status })}
        />
      </search>
      {scope === "load" ? (
        <ErrorState message={failureMessage(runs.error)} requestId={failureReference(runs.error)} onRetry={() => void runs.refetch()} />
      ) : !runs.data ? (
        <>
          <LoadingStatus label="Loading the run history" />
          <TableSkeleton columns={columns} actions rows={6} />
        </>
      ) : (
        <>
          {scope === "refresh" && <RefreshFailure requestId={failureReference(runs.error)} onRetry={() => void runs.refetch()} />}
          {rows.length === 0 ? (
            <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
              <ListChecks className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
              <h3 className="m-0 text-base font-semibold text-ink">{filtered ? "No runs match" : "No runs yet"}</h3>
              <p className="m-0 max-w-md text-sm text-ink-muted">{filtered ? "Choose another rule or outcome." : "Each time a rule runs, it is listed here with what it did."}</p>
              {filtered && (
                <Button size="sm" className="mt-2" onClick={() => onFilter({ ruleId: "", status: "" })}>
                  Clear filters
                </Button>
              )}
            </div>
          ) : (
            <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
              <table aria-label="Runs" className="w-full border-collapse text-left text-sm max-md:block">
                <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
                  <tr>
                    {columns.map((column) => (
                      <th key={column.label} scope="col" className="px-4 py-2.5 font-medium">
                        {column.label}
                      </th>
                    ))}
                    <th scope="col" className="px-4 py-2.5 font-medium">
                      <span className="sr-only">Details</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="max-md:block">
                  {rows.map((run) => {
                    const status = runStatusLabel[run.status];
                    const reason = runReason(run);
                    const when = formatInZone(run.createdAt, zone);
                    return (
                      <tr
                        key={run.id}
                        className="border-t border-border-subtle align-top max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 max-md:first:border-t-0"
                      >
                        <td className={`${cell} text-ink-muted tabular-nums max-md:order-3 max-md:col-span-2 max-md:text-xs`}>{when}</td>
                        <td className={`${cell} font-medium text-ink [overflow-wrap:anywhere] max-md:order-1 max-md:self-center`}>{run.ruleName}</td>
                        <td className={`${cell} [overflow-wrap:anywhere] max-md:order-4 max-md:col-span-2`}>
                          <RecordLink run={run} />
                        </td>
                        <td className={`${cell} max-md:order-5 max-md:col-span-2`}>
                          <span className="grid justify-items-start gap-1">
                            <Badge tone={status.tone}>{status.label}</Badge>
                            {reason && <span className="text-xs text-ink-muted">{reason}</span>}
                          </span>
                        </td>
                        <td className="px-2 py-1.5 text-right whitespace-nowrap max-md:order-2 max-md:p-0">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="max-md:-my-1 max-md:-mr-3 max-md:h-10"
                            aria-haspopup="dialog"
                            aria-label={`Details of ${run.ruleName}, ${when}`}
                            onClick={() => setOpen(run.id)}
                          >
                            Details
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {runs.hasNextPage && (
            <div>
              <Button size="sm" pending={runs.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void runs.fetchNextPage()}>
                Show more runs
              </Button>
            </div>
          )}
        </>
      )}
      {open && <RunDialog runId={open} zone={zone} canManage={canManage} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RecordLink({ run }: { run: Pick<Run, "entity" | "recordId" | "recordName"> }) {
  const workspaceId = useWorkspaceId();
  const { noun, path } = recordKinds[run.entity];
  // Without a name the record is gone, or this member can't see it.
  if (run.recordName === null) return <span className="text-ink-muted">A {noun} that is gone or that you can't see</span>;
  return <Link href={`/w/${workspaceId}/${path}/${run.recordId}`}>{run.recordName}</Link>;
}

const stepTone = { SUCCEEDED: "success", FAILED: "danger", NO_CHANGE: "neutral", NOT_RUN: "neutral" } as const;

/** One run with its steps, and another try when it failed. */
function RunDialog({ runId, zone, canManage, onClose }: { runId: string; zone: string; canManage: boolean; onClose: () => void }) {
  const workspaceId = useWorkspaceId();
  const run = useRun(workspaceId, runId);
  const retry = useAutomationCommand(workspaceId, (id: string) => automationApi.retry(workspaceId, id));
  const data = run.data;
  const reason = data && runReason(data);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent title={data?.ruleName ?? "Run"} description="What started the rule, and what each step did.">
        {failureScope(run) === "load" ? (
          <ErrorState message={failureMessage(run.error)} requestId={failureReference(run.error)} onRetry={() => void run.refetch()} />
        ) : !data ? (
          <div aria-busy="true" className="grid gap-3">
            <LoadingStatus label="Loading the run" />
            <TextSkeleton className="w-40" />
            <TextSkeleton className="w-64" />
            <TextSkeleton className="w-56" />
          </div>
        ) : (
          <>
            {failureScope(run) === "refresh" && <RefreshFailure requestId={failureReference(run.error)} onRetry={() => void run.refetch()} />}
            <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={runStatusLabel[data.status].tone}>{runStatusLabel[data.status].label}</Badge>
              {reason && <span className="text-ink-muted">{reason}</span>}
            </div>
            <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-ink-muted">Started by</dt>
              <dd className="m-0 text-ink">
                {triggerSpec(data.triggerKind)?.label ?? data.triggerKind}
                {data.schedulePeriod && `, for ${formatDay(`${data.schedulePeriod}T12:00:00Z`, "UTC")}`}
              </dd>
              <dt className="text-ink-muted">Record</dt>
              <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">
                <RecordLink run={data} />
              </dd>
              <dt className="text-ink-muted">When</dt>
              <dd className="m-0 text-ink">{formatInZone(data.createdAt, zone)}</dd>
              <dt className="text-ink-muted">Version</dt>
              <dd className="m-0 text-ink">{data.ruleVersion}</dd>
            </dl>
            <ol aria-label="Steps" className="m-0 grid list-none gap-3 p-0">
              {data.steps.map((step) => (
                <li key={step.index} className="grid gap-1 border-t border-border-subtle pt-3 text-sm">
                  <span className="flex items-start justify-between gap-2">
                    <span className="font-medium text-ink">
                      {step.index + 1}. {actionSpec(step.action)?.label ?? step.action}
                    </span>
                    <Badge tone={stepTone[step.status]}>{stepStatusLabel[step.status]}</Badge>
                  </span>
                  {step.code && <span className="text-danger">{codeText(step.code)}</span>}
                </li>
              ))}
            </ol>
          </>
        )}
        {retry.isError && <ErrorState message={failureMessage(retry.error)} requestId={failureReference(retry.error)} />}
        <DialogFooter>
          <DialogClose asChild>
            <Button>Close</Button>
          </DialogClose>
          {canManage && data?.status === "FAILED" && (
            <Button variant="primary" pending={retry.isPending} pendingLabel="Trying…" onClick={() => retry.mutate(runId)}>
              Try the failed step again
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
