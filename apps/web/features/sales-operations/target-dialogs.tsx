"use client";
import { type TargetMetric, targetAmountProblem, targetMetrics } from "@folio/contracts/sales-operations";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { ComboboxField, type ComboboxOption } from "../../components/shared/combobox-field";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { afterGesture } from "../../lib/after-gesture";
import { ApiFailure, failureMessage, failureReference, failureScope, roleLabel, useMembers, useMembership, useTeams } from "../tenancy/public";
import { targetsApi, type SalesTarget, type SetTargetBody } from "./api";
import { useTargetCommand } from "./queries";
import { metricLabel, targetAmount, targetFailure } from "./target-labels";
import { periodChoices, periodLabel } from "./target-period";

interface Common {
  workspaceId: string;
  currency: string;
  onClose: () => void;
  returnFocusTo: RefObject<HTMLElement | null>;
}

/** Whom this member may set targets for: everyone and every team, or for a Manager the teams they manage and their members. */
function useSubjects(workspaceId: string) {
  const membership = useMembership(workspaceId);
  const members = useMembers(workspaceId);
  const teams = useTeams(workspaceId);
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = members;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  const me = membership.data;
  const options = useMemo((): ComboboxOption[] => {
    const all = me?.role !== "MANAGER";
    const led = (teams.data ?? []).filter((team) => all || team.members.some((one) => one.membershipId === me.membershipId && one.isManager));
    const people = new Set(led.flatMap((team) => team.members.map((one) => one.membershipId)));
    const byName = (a: ComboboxOption, b: ComboboxOption) => a.label.localeCompare(b.label, "en", { sensitivity: "base" });
    return [
      ...(members.data?.pages ?? [])
        .flatMap((page) => page.data)
        .filter((one) => one.status === "ACTIVE" && (all || people.has(one.membershipId)))
        .map((one) => ({
          value: `MEMBER:${one.membershipId}`,
          label: `${one.name}${one.membershipId === me?.membershipId ? " (you)" : ""}`,
          detail: one.customRoleName ?? roleLabel[one.role],
        }))
        .sort(byName),
      ...led.map((team) => ({ value: `TEAM:${team.teamId}`, label: team.name, detail: "Team" })).sort(byName),
    ];
  }, [members.data, teams.data, me]);
  const failed = [members, teams].find((query) => failureScope(query) === "load");
  return { options, loading: members.isPending || teams.isPending || hasNextPage, failed };
}

const amountField = (metric: TargetMetric, currency: string) =>
  metric === "WON_VALUE"
    ? { label: currency ? `Target (${currency})` : "Target", hint: "Such as 90000 or 1250.50.", inputMode: "decimal" as const }
    : { label: "Target (deals)", hint: "A whole number, such as 12.", inputMode: "numeric" as const };

/** Moves focus to a field once it is usable: while a command runs, and just after, the fields are disabled. */
function useFieldFocus(usable: boolean) {
  const [field, setField] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (field && usable) document.getElementById(field.id)?.focus();
  }, [field, usable]);
  return (id: string | null) => setField(id ? { id } : null);
}

