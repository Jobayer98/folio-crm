"use client";
import { routingLimits } from "@folio/contracts/routing";
import { ArrowDown, ArrowUp, Plus, Route, TriangleAlert } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TableSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { useKeepFocus } from "../../lib/focus";
import { describeFilter, useFields, type FieldDescriptor, type FilterGroup } from "../analytics/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { automationApi, type RoutingRule, type RoutingRuleBody } from "./api";
import { offered, useMemberChoices } from "./choices";
import { strategyLabel } from "./labels";
import { useAutomationCommand, useRouting } from "./queries";
import { RoutingRuleDialog } from "./routing-rule-dialog";
import { RoutingTestDialog } from "./routing-test-dialog";

const columns = [
  { label: "Order", cell: "badge" },
  { label: "Rule", cell: "titleAndDetail" },
  { label: "How", className: "hidden lg:table-cell" },
  { label: "Who", className: "hidden lg:table-cell" },
] as const;
const cell = "px-4 py-3 max-lg:p-0";

const bodyOf = (rule: RoutingRule): RoutingRuleBody => ({
  id: rule.id,
  name: rule.name,
  condition: rule.condition,
  strategy: rule.strategy,
  memberIds: rule.members.map((member) => member.membershipId),
  teamId: rule.team?.teamId ?? null,
  fallbackMembershipId: rule.fallback?.membershipId ?? null,
  active: rule.active,
});
const personText = (person: { name: string; available: boolean }) => (person.available ? person.name : `${person.name} (not available)`);
const whoText = (rule: RoutingRule) => (rule.team ? (rule.team.name ? `Team ${rule.team.name}` : "A team that was deleted") : rule.members.map(personText).join(", "));

type Change = { rules: RoutingRuleBody[]; fallback: string | null; done: string };

