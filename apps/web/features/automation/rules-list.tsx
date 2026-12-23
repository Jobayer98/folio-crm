"use client";
import { automationLimits } from "@folio/contracts/automation";
import { Workflow } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TableSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Switch } from "../../components/ui/switch";
import { ApiFailure, failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { automationApi, type Rule } from "./api";
import { useNames } from "./choices";
import { pauseText, ruleStatusLabel, triggerText } from "./labels";
import { useAutomationCommand, useRules } from "./queries";

export const ruleColumns = [
  { label: "Rule", cell: "titleAndDetail" },
  { label: "Status", cell: "badge" },
  { label: "Runs (24 h)", className: "hidden md:table-cell" },
  { label: "Failed", className: "hidden md:table-cell" },
] as const;

const cell = "px-4 py-3 max-md:p-0";

/** The workspace's rules in words, each with its switch. Disabled rules are listed apart. */
export function RulesList({ canManage }: { canManage: boolean }) {
  const workspaceId = useWorkspaceId();
  const [disabled, setDisabled] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const rules = useRules(workspaceId, disabled);
  const nameOf = useNames(workspaceId, (rules.data ?? []).map((rule) => rule.trigger));
  const move = useAutomationCommand(workspaceId, ({ rule, action }: { rule: Rule; action: "activate" | "pause" }) => automationApi.move(workspaceId, rule, action));
  const scope = failureScope(rules);
  const rows = rules.data ?? [];
  const switches = canManage && !disabled;
  const toggle = (rule: Rule, on: boolean) =>
    move.mutate({ rule, action: on ? "activate" : "pause" }, { onSuccess: () => setToast(on ? `“${rule.name}” is active` : `“${rule.name}” is paused`) });
  // The rule's own problem is of more use here than "check the highlighted settings".
  const problem = move.error instanceof ApiFailure && move.error.code === "RULE_INVALID" ? Object.values(move.error.details)[0] : undefined;
  return (
    <div className="grid min-w-0 gap-3" aria-busy={rules.isPending || undefined}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 min-w-0 flex-1 basis-64 text-sm text-ink-muted">Rules can't move deals between stages or email customers.</p>
        <fieldset className="segmented">
          <legend className="sr-only">Which rules</legend>
          {[false, true].map((option) => (
            <button key={String(option)} type="button" aria-pressed={disabled === option} className="segmented-item" onClick={() => setDisabled(option)}>
              {option ? "Disabled" : "In use"}
            </button>
          ))}
        </fieldset>
      </div>
      {move.isError && (
        <ErrorState
          message={problem ? `“${move.variables.rule.name}” can't be activated yet. ${problem} Open the rule to put it right.` : failureMessage(move.error)}
          requestId={failureReference(move.error)}
        />
      )}
      {scope === "load" ? (
        <ErrorState message={failureMessage(rules.error)} requestId={failureReference(rules.error)} onRetry={() => void rules.refetch()} />
      ) : !rules.data ? (
        <>
          <LoadingStatus label="Loading rules" />
          <TableSkeleton columns={ruleColumns} actions rows={4} />
        </>
      ) : (
        <>
          {scope === "refresh" && <RefreshFailure requestId={failureReference(rules.error)} onRetry={() => void rules.refetch()} />}
          {rows.length === 0 ? (
            <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
              <Workflow className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
              <h3 className="m-0 text-base font-semibold text-ink">{disabled ? "No disabled rules" : "No rules yet"}</h3>
              <p className="m-0 max-w-md text-sm text-ink-muted">
                {disabled ? "Rules you disable are kept here with their history." : canManage ? "Start with a follow-up task for every new website lead." : "Owners and Admins set up rules here."}
              </p>
            </div>
          ) : (
            <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
              <table aria-label="Rules" className="w-full border-collapse text-left text-sm max-md:block">
                <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
                  <tr>
                    {ruleColumns.map((column) => (
                      <th key={column.label} scope="col" className="px-4 py-2.5 font-medium">
                        {column.label}
                      </th>
                    ))}
                    {switches && (
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        <span className="sr-only">On or off</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="max-md:block">
                  {rows.map((rule) => {
                    const status = ruleStatusLabel[rule.status];
                    const moving = move.isPending && move.variables.rule.id === rule.id;
                    return (
                      <tr
                        key={rule.id}
                        className="border-t border-border-subtle align-middle max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-2 max-md:px-4 max-md:py-3 max-md:first:border-t-0"
                      >
                        <td className={cell}>
                          <span className="grid min-w-0 gap-0.5">
                            <Link href={`/w/${workspaceId}/settings/automation/${rule.id}`} className="justify-self-start font-medium [overflow-wrap:anywhere]">
                              {rule.name}
                            </Link>
                            <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">{triggerText(rule.trigger, nameOf)}</span>
                            {rule.pauseReason && rule.pauseReason !== "MEMBER" && <span className="text-xs text-warning">{pauseText[rule.pauseReason]}</span>}
                          </span>
                        </td>
                        <td className={cell}>
                          <Badge tone={status.tone}>{status.label}</Badge>
                        </td>
                        <td className={`${cell} text-ink-muted tabular-nums max-md:text-xs`}>
                          <span className="md:hidden">Runs (24 h): </span>
                          {rule.runsLastDay.toLocaleString("en")}
                          {rule.failuresLastDay > 0 && <span className="text-danger md:hidden"> · {rule.failuresLastDay.toLocaleString("en")} failed</span>}
                        </td>
                        <td className={`px-4 py-3 tabular-nums max-md:hidden ${rule.failuresLastDay > 0 ? "font-medium text-danger" : "text-ink-muted"}`}>{rule.failuresLastDay.toLocaleString("en")}</td>
                        {switches && (
                          <td className={`${cell} text-right`}>
                            <Switch
                              aria-label={`${rule.name} active`}
                              checked={moving ? move.variables.action === "activate" : rule.status === "ACTIVE"}
                              disabled={move.isPending}
                              onCheckedChange={(on) => toggle(rule, on)}
                            />
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!disabled && (
                <p className="m-0 border-t border-border-subtle px-4 py-2.5 text-meta text-ink-muted">
                  {rows.length} of {automationLimits.rules} rules
                </p>
              )}
            </div>
          )}
        </>
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}