export function SetTargetDialog({
  workspaceId,
  currency,
  period: shown,
  today,
  onClose,
  onSaved,
  returnFocusTo,
}: Common & { period: string; today: string; onSaved: (target: SalesTarget) => void }) {
  const subjects = useSubjects(workspaceId);
  const [subject, setSubject] = useState("");
  const [period, setPeriod] = useState(shown);
  const [metric, setMetric] = useState<TargetMetric>("WON_VALUE");
  const [amount, setAmount] = useState("");
  const [errors, setErrors] = useState<{ subject?: string | undefined; amount?: string | undefined }>({});
  const save = useTargetCommand(workspaceId, (body: SetTargetBody) => targetsApi.set(workspaceId, body));
  const pending = save.isPending;
  const focusField = useFieldFocus(!pending);

  const submit = () => {
    const found = { subject: subject ? undefined : "Choose a member or a team.", amount: targetAmountProblem(metric, amount) };
    setErrors(found);
    if (found.subject || found.amount) return focusField(found.subject ? "target-subject" : "target-amount");
    const [subjectType, subjectId] = subject.split(":") as [SalesTarget["subjectType"], string];
    focusField(null);
    save.mutate(
      { subjectType, subjectId, period, metric, amount: amount.trim() },
      {
        onSuccess: (saved) => {
          onClose();
          onSaved(saved);
        },
        onError: (error) => {
          if (!(error instanceof ApiFailure)) return;
          const taken = `There is already a ${metricLabel[metric].toLowerCase()} target for ${periodLabel(period)}. Change that one instead.`;
          const told = { subject: error.code === "TARGET_EXISTS" ? taken : (error.details.subjectId as string | undefined), amount: error.details.amount as string | undefined };
          setErrors(told);
          if (told.subject || told.amount) focusField(told.subject ? "target-subject" : "target-amount");
        },
      },
    );
  };
  // A refusal that names a field is told at that field; anything else above the form.
  const refusal = save.error instanceof ApiFailure ? save.error : null;
  const failure = refusal && (refusal.details.subjectId || refusal.details.amount) ? null : targetFailure(save.error);
  const field = amountField(metric, currency);
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        title="Set a target"
        description="Fields marked * are required."
        unsaved={Boolean(subject || amount) && !pending}
        className="w-[min(36rem,calc(100vw-2rem))]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        <form
          noValidate
          aria-label="Set a target"
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
          {subjects.failed && (
            <ErrorState
              message={`Members and teams could not be loaded. ${failureMessage(subjects.failed.error)}`}
              requestId={failureReference(subjects.failed.error)}
              onRetry={() => void subjects.failed?.refetch()}
            />
          )}
          <fieldset disabled={pending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <div className="grid items-start gap-5 md:grid-cols-2">
              <ComboboxField
                id="target-subject"
                label="For"
                required
                value={subject}
                options={subjects.options}
                loading={subjects.loading && !subjects.failed}
                disabled={pending}
                placeholder="Choose a member or team"
                searchPlaceholder="Search members and teams"
                error={errors.subject}
                onChange={(next) => {
                  setSubject(next);
                  setErrors((now) => ({ ...now, subject: undefined }));
                }}
              />
              <SelectField
                id="target-period"
                label="Period"
                required
                value={period}
                options={periodChoices(shown, today)}
                disabled={pending}
                onValueChange={(next) => {
                  setPeriod(next);
                  if (subject) setErrors((now) => ({ ...now, subject: undefined }));
                }}
              />
            </div>
            <div className="grid items-start gap-5 md:grid-cols-2">
              <SelectField
                id="target-metric"
                label="Measure"
                required
                value={metric}
                options={targetMetrics.map((value) => ({ value, label: metricLabel[value] }))}
                disabled={pending}
                onValueChange={(next) => {
                  setMetric(next as TargetMetric);
                  setErrors((now) => ({ subject: subject ? undefined : now.subject, amount: now.amount && targetAmountProblem(next as TargetMetric, amount) }));
                }}
              />
              <FormField
                id="target-amount"
                label={field.label}
                hint={field.hint}
                inputMode={field.inputMode}
                required
                autoComplete="off"
                maxLength={40}
                value={amount}
                error={errors.amount}
                onChange={(event) => {
                  const next = event.target.value;
                  setAmount(next);
                  setErrors((now) => (now.amount ? { ...now, amount: targetAmountProblem(metric, next) } : now));
                }}
                onBlur={() => afterGesture(() => setErrors((now) => ({ ...now, amount: targetAmountProblem(metric, amount) })))}
              />
            </div>
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={pending} pendingLabel="Saving…">
              Set target
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Only the goal changes: whose target it is, its period and what it measures stay. */
export function EditTargetDialog({ workspaceId, currency, target, onClose, onSaved, returnFocusTo }: Common & { target: SalesTarget; onSaved: () => void }) {
  const [amount, setAmount] = useState(target.amount);
  const [error, setError] = useState<string | undefined>();
  const save = useTargetCommand(workspaceId, (next: string) => targetsApi.update(workspaceId, target, next));
  const pending = save.isPending;
  const focusField = useFieldFocus(!pending);
  const submit = () => {
    const problem = targetAmountProblem(target.metric, amount);
    setError(problem);
    if (problem) return focusField("target-amount");
    if (amount.trim() === target.amount) return onClose();
    focusField(null);
    save.mutate(amount.trim(), {
      onSuccess: () => {
        onClose();
        onSaved();
      },
      onError: (failed) => {
        const told = failed instanceof ApiFailure ? (failed.details.amount as string | undefined) : undefined;
        setError(told);
        if (told) focusField("target-amount");
      },
    });
  };
  const failure = save.error instanceof ApiFailure && save.error.details.amount ? null : targetFailure(save.error);
  const field = amountField(target.metric, currency);
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        title="Change target"
        description={`${target.subjectName}, ${metricLabel[target.metric].toLowerCase()}, ${periodLabel(target.period)}.`}
        unsaved={amount !== target.amount && !pending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        <form
          noValidate
          aria-label="Change target"
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
          <fieldset disabled={pending} className="m-0 min-w-0 border-0 p-0">
            <FormField
              id="target-amount"
              label={field.label}
              hint={field.hint}
              inputMode={field.inputMode}
              required
              autoComplete="off"
              maxLength={40}
              value={amount}
              error={error}
              onChange={(event) => {
                const next = event.target.value;
                setAmount(next);
                if (error) setError(targetAmountProblem(target.metric, next));
              }}
              onBlur={() => afterGesture(() => setError(targetAmountProblem(target.metric, amount)))}
            />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={pending} pendingLabel="Saving…">
              Save changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RemoveTargetDialog({ workspaceId, currency, target, onClose, onRemoved, returnFocusTo }: Common & { target: SalesTarget; onRemoved: () => void }) {
  const remove = useTargetCommand(workspaceId, () => targetsApi.remove(workspaceId, target));
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Remove the target for ${target.subjectName}?`}
      description={`${metricLabel[target.metric]}, ${periodLabel(target.period)}: ${targetAmount(target.metric, target.amount, currency)}. Deals are not changed. You can set a new target later.`}
      confirmLabel="Remove target"
      pendingLabel="Removing…"
      pending={remove.isPending}
      error={targetFailure(remove.error)}
      returnFocusTo={returnFocusTo}
      onConfirm={() => remove.mutate(undefined, { onSuccess: onRemoved })}
    />
  );
}
