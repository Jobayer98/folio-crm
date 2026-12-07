"use client";
import {
  categoryMessage,
  createPipelineInput,
  fixedProbability,
  pipelineLimits,
  stageCategories,
  stageTemplate,
} from "@folio/contracts/sales";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { cn } from "../../lib/cn";
import { ApiFailure, useWorkspaceId } from "../tenancy/public";
import { pipelinesApi, type Pipeline, type StageCategory } from "./api";
import { categoryLabel, salesFailure } from "./labels";
import { usePipelineCommand } from "./queries";

interface DraftStage {
  key: number;
  name: string;
  category: StageCategory;
  /** Kept as typed, so a half-typed number is never silently changed. */
  probability: string;
}

const controlClass =
  "h-(--control-height) w-full min-w-0 rounded-control border border-border bg-surface px-3 font-sans text-[length:inherit] text-ink hover:border-ink-muted disabled:cursor-not-allowed disabled:bg-surface-muted aria-invalid:border-danger";

let nextKey = 0;
const fromTemplate = (): DraftStage[] =>
  stageTemplate.map((stage) => ({ key: nextKey++, name: stage.name, category: stage.category, probability: String(stage.probability) }));

/** A typed probability as the API expects it: a number when it reads as one, otherwise the text (so it fails validation). */
const asNumber = (value: string) => (value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : value);

/**
 * Create a pipeline (Sales §J, REQ-SAL-001): the name and the stages in board order, pre-filled with the template
 * (BR-SAL-022) and fully editable. Won and Lost probabilities are shown read-only at 100 % and 0 % (D64). Validation
 * runs with the API's own schema; the server's answer is final, and the dialog closes only after it confirms.
 */
