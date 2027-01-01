"use client";
import { actionSpec, automationLimits, ruleTriggers, triggerSpec, type RuleEntity } from "@folio/contracts/automation";
import { ChevronLeft, CircleOff, Copy, Ellipsis, History, Pause, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { BackSkeleton, FactsSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { useFocusRefused } from "../../lib/focus";
import { isRecordId } from "../../lib/record-id";
import { ConditionEditor, describeFilter, parseFilter, useFields, type FieldDescriptor, type FilterGroup } from "../analytics/public";
import { companyChoice } from "../customers/public";
import { formatDay } from "../engagement/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { automationApi, recordKinds, type Rule, type RuleBody } from "./api";
import { Ceiling } from "./ceiling";
import { offered, useChoices, type Choices } from "./choices";
import { bodyOf, ceilingAfter, contentOf, draftOf, emptyRule, entityOf, neededBy, type DraftStep, type Errors, type RuleDraft, type Values } from "./draft";
import { ruleStatusLabel } from "./labels";
import { ParameterFields } from "./parameter-fields";
import { useAutomationCommand, useRule } from "./queries";
import { StepCards } from "./step-cards";
import { TryPanel } from "./try-panel";

const card = "grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5";
const triggerOptions = ruleTriggers.map(({ kind, label }) => ({ value: kind, label }));

/** `inside` leaves out the way back, which the page shows itself by then. */
export function RuleBuilderSkeleton({ inside }: { inside?: boolean }) {
  return (
    <div className="grid max-w-record min-w-0 gap-6" aria-hidden="true">
      {!inside && <BackSkeleton label="Automation" />}
      <div className="grid gap-1">
        <TextSkeleton line="h-7" className="w-56" />
        <TextSkeleton line="h-4" className="w-72" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <FactsSkeleton title="When" labels={["Trigger"]} />
        <FactsSkeleton title="What this rule may do" labels={["Permissions"]} />
      </div>
    </div>
  );
}

/** One rule, new or stored: what starts it, for which records, what it does and may do, with a try on one record. */
export function RuleBuilder() {
  const workspaceId = useWorkspaceId();
  const { ruleId } = useParams<{ ruleId: string }>();
  const copied = useSearchParams().get("copy") ?? "";
  const isNew = ruleId === "new";
  const source = isNew ? copied : ruleId;
  const membership = useMembership(workspaceId);
  const permissions = membership.data?.permissions ?? [];
  const canManage = permissions.includes("automation.manage");
  const allowed = permissions.includes("automation.read") && (canManage || !isNew);
  const settings = useWorkspaceSettings(workspaceId);
  const rule = useRule(workspaceId, source, allowed && source !== "");

  const back = (
    <Link href={`/w/${workspaceId}/settings/automation`} className="inline-flex items-center gap-1 justify-self-start text-sm font-medium no-underline">
      <ChevronLeft className="size-4" aria-hidden="true" />
      Automation
    </Link>
  );
  if ((membership.data && !allowed) || (source !== "" && !isRecordId(source)) || (rule.error instanceof ApiFailure && rule.error.status === 404)) {
    return (
      <div className="grid max-w-content gap-6">
        {permissions.includes("automation.read") && back}
        <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
          <h1 className="m-0 text-base font-semibold text-ink">Page not found</h1>
          <p className="m-0 text-sm text-ink-muted">The address may be mistyped, or you don't have access to this page.</p>
        </div>
      </div>
    );
  }
  const failed = [membership, settings, rule].find((query) => failureScope(query) === "load");
  if (failed) {
    return (
      <div className="grid max-w-content gap-6">
        {back}
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      </div>
    );
  }
  if (!membership.data || !settings.data || (source !== "" && !rule.data)) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the rule" />
        <RuleBuilderSkeleton />
      </div>
    );
  }
  return (
    <div className="grid max-w-record min-w-0 gap-6">
      {back}
      {failureScope(rule) === "refresh" && <RefreshFailure requestId={failureReference(rule.error)} onRetry={() => void rule.refetch()} />}
      <Builder
        key={`${ruleId}:${copied}`}
        rule={isNew ? null : (rule.data ?? null)}
        copy={isNew ? (rule.data ?? null) : null}
        zone={settings.data.timezone}
        canManage={canManage}
      />
    </div>
  );
}

/** What saving a new rule came to, told on the page of the stored rule that then opens. */
const arrivals = new Map<string, { message: string; failure: unknown }>();

