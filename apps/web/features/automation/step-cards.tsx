"use client";
import { actionSpec, automationLimits, ruleActions, type ActionKind, type RuleEntity } from "@folio/contracts/automation";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useRef } from "react";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import type { Choices } from "./choices";
import { newStepId, type DraftStep, type Errors } from "./draft";
import { ParameterFields } from "./parameter-fields";

const starting: Partial<Record<ActionKind, DraftStep["values"]>> = {
  "create-task": { assignee: "owner", dueInDays: "1" },
  notify: { recipients: "owner" },
};

const focusStep = (id: string) => requestAnimationFrame(() => document.getElementById(`step-${id}`)?.focus());

/** The rule's steps in the order they run, each a card with its settings. */
export function StepCards({
  steps,
  entity,
  choices,
  errors,
  editable,
  onChange,
}: {
  steps: readonly DraftStep[];
  entity: RuleEntity | null;
  choices: Choices;
  errors: Errors;
  editable: boolean;
  onChange: (steps: DraftStep[]) => void;
}) {
  const added = useRef<string | null>(null);
  const move = (place: number, by: -1 | 1) => {
    const next = [...steps];
    const [step] = next.splice(place, 1);
    if (!step) return;
    next.splice(place + by, 0, step);
    onChange(next);
    focusStep(step.id);
  };
  const add = (action: ActionKind) => {
    const step = { id: newStepId(), action, values: { ...starting[action] } };
    onChange([...steps, step]);
    added.current = step.id;
  };
  return (
    <div className="grid min-w-0 gap-3">
      {errors.steps && (
        <p data-problem="" tabIndex={-1} role="alert" className="m-0 text-sm text-danger outline-none">
          {errors.steps}
        </p>
      )}
      {steps.length > 0 && (
        <ol aria-label="Steps" className="m-0 grid list-none gap-3 p-0">
          {steps.map((step, place) => {
            const label = actionSpec(step.action)?.label ?? step.action;
            const problem = errors[`steps[${place}].action`];
            return (
              <li
                key={step.id}
                id={`step-${step.id}`}
                tabIndex={-1}
                aria-label={`Step ${place + 1}: ${label}`}
                className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
              >
                <div className="flex items-center gap-2">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-muted text-meta font-medium text-ink-muted tabular-nums" aria-hidden="true">
                    {place + 1}
                  </span>
                  <h4 className="m-0 min-w-0 flex-1 text-sm font-semibold text-ink">{label}</h4>
                  {editable && (
                    <div className="flex gap-0.5">
                      <Button variant="ghost" size="icon" className="size-8 max-md:size-10" aria-label={`Move step ${place + 1} up`} disabled={place === 0} onClick={() => move(place, -1)}>
                        <ArrowUp aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-8 max-md:size-10" aria-label={`Move step ${place + 1} down`} disabled={place === steps.length - 1} onClick={() => move(place, 1)}>
                        <ArrowDown aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 max-md:size-10"
                        aria-label={`Remove step ${place + 1}`}
                        onClick={() => {
                          onChange(steps.filter((one) => one.id !== step.id));
                          requestAnimationFrame(() => document.getElementById("add-step")?.focus());
                        }}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                </div>
                {problem && (
                  <p data-problem="" tabIndex={-1} role="alert" className="m-0 text-sm text-danger outline-none">
                    {problem} Remove this step.
                  </p>
                )}
                <ParameterFields
                  id={`step-${step.id}`}
                  parameters={actionSpec(step.action)?.parameters ?? []}
                  values={step.values}
                  entity={entity}
                  choices={choices}
                  errors={errors}
                  at={`steps[${place}]`}
                  onChange={(values) => onChange(steps.map((one) => (one.id === step.id ? { ...one, values } : one)))}
                />
              </li>
            );
          })}
        </ol>
      )}
      {editable && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button id="add-step" size="sm" disabled={!entity || steps.length >= automationLimits.steps}>
                <Plus aria-hidden="true" />
                Add step
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              // The new step takes focus in place of the button. A later, timed move would close a list opened meanwhile.
              onCloseAutoFocus={(event) => {
                const card = added.current && document.getElementById(`step-${added.current}`);
                added.current = null;
                if (!card) return;
                event.preventDefault();
                card.focus();
              }}
            >
              {ruleActions
                .filter((action) => entity && (action.entities as readonly RuleEntity[]).includes(entity))
                .map((action) => (
                  <DropdownMenuItem key={action.kind} onSelect={() => add(action.kind)}>
                    {action.label}
                  </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="text-meta text-ink-muted">{entity ? `${steps.length} of ${automationLimits.steps} steps` : "Choose what starts the rule first."}</span>
        </div>
      )}
      <p className="m-0 text-meta text-ink-muted">Steps run in order. If one fails, the rest don't run and the run shows why; earlier steps are not undone.</p>
    </div>
  );
}