/** Who gets new leads: the workspace's rules in their order, and the fallback. Every change is saved at once. */
export function RoutingRules({ canManage }: { canManage: boolean }) {
  const workspaceId = useWorkspaceId();
  const routing = useRouting(workspaceId);
  const fields = useFields(workspaceId, "leads", true);
  const { choices: members, loading: membersLoading, query: memberList } = useMemberChoices(workspaceId);
  const [editing, setEditing] = useState<RoutingRule | "new" | null>(null);
  const [deleting, setDeleting] = useState<RoutingRule | null>(null);
  const [testing, setTesting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const save = useAutomationCommand(workspaceId, ({ rules, fallback }: Change) =>
    automationApi.saveRouting(workspaceId, { expectedVersion: routing.data?.version ?? 1, fallbackMembershipId: fallback, rules }),
  );
  // The saved order arrives with the end of the command: until then the button may still be one that leads nowhere.
  const focusAfter = useKeepFocus(save.isPending);
  /** Empty while the rule is still there: a canceled dialog gives the focus back to its own button. */
  const afterDelete = useRef<HTMLElement>(null);
  const scope = failureScope(routing);
  const nameOf = (field: FieldDescriptor, value: string) => (field.type === "membership" ? members.find((one) => one.value === value)?.label : undefined);
  if (scope === "load") return <ErrorState message={failureMessage(routing.error)} requestId={failureReference(routing.error)} onRetry={() => void routing.refetch()} />;
  if (!routing.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading lead routing" />
        <TableSkeleton columns={columns} actions rows={3} />
      </div>
    );
  }
  const { rules, fallback } = routing.data;
  const fallbackId = fallback?.membershipId ?? null;
  const bodies = rules.map(bodyOf);
  const send = (change: Partial<Change> & { done: string }, onSuccess?: () => void) => {
    // One change at a time: each is saved against the version the last one made.
    if (save.isPending) return;
    save.mutate(
      { rules: bodies, fallback: fallbackId, ...change },
      {
        onSuccess: () => {
          setToast(change.done);
          onSuccess?.();
        },
      },
    );
  };
  const open = (rule: RoutingRule | "new") => {
    save.reset();
    setEditing(rule);
  };
  const move = (place: number, by: -1 | 1) => {
    const next = [...bodies];
    const [moved] = next.splice(place, 1);
    if (!moved) return;
    const to = place + by;
    next.splice(to, 0, moved);
    // The row moves under the button; at an end, that button no longer has anywhere to go.
    const button = to === 0 ? "down" : to === next.length - 1 ? "up" : by < 0 ? "up" : "down";
    send({ rules: next, done: `“${moved.name}” is now rule ${to + 1}` }, () => focusAfter(`${button}-${moved.id}`));
  };
  const problem = save.error && !editing && !deleting ? save.error : null;
  // No setting is highlighted here, so the reason itself is of more use.
  const [reason] = problem instanceof ApiFailure && problem.code === "ROUTING_INVALID" ? Object.values(problem.details) : [];
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="m-0 min-w-0 flex-1 basis-72 text-sm text-ink-muted">
          For leads from forms, webhooks, ads and the API that are set to “Routing rules”. The first rule that matches and has someone available decides.
        </p>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" aria-haspopup="dialog" onClick={() => setTesting(true)}>
              Test with a lead
            </Button>
            <Button id="add-routing-rule" size="sm" aria-haspopup="dialog" disabled={rules.length >= routingLimits.rules} onClick={() => open("new")}>
              <Plus aria-hidden="true" />
              Add rule
            </Button>
          </div>
        )}
      </div>
      {scope === "refresh" && <RefreshFailure requestId={failureReference(routing.error)} onRetry={() => void routing.refetch()} />}
      {problem && <ErrorState message={reason ? `Nothing was saved. ${reason}` : failureMessage(problem)} requestId={failureReference(problem)} />}
      {rules.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
          <Route className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
          <h3 className="m-0 text-base font-semibold text-ink">No routing rules yet</h3>
          <p className="m-0 max-w-md text-sm text-ink-muted">
            {canManage ? "For example, let two people take turns with the leads from your website." : "Owners and Admins set up lead routing here."}
          </p>
        </div>
      ) : (
        <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
          <table aria-label="Lead routing rules" className="w-full border-collapse text-left text-sm max-lg:block">
            <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-lg:sr-only">
              <tr>
                {columns.map((column) => (
                  <th key={column.label} scope="col" className="px-4 py-2.5 font-medium">
                    {column.label}
                  </th>
                ))}
                {canManage && (
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="max-lg:block">
              {rules.map((rule, place) => (
                <tr
                  key={rule.id}
                  className="border-t border-border-subtle align-top max-lg:grid max-lg:grid-cols-[auto_minmax(0,1fr)] max-lg:gap-x-3 max-lg:gap-y-1.5 max-lg:px-4 max-lg:py-3 max-lg:first:border-t-0"
                >
                  <td className={`${cell} w-0 text-ink-muted tabular-nums max-lg:w-auto`}>{place + 1}</td>
                  <td className={cell}>
                    <span className="grid min-w-0 gap-0.5">
                      <span className="font-medium text-ink [overflow-wrap:anywhere]">
                        {rule.name}
                        {!rule.active && <span className="font-normal text-ink-muted"> (off)</span>}
                      </span>
                      <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">
                        {rule.condition ? (fields.data ? describeFilter(rule.condition as unknown as FilterGroup, fields.data, nameOf) : "Leads that meet a condition") : "Every lead"}
                      </span>
                      {rule.conditionProblem && (
                        <span className="flex items-start gap-1.5 text-xs text-danger">
                          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                          <span>Matches no lead: {rule.conditionProblem}</span>
                        </span>
                      )}
                    </span>
                  </td>
                  <td className={`${cell} max-lg:col-start-2`}>{strategyLabel[rule.strategy]}</td>
                  <td className={`${cell} [overflow-wrap:anywhere] max-lg:col-start-2`}>
                    <span className="grid gap-0.5">
                      <span>{whoText(rule)}</span>
                      {rule.fallback && <span className="text-xs text-ink-muted">Otherwise {personText(rule.fallback)}</span>}
                    </span>
                  </td>
                  {canManage && (
                    <td className="px-2 py-1.5 whitespace-nowrap max-lg:col-span-2 max-lg:p-0">
                      <span className="flex items-center gap-0.5 lg:justify-end">
                        <Switch
                          className="mr-2 max-lg:order-last max-lg:mr-0 max-lg:ml-auto"
                          aria-label={`${rule.name} on`}
                          checked={rule.active}
                          onCheckedChange={(active) =>
                            send({ rules: bodies.map((one) => (one.id === rule.id ? { ...one, active } : one)), done: `“${rule.name}” is ${active ? "on" : "off"}` })
                          }
                        />
                        <Button
                          id={`up-${rule.id}`}
                          variant="ghost"
                          size="icon"
                          className="size-8 max-lg:size-10"
                          aria-label={`Move ${rule.name} up`}
                          disabled={place === 0}
                          onClick={() => move(place, -1)}
                        >
                          <ArrowUp aria-hidden="true" />
                        </Button>
                        <Button
                          id={`down-${rule.id}`}
                          variant="ghost"
                          size="icon"
                          className="size-8 max-lg:size-10"
                          aria-label={`Move ${rule.name} down`}
                          disabled={place === rules.length - 1}
                          onClick={() => move(place, 1)}
                        >
                          <ArrowDown aria-hidden="true" />
                        </Button>
                        <Button size="sm" variant="ghost" className="max-lg:h-10" aria-haspopup="dialog" aria-label={`Edit ${rule.name}`} onClick={() => open(rule)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-danger max-lg:h-10"
                          aria-haspopup="dialog"
                          aria-label={`Delete ${rule.name}`}
                          onClick={() => {
                            save.reset();
                            afterDelete.current = null;
                            setDeleting(rule);
                          }}
                        >
                          Delete
                        </Button>
                      </span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-0 border-t border-border-subtle px-4 py-2.5 text-meta text-ink-muted">
            {rules.length} of {routingLimits.rules} rules
          </p>
        </div>
      )}
      <section aria-labelledby="fallback-title" className="grid max-w-content gap-3 rounded-surface border border-border-subtle bg-surface p-5">
        <div className="grid gap-0.5">
          <h3 id="fallback-title" className="m-0 text-base font-semibold text-ink">
            If no rule finds anyone
          </h3>
          <p className="m-0 text-sm text-ink-muted">Owners and Admins can assign unassigned leads later.</p>
        </div>
        {canManage ? (
          <ComboboxField
            id="routing-fallback"
            label="The lead goes to"
            value={fallbackId ?? "nobody"}
            selectedLabel={fallback?.name}
            options={[{ value: "nobody", label: "Nobody (unassigned)" }, ...offered(members, fallbackId ?? "")]}
            loading={membersLoading}
            emptyText={memberList.isError ? "The members could not be loaded." : undefined}
            searchPlaceholder="Search members"
            hint={fallback && !fallback.available ? "This member isn't available, so such leads stay unassigned." : undefined}
            onChange={(next) => send({ fallback: next === "nobody" ? null : next, done: "Fallback saved" })}
          />
        ) : (
          <p className="m-0 text-sm text-ink">{fallback ? personText(fallback) : "Nobody (unassigned)"}</p>
        )}
      </section>

      {editing && (
        <RoutingRuleDialog
          rule={editing === "new" ? null : editing}
          place={editing === "new" ? rules.length : rules.findIndex((one) => one.id === editing.id)}
          members={members}
          membersLoading={membersLoading}
          pending={save.isPending}
          error={save.error}
          onClose={() => {
            setEditing(null);
            save.reset();
          }}
          onSave={(body) =>
            send(
              {
                rules: editing === "new" ? [...bodies, body] : bodies.map((one) => (one.id === body.id ? body : one)),
                done: editing === "new" ? "Rule added" : "Rule saved",
              },
              () => setEditing(null),
            )
          }
        />
      )}
      {testing && <RoutingTestDialog rules={rules} onClose={() => setTesting(false)} />}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (next) return;
          setDeleting(null);
          save.reset();
        }}
        title="Delete this rule?"
        description={`“${deleting?.name ?? ""}” stops deciding who gets new leads. Leads it already gave out stay as they are.`}
        confirmLabel="Delete rule"
        returnFocusTo={afterDelete}
        pendingLabel="Deleting…"
        pending={save.isPending}
        error={deleting && save.error ? { message: failureMessage(save.error), requestId: failureReference(save.error) } : null}
        onConfirm={() => {
          if (!deleting) return;
          send({ rules: bodies.filter((one) => one.id !== deleting.id), done: "Rule deleted" }, () => {
            // The dialog's own opener went with the rule.
            afterDelete.current = document.getElementById("add-routing-rule");
            setDeleting(null);
          });
        }}
      />
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}