function startOf(rule: Rule | null, copy: Rule | null): RuleDraft {
  if (rule) return draftOf(rule);
  if (!copy) return emptyRule();
  return { ...draftOf(copy), name: Array.from(`Copy of ${copy.name}`).slice(0, automationLimits.nameLength).join("") };
}

function Builder({ rule, copy, zone, canManage }: { rule: Rule | null; copy: Rule | null; zone: string; canManage: boolean }) {
  const workspaceId = useWorkspaceId();
  const router = useRouter();
  const version = rule?.currentVersion ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a version's content never changes, while its rule's status does
  const saved = useMemo(() => startOf(rule, copy), [rule?.id, version, copy?.id]);
  const [arrival] = useState(() => (rule ? arrivals.get(rule.id) : undefined));
  const [editing, setEditing] = useState<{ from: number; draft: RuleDraft } | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [conditionOpen, setConditionOpen] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [toast, setToast] = useState<string | null>(arrival?.message || null);
  const dismiss = useCallback(() => setToast(null), []);
  useEffect(() => {
    if (rule) arrivals.delete(rule.id);
  }, [rule]);

  const draft = editing?.draft ?? saved;
  const entity = entityOf(draft);
  const { choices, ready, failed: missing } = useChoices(workspaceId, entity);
  const fields = useFields(workspaceId, entity ? recordKinds[entity].path : "leads", entity !== null, true);

  const save = useAutomationCommand(workspaceId, async ({ body, activate }: { body: RuleBody; activate: boolean }) => {
    const stored = rule ? await automationApi.save(workspaceId, rule, body) : await automationApi.create(workspaceId, body);
    if (!activate) return { rule: stored, failure: null };
    // The rule is stored by now: when only starting it fails, the page goes on from the stored version.
    try {
      return { rule: await automationApi.move(workspaceId, stored, "activate"), failure: null };
    } catch (failure) {
      return { rule: stored, failure };
    }
  });
  const move = useAutomationCommand(workspaceId, (action: "activate" | "pause" | "disable") => automationApi.move(workspaceId, rule as Rule, action));
  const busy = save.isPending || move.isPending;
  const editable = canManage && rule?.status !== "DISABLED";
  const dirty = editing !== null && contentOf(editing.draft) !== contentOf(saved);
  const overtaken = dirty && editing.from !== version && !busy;
  const takeOver = rule?.pauseReason === "AUTHOR_INACTIVE";
  const unsaved = !rule || dirty || takeOver;

  const change = (part: Partial<RuleDraft>) => {
    setEditing((previous) => ({ from: previous?.from ?? version, draft: { ...(previous?.draft ?? saved), ...part } }));
    // A message goes with the change that answers it; the next save checks everything again.
    setErrors({});
    save.reset();
    move.reset();
  };
  const changeSteps = (steps: DraftStep[]) => change({ steps, ...(entity ? { ceiling: ceilingAfter(draft, steps, entity) } : {}) });
  const changeTrigger = (kind: string, trigger: Values) => {
    const next = entityOf({ kind, trigger });
    if (next === entity) return change({ kind, trigger });
    // The condition and the fields a step sets belong to the other kind of record.
    const steps = draft.steps.map((step) => (step.action === "set-field" ? { ...step, values: {} } : step));
    change({ kind, trigger, steps, condition: null, ceiling: next ? neededBy(steps, next) : [] });
    if (draft.condition) setToast("The condition was for another kind of record, so it was removed.");
  };
  const chooseKind = (kind: string) => {
    const spec = triggerSpec(kind);
    const has = (key: string) => spec?.parameters.some((parameter) => parameter.key === key);
    const record = spec?.entities.find((one) => one === entity);
    changeTrigger(kind, {
      ...(has("record") && record ? { record } : {}),
      ...(has("time") ? { time: draft.trigger.time ?? "09:00" } : {}),
      ...(has("when") ? { when: "BEFORE" } : {}),
    });
  };

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const focusRefused = useFocusRefused(busy, () => document.querySelector<HTMLElement>('#rule-builder [aria-invalid="true"], #rule-builder [data-problem]'));
  const refuse = (found: Errors) => {
    setErrors(found);
    focusRefused();
  };
  const refuseFailure = (failure: unknown) => {
    if (failure instanceof ApiFailure && failure.code === "RULE_INVALID") refuse(failure.details);
  };
  /** The rule as it is sent, or null after marking what is wrong with it. */
  const checked = () => {
    const result = bodyOf(draft);
    if ("body" in result) return result.body;
    refuse(result.errors);
    return null;
  };
  const submit = (activate: boolean) => {
    const body = checked();
    if (!body) return;
    move.reset();
    save.mutate(
      { body, activate },
      {
        onSuccess: ({ rule: stored, failure }) => {
          const message = stored.status === "ACTIVE" ? `Version ${stored.currentVersion} is active` : failure ? "" : `Version ${stored.currentVersion} saved`;
          if (!rule) {
            arrivals.set(stored.id, { message, failure });
            router.replace(`/w/${workspaceId}/settings/automation/${stored.id}`);
            return;
          }
          setEditing(null);
          setErrors({});
          if (message) setToast(message);
          refuseFailure(failure);
        },
        onError: refuseFailure,
      },
    );
  };
  const run = (action: "activate" | "pause" | "disable", message: string) => {
    save.reset();
    move.mutate(action, {
      onSuccess: () => {
        setToast(message);
        setDisabling(false);
      },
      onError: refuseFailure,
    });
  };

  // What is wrong with a setting is said there. What is left is said once, above the rule.
  const located = Object.keys(errors).length > 0;
  const untouched = !editing && !save.data && !move.data;
  const failure = located || overtaken ? null : (save.error ?? (disabling ? null : move.error) ?? save.data?.failure ?? (untouched ? arrival?.failure : null));
  const nameOf = (field: FieldDescriptor, value: string) => {
    if (field.type === "membership") return choices.members.find((one) => one.value === value)?.label;
    const known = [...choices.pipelines, ...choices.stages].find((one) => one.value === value)?.label;
    return known ?? (field.key === "company" ? "a chosen company" : undefined);
  };
  // A stored rule is shown once its choices can be named; what is being edited is never taken away again.
  if (!ready && !editing) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the rule" />
        <RuleBuilderSkeleton inside />
      </div>
    );
  }
  const conditionProblem = Object.entries(errors).find(([path]) => path.startsWith("condition"))?.[1];
  const status = rule && ruleStatusLabel[rule.status];
  return (
    <>
      <header className="flex flex-wrap items-start gap-3">
        <div className="grid min-w-0 flex-1 basis-64 gap-1">
          <h2 className="m-0 flex flex-wrap items-center gap-2 text-lg font-semibold text-ink [overflow-wrap:anywhere]">
            {rule?.name ?? "New rule"}
            {status && <Badge tone={status.tone}>{status.label}</Badge>}
          </h2>
          <p className="m-0 text-sm text-ink-muted">
            {rule ? `Version ${rule.currentVersion}, changed ${formatDay(rule.updatedAt, zone)}. Author: ${rule.authorName}.` : "It does nothing until you activate it."}
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {rule && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label="More for this rule">
                    <Ellipsis aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild>
                    <Link href={`/w/${workspaceId}/settings/automation?tab=runs&rule=${rule.id}`}>
                      <History aria-hidden="true" />
                      Run history
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href={`/w/${workspaceId}/settings/automation/new?copy=${rule.id}`}>
                      <Copy aria-hidden="true" />
                      Copy
                    </Link>
                  </DropdownMenuItem>
                  {editable && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-danger" onSelect={() => setDisabling(true)}>
                        <CircleOff aria-hidden="true" />
                        Disable
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {editable && rule?.status === "ACTIVE" && (
              <>
                <Button disabled={busy} pending={move.isPending && move.variables === "pause"} pendingLabel="Pausing…" onClick={() => run("pause", "The rule is paused")}>
                  <Pause aria-hidden="true" />
                  Pause
                </Button>
                <Button variant="primary" disabled={!dirty || overtaken || move.isPending} pending={save.isPending} pendingLabel="Saving…" onClick={() => submit(false)}>
                  Save
                </Button>
              </>
            )}
            {editable && rule?.status !== "ACTIVE" && (
              <>
                <Button disabled={!unsaved || overtaken || busy} pending={save.isPending && !save.variables.activate} pendingLabel="Saving…" onClick={() => submit(false)}>
                  Save
                </Button>
                {unsaved ? (
                  <Button variant="primary" disabled={overtaken || busy} pending={save.isPending && save.variables.activate} pendingLabel="Activating…" onClick={() => submit(true)}>
                    {takeOver ? "Take over and activate" : "Save and activate"}
                  </Button>
                ) : (
                  <Button variant="primary" disabled={busy} pending={move.isPending && move.variables === "activate"} pendingLabel="Activating…" onClick={() => run("activate", "The rule is active")}>
                    Activate
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </header>
      {editable && dirty && !overtaken && (
        <p role="status" className="m-0 -mt-3 text-sm text-ink-muted">
          You have unsaved changes.
        </p>
      )}
      {overtaken && (
        <Notice>
          Someone saved version {version} while you were editing. Load it to go on; your unsaved changes will be lost.
          <Button
            size="sm"
            onClick={() => {
              setEditing(null);
              setErrors({});
              save.reset();
            }}
          >
            Load the latest version
          </Button>
        </Notice>
      )}
      {failure && <ErrorState message={failureMessage(failure)} requestId={failureReference(failure)} />}
      {missing && (
        <Notice>
          Some of the choices could not be loaded, so a setting may look empty.
          <Button size="sm" onClick={() => void missing.refetch()}>
            Load them again
          </Button>
        </Notice>
      )}
      {rule?.status === "PAUSED" && <Notice>{pausedText(rule, canManage)}</Notice>}
      {rule?.status === "DISABLED" && <Notice>This rule is disabled for good. {canManage ? "Copy it to use it again." : "An Owner or Admin can copy it."}</Notice>}

      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_24rem] xl:items-start">
        {/* A disabled fieldset turns every control in it off for members who may only look. */}
        <fieldset id="rule-builder" disabled={!editable || busy} className="m-0 grid min-w-0 gap-6 border-0 p-0">
          <legend className="sr-only">The rule</legend>
          <FormField
            id="rule-name"
            label="Rule name"
            required
            autoComplete="off"
            maxLength={automationLimits.nameLength}
            value={draft.name}
            error={errors.name}
            onChange={(event) => change({ name: event.target.value })}
          />
          <section aria-labelledby="when-title" className={card}>
            <h3 id="when-title" className="m-0 text-base font-semibold text-ink">
              When
            </h3>
            <SelectField
              id="rule-trigger"
              label="Trigger"
              required
              emptyLabel="Choose what starts the rule"
              value={draft.kind}
              error={errors["trigger.kind"]}
              options={triggerOptions}
              onValueChange={chooseKind}
            />
            <ParameterFields
              id="trigger"
              parameters={triggerSpec(draft.kind)?.parameters ?? []}
              values={draft.trigger}
              entity={entity}
              choices={choices}
              errors={errors}
              at="trigger"
              onChange={(trigger) => changeTrigger(draft.kind, trigger)}
            />
          </section>
          <section aria-labelledby="if-title" className={card}>
            <div className="grid gap-0.5">
              <h3 id="if-title" className="m-0 text-base font-semibold text-ink">
                If
              </h3>
              <p className="m-0 text-sm text-ink-muted">Checked on the {entity ? recordKinds[entity].noun : "record"} as it is when the rule runs.</p>
            </div>
            {draft.condition ? (
              fields.data ? (
                <p className="m-0 text-sm text-ink [overflow-wrap:anywhere]">{describeFilter(draft.condition, fields.data, nameOf)}</p>
              ) : fields.isError ? (
                <ErrorState message={failureMessage(fields.error)} requestId={failureReference(fields.error)} onRetry={() => void fields.refetch()} />
              ) : (
                <div aria-busy="true">
                  <LoadingStatus label="Loading the condition" />
                  <TextSkeleton className="w-64" />
                </div>
              )
            ) : (
              <p className="m-0 text-sm text-ink">{entity ? `No condition: it runs for every such ${recordKinds[entity].noun}.` : "Choose what starts the rule first."}</p>
            )}
            {conditionProblem && (
              <p data-problem="" tabIndex={-1} role="alert" className="m-0 text-sm text-danger outline-none">
                {conditionProblem}
              </p>
            )}
            {editable && (
              <div className="flex flex-wrap gap-2">
                <Button id="edit-condition" size="sm" disabled={!entity} aria-haspopup="dialog" onClick={() => setConditionOpen(true)}>
                  {draft.condition ? "Edit condition" : "Add condition"}
                </Button>
                {draft.condition && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Remove condition"
                    onClick={() => {
                      change({ condition: null });
                      document.getElementById("edit-condition")?.focus();
                    }}
                  >
                    Remove
                  </Button>
                )}
              </div>
            )}
          </section>
          <section aria-labelledby="then-title" className="grid min-w-0 gap-3">
            <h3 id="then-title" className="m-0 text-base font-semibold text-ink">
              Then
            </h3>
            <StepCards steps={draft.steps} entity={entity} choices={choices} errors={errors} editable={editable} onChange={changeSteps} />
          </section>
        </fieldset>
        <aside aria-label="Permissions and trying the rule" className="grid min-w-0 gap-6">
          <Ceiling draft={draft} entity={entity} disabled={!editable || busy} error={errors.ceiling} onChange={(ceiling) => change({ ceiling })} />
          {editable && entity && (
            <TryPanel
              key={entity}
              entity={entity}
              kind={draft.kind}
              content={contentOf(draft)}
              zone={zone}
              body={checked}
              refuse={refuse}
              describe={(index) => stepText(draft.steps[index], choices)}
            />
          )}
        </aside>
      </div>

      {conditionOpen && entity && (
        <ConditionDialog
          entity={entity}
          value={draft.condition ? JSON.stringify(draft.condition) : ""}
          choices={choices}
          onClose={() => setConditionOpen(false)}
          onApply={(condition) => {
            change({ condition: parseFilter(condition) as FilterGroup });
            setConditionOpen(false);
          }}
        />
      )}
      <ConfirmDialog
        open={disabling}
        onOpenChange={(open) => {
          setDisabling(open);
          if (!open) move.reset();
        }}
        title="Disable this rule?"
        description="It stops for good, also in runs under way, and leaves the list. Its history stays, and you can copy it to use it again. To stop it for a while, pause it instead."
        confirmLabel="Disable rule"
        pendingLabel="Disabling…"
        pending={move.isPending}
        error={move.error ? { message: failureMessage(move.error), requestId: failureReference(move.error) } : null}
        onConfirm={() => run("disable", "The rule is disabled")}
      />
      <Toast message={toast} onDismiss={dismiss} />
    </>
  );
}

function ConditionDialog({ entity, value, choices, onClose, onApply }: { entity: RuleEntity; value: string; choices: Choices; onClose: () => void; onApply: (condition: string) => void }) {
  const workspaceId = useWorkspaceId();
  const { noun, path } = recordKinds[entity];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Condition" description={`The rule runs only for a ${noun} that meets this.`} className="md:w-[min(52rem,calc(100vw-2rem))]">
        <ConditionEditor
          workspaceId={workspaceId}
          entity={path}
          value={value}
          members={offered(choices.members, "")}
          membersLoading={choices.membersLoading}
          pipelines={offered(choices.pipelines, "")}
          stages={offered(choices.stages, "")}
          company={companyChoice}
          submitLabel="Use this condition"
          check={() => true}
          onApply={onApply}
        />
      </DialogContent>
    </Dialog>
  );
}

function pausedText(rule: Rule, canManage: boolean): string {
  const fix = (text: string) => (canManage ? ` ${text}` : " An Owner or Admin can put it right.");
  switch (rule.pauseReason) {
    case "CONDITION_INVALID":
      return `The rule paused itself: its condition uses something that is gone.${fix("Edit the condition, then save and activate the rule.")}`;
    case "AUTHOR_INACTIVE":
      return `The rule paused itself: ${rule.authorName}, its author, is no longer an Owner or Admin.${fix("Save it to become its author, then it can run again.")}`;
    case "RATE_EXCEEDED":
      return `The rule paused itself: it ran too often in an hour.${fix("Look at its run history for what keeps starting it, then activate it again.")}`;
    default:
      return `A member paused this rule. Nothing it missed is made up later.${canManage ? " Activate it to go on." : ""}`;
  }
}

/** A step with its main setting, as the try names it. */
function stepText(step: DraftStep | undefined, choices: Choices): string {
  if (!step) return "";
  const label = actionSpec(step.action)?.label ?? step.action;
  const text = (key: string) => {
    const value = step.values[key];
    return typeof value === "string" ? value : "";
  };
  const detailOf = (): string | undefined => {
    switch (step.action) {
      case "create-task":
        return text("title");
      case "add-tag":
      case "remove-tag":
        return choices.tags.find((tag) => tag.value === text("tagId"))?.label;
      case "set-field":
        return text("field") === "lifecycleStage" ? "Lifecycle stage" : choices.fields.find((field) => `custom.${field.key}` === text("field"))?.label;
      case "notify":
        return text("message");
      default:
        return undefined;
    }
  };
  const detail = detailOf();
  return detail ? `${label}: ${detail}` : label;
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-3 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3 text-sm text-ink">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">{children}</div>
    </div>
  );
}
