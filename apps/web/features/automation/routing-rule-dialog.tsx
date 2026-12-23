"use client";
import { routingLimits, routingStrategies, type RoutingStrategy } from "@folio/contracts/routing";
import { useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ConditionEditor, describeFilter, parseFilter, useFields, type FieldDescriptor, type FilterGroup } from "../analytics/public";
import { ApiFailure, failureMessage, failureReference, useTeams, useWorkspaceId } from "../tenancy/public";
import type { RoutingRule, RoutingRuleBody } from "./api";
import { offered, type Choice } from "./choices";
import { strategyHint, strategyLabel } from "./labels";
import { MemberListField } from "./member-list-field";

type Errors = Partial<Record<"name" | "condition" | "strategy" | "memberIds" | "teamId" | "fallbackMembershipId" | "id", string>>;
interface Form {
  name: string;
  condition: Record<string, unknown> | null;
  strategy: RoutingStrategy;
  from: "members" | "team";
  members: string[];
  team: string;
  fallback: string;
}
const NOBODY = "nobody";

/** Adds or edits one routing rule. The condition is built in the same dialog, in a step of its own. */
export function RoutingRuleDialog({
  rule,
  place,
  members,
  membersLoading,
  pending,
  error,
  onClose,
  onSave,
}: {
  rule: RoutingRule | null;
  /** Where the rule is in the list, which is how the server names it. */
  place: number;
  members: readonly Choice[];
  membersLoading: boolean;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: RoutingRuleBody) => void;
}) {
  const workspaceId = useWorkspaceId();
  const teams = useTeams(workspaceId);
  const fields = useFields(workspaceId, "leads", true);
  const [form, setForm] = useState<Form>({
    name: rule?.name ?? "",
    condition: rule?.condition ?? null,
    strategy: rule?.strategy ?? "ROUND_ROBIN",
    from: rule?.team ? "team" : "members",
    members: rule?.members.map((member) => member.membershipId) ?? [],
    team: rule?.team?.teamId ?? "",
    fallback: rule?.fallback?.membershipId ?? NOBODY,
  });
  const [step, setStep] = useState<"rule" | "condition">("rule");
  const [own, setOwn] = useState<Errors>({});
  const start = `rules[${place}].`;
  const details = error instanceof ApiFailure && error.code === "ROUTING_INVALID" ? error.details : {};
  const refused: Errors = Object.fromEntries(Object.entries(details).flatMap(([path, message]) => (path.startsWith(start) ? [[path.slice(start.length), message]] : [])));
  const errors: Errors = { ...refused, ...own };
  const elsewhere = Object.keys(refused).length === 0 ? error : null;
  const change = (part: Partial<Form>, ...settled: Array<keyof Errors>) => {
    setForm({ ...form, ...part });
    setOwn(Object.fromEntries(Object.entries(own).filter(([key]) => !settled.includes(key as keyof Errors))));
  };
  const fixed = form.strategy === "FIXED";
  const byTeam = !fixed && form.from === "team";
  const submit = () => {
    const found: Errors = {
      ...(form.name.trim() ? {} : { name: "Give the rule a name." }),
      ...(byTeam
        ? form.team
          ? {}
          : { teamId: "Choose a team." }
        : form.members.length
          ? {}
          : { memberIds: fixed ? "Choose the one member who gets these leads." : "Choose who gets the leads." }),
    };
    setOwn(found);
    const first = { name: "routing-name", memberIds: "routing-members", teamId: "routing-team" }[Object.keys(found)[0] ?? ""];
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }
    onSave({
      ...(rule ? { id: rule.id } : {}),
      name: form.name.trim(),
      condition: form.condition,
      strategy: form.strategy,
      memberIds: byTeam ? [] : fixed ? form.members.slice(0, 1) : form.members,
      teamId: byTeam ? form.team : null,
      fallbackMembershipId: form.fallback === NOBODY ? null : form.fallback,
      active: rule?.active ?? true,
    });
  };
  const nameOf = (field: FieldDescriptor, value: string) => (field.type === "membership" ? members.find((one) => one.value === value)?.label : undefined);
  const teamOptions = (teams.data ?? []).map((team) => ({ value: team.teamId, label: team.name }));
  if (form.team && teams.data && !teamOptions.some((team) => team.value === form.team)) teamOptions.push({ value: form.team, label: "A team that was deleted" });
  const back = () => {
    setStep("rule");
    requestAnimationFrame(() => document.getElementById("routing-condition")?.focus());
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open || pending) return;
        if (step === "condition") back();
        else onClose();
      }}
    >
      <DialogContent
        title={step === "condition" ? "Which leads" : rule ? "Edit routing rule" : "Add routing rule"}
        description={step === "condition" ? "The rule is for leads that meet this when they arrive." : undefined}
        className={step === "condition" ? "md:w-[min(52rem,calc(100vw-2rem))]" : undefined}
      >
        {step === "condition" ? (
          <ConditionEditor
            workspaceId={workspaceId}
            entity="leads"
            value={form.condition ? JSON.stringify(form.condition) : ""}
            members={offered(members, "")}
            membersLoading={membersLoading}
            submitLabel="Use this condition"
            check={() => true}
            onApply={(condition) => {
              change({ condition: parseFilter(condition) as unknown as Record<string, unknown> }, "condition");
              back();
            }}
          />
        ) : (
          <form
            noValidate
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <FormField
              id="routing-name"
              label="Rule name"
              required
              autoComplete="off"
              maxLength={routingLimits.nameLength}
              placeholder="Website leads"
              value={form.name}
              disabled={pending}
              error={errors.name}
              onChange={(event) => change({ name: event.target.value }, "name")}
            />
            <div className="grid gap-1.5">
              <span className="text-meta font-medium text-ink">Which leads</span>
              <p className="m-0 text-sm text-ink [overflow-wrap:anywhere]">
                {form.condition ? (fields.data ? describeFilter(form.condition as unknown as FilterGroup, fields.data, nameOf) : "Leads that meet a condition") : "Every lead"}
              </p>
              {errors.condition && (
                <p role="alert" className="m-0 text-sm text-danger">
                  {errors.condition}
                </p>
              )}
              <div className="flex flex-wrap gap-2 pt-0.5">
                <Button id="routing-condition" size="sm" disabled={pending} onClick={() => setStep("condition")}>
                  {form.condition ? "Edit condition" : "Add condition"}
                </Button>
                {form.condition && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Remove condition"
                    disabled={pending}
                    onClick={() => {
                      change({ condition: null }, "condition");
                      document.getElementById("routing-condition")?.focus();
                    }}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </div>
            <RadioGroupField
              name="routing-strategy"
              legend="Who gets the lead"
              required
              value={form.strategy}
              disabled={pending}
              options={routingStrategies.map((value) => ({ value, label: strategyLabel[value], description: strategyHint[value] }))}
              onChange={(strategy) => change({ strategy }, "memberIds", "teamId")}
            />
            {!fixed && (
              <fieldset className="segmented justify-self-start">
                <legend className="sr-only">Choose from</legend>
                {(["members", "team"] as const).map((from) => (
                  <button
                    key={from}
                    type="button"
                    className="segmented-item"
                    aria-pressed={form.from === from}
                    disabled={pending}
                    onClick={() => change({ from }, "memberIds", "teamId")}
                  >
                    {from === "team" ? "A team" : "Members"}
                  </button>
                ))}
              </fieldset>
            )}
            {fixed ? (
              <ComboboxField
                id="routing-members"
                label="Member"
                required
                value={form.members[0] ?? ""}
                selectedLabel="A member who is no longer here"
                options={offered(members, form.members[0] ?? "")}
                loading={membersLoading}
                disabled={pending}
                searchPlaceholder="Search members"
                error={errors.memberIds}
                onChange={(member) => change({ members: [member] }, "memberIds")}
              />
            ) : byTeam ? (
              teams.isError && !teams.data ? (
                <ErrorState message={failureMessage(teams.error)} requestId={failureReference(teams.error)} onRetry={() => void teams.refetch()} />
              ) : (
                <SelectField
                  id="routing-team"
                  label="Team"
                  required
                  value={form.team}
                  emptyLabel="Choose a team"
                  options={teamOptions}
                  disabled={pending || !teams.data}
                  hint={teams.data?.length === 0 ? "There are no teams yet. Add them under Teams." : "Its active members, as they are when a lead arrives."}
                  error={errors.teamId}
                  onValueChange={(team) => change({ team }, "teamId")}
                />
              )
            ) : (
              <MemberListField
                id="routing-members"
                members={form.members}
                maximum={routingLimits.members}
                choices={members}
                loading={membersLoading}
                disabled={pending}
                hint="Turns go in this order. Someone deactivated is passed over."
                error={errors.memberIds}
                onChange={(next) => change({ members: next }, "memberIds")}
              />
            )}
            <ComboboxField
              id="routing-rule-fallback"
              label={fixed ? "If this member is not available" : "If none of them is available"}
              value={form.fallback}
              selectedLabel="A member who is no longer here"
              options={[{ value: NOBODY, label: "Go on to the next rule" }, ...offered(members, form.fallback)]}
              loading={membersLoading}
              disabled={pending}
              searchPlaceholder="Search members"
              error={errors.fallbackMembershipId}
              onChange={(fallback) => change({ fallback }, "fallbackMembershipId")}
            />
            {elsewhere ? <ErrorState message={failureMessage(elsewhere)} requestId={failureReference(elsewhere)} /> : null}
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={pending}>Cancel</Button>
              </DialogClose>
              <Button type="submit" variant="primary" pending={pending} pendingLabel="Saving…">
                {rule ? "Save rule" : "Add rule"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