export function CreatePipelineDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (pipeline: Pipeline) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [name, setName] = useState("");
  const [stages, setStages] = useState<DraftStage[]>(fromTemplate);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = usePipelineCommand(workspaceId, (body: Parameters<typeof pipelinesApi.create>[1]) => pipelinesApi.create(workspaceId, body));
  const idBase = useId();
  const busy = save.isPending;

  const reset = () => {
    setName("");
    setStages(fromTemplate());
    setErrors({});
    save.reset();
  };
  const close = (next: boolean) => {
    if (busy) return;
    onOpenChange(next);
    if (!next) reset();
  };
  const change = (key: number, patch: Partial<DraftStage>) =>
    setStages((current) =>
      current.map((stage) => {
        if (stage.key !== key) return stage;
        const next = { ...stage, ...patch };
        // Won and Lost carry their fixed probability; a stage changed back to Open starts from the typed value.
        const fixed = fixedProbability(next.category);
        if (fixed !== null) next.probability = String(fixed);
        else if (patch.category && fixedProbability(stage.category) !== null) next.probability = "50";
        return next;
      }),
    );
  const move = (index: number, by: -1 | 1) =>
    setStages((current) => {
      const next = [...current];
      const [stage] = next.splice(index, 1);
      if (stage) next.splice(index + by, 0, stage);
      return next;
    });

  const submit = () => {
    const parsed = createPipelineInput.safeParse({
      name,
      stages: stages.map((stage) => ({ name: stage.name, category: stage.category, probability: asNumber(stage.probability) })),
    });
    if (!parsed.success) {
      const found: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.length > 2 ? `stages.${String(issue.path[1])}.${String(issue.path[2])}` : String(issue.path[0] ?? "stages");
        found[key] ??= issue.message;
      }
      setErrors(found);
      return;
    }
    setErrors({});
    save.mutate(parsed.data, {
      onSuccess: (pipeline) => {
        onCreated(pipeline);
        close(false);
      },
      onError: (error) => {
        if (error instanceof ApiFailure && error.code === "DUPLICATE_NAME") setErrors({ name: "An active pipeline already has this name." });
      },
    });
  };

  const failure = save.error && !(save.error instanceof ApiFailure && save.error.code === "DUPLICATE_NAME") ? salesFailure(save.error) : null;
  const groupError = errors.stages;
  const legendId = `${idBase}-stages`;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent title="Create pipeline" className="w-[min(44rem,calc(100vw-2rem))]">
        <form
          noValidate
          className="grid min-w-0 gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FormField
            id={`${idBase}-name`}
            label="Pipeline name"
            required
            value={name}
            maxLength={400}
            disabled={busy}
            placeholder="For example, New business"
            onChange={(event) => setName(event.target.value)}
            hint="Unique among active pipelines."
            error={errors.name}
          />
          <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" aria-describedby={`${legendId}-hint`}>
            <legend className="label-required mb-1 p-0 text-sm font-semibold">Stages</legend>
            <p id={`${legendId}-hint`} className="m-0 text-sm text-ink-muted">
              In board order. {categoryMessage} Won is always 100 % and Lost 0 %.
            </p>
            <ol className="m-0 grid list-none gap-3 p-0">
              {stages.map((stage, index) => {
                const row = `${idBase}-stage-${stage.key}`;
                const nameError = errors[`stages.${index}.name`];
                const probabilityError = errors[`stages.${index}.probability`];
                const fixed = fixedProbability(stage.category) !== null;
                return (
                  <li key={stage.key} className="grid min-w-0 gap-1.5 rounded-control border border-border-subtle p-3 md:border-0 md:p-0">
                    <div className="flex min-w-0 flex-wrap items-start gap-2">
                      <div className="grid min-w-0 basis-full gap-1 md:flex-1 md:basis-0">
                        <label htmlFor={`${row}-name`} className="sr-only">
                          Stage {index + 1} name
                        </label>
                        <input
                          id={`${row}-name`}
                          className={controlClass}
                          value={stage.name}
                          maxLength={400}
                          required
                          disabled={busy}
                          aria-invalid={Boolean(nameError)}
                          aria-describedby={nameError ? `${row}-name-error` : undefined}
                          onChange={(event) => change(stage.key, { name: event.target.value })}
                        />
                      </div>
                      <div className="grid min-w-0 flex-1 gap-1 md:w-32 md:flex-none">
                        <label htmlFor={`${row}-category`} className="sr-only">
                          Stage {index + 1} kind
                        </label>
                        <select
                          id={`${row}-category`}
                          className={cn(controlClass, "cursor-pointer")}
                          value={stage.category}
                          disabled={busy}
                          onChange={(event) => change(stage.key, { category: event.target.value as StageCategory })}
                        >
                          {stageCategories.map((category) => (
                            <option key={category} value={category}>
                              {categoryLabel[category]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid w-24 min-w-0 gap-1">
                        <label htmlFor={`${row}-probability`} className="sr-only">
                          Stage {index + 1} win probability, percent
                        </label>
                        <div className="relative">
                          <input
                            id={`${row}-probability`}
                            className={cn(controlClass, "pr-8 tabular-nums", fixed && "text-ink-muted")}
                            inputMode="numeric"
                            value={stage.probability}
                            readOnly={fixed}
                            aria-readonly={fixed || undefined}
                            disabled={busy}
                            aria-invalid={Boolean(probabilityError)}
                            aria-describedby={probabilityError ? `${row}-probability-error` : undefined}
                            onChange={(event) => change(stage.key, { probability: event.target.value })}
                          />
                          <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ink-muted">
                            %
                          </span>
                        </div>
                      </div>
                      <div className="ml-auto flex gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={busy || index === 0}
                          aria-label={`Move ${stage.name || `stage ${index + 1}`} up`}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={busy || index === stages.length - 1}
                          aria-label={`Move ${stage.name || `stage ${index + 1}`} down`}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={busy || stages.length <= 1}
                          aria-label={`Remove ${stage.name || `stage ${index + 1}`}`}
                          onClick={() => setStages((current) => current.filter((s) => s.key !== stage.key))}
                        >
                          <X aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    {nameError && (
                      <span id={`${row}-name-error`} role="alert" className="text-sm text-danger">
                        {nameError}
                      </span>
                    )}
                    {probabilityError && (
                      <span id={`${row}-probability-error`} role="alert" className="text-sm text-danger">
                        {probabilityError}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
            {groupError && (
              <span role="alert" className="text-sm text-danger">
                {groupError}
              </span>
            )}
            <div>
              <Button
                size="sm"
                disabled={busy || stages.length >= pipelineLimits.stages}
                onClick={() =>
                  setStages((current) => [...current, { key: nextKey++, name: "", category: "OPEN", probability: "50" }])
                }
              >
                <Plus aria-hidden="true" />
                Add stage
              </Button>
            </div>
          </fieldset>
          {failure && <ErrorState message={failure.message} requestId={failure.requestId} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Creating…" : "Create pipeline"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
