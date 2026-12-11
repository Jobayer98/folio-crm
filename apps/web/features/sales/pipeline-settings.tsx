"use client";
import { fixedProbability, pipelineLimits, salesFieldRules, stageCategories, updatePipelineInput } from "@folio/contracts/sales";
import { ArrowDown, ArrowUp, Ellipsis, KanbanSquare, Plus } from "lucide-react";
import { type RefObject, useCallback, useId, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { PageHeader } from "../../components/shared/page-header";
import { SelectField } from "../../components/shared/select-field";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { ApiFailure, useMembership, useWorkspaceId } from "../tenancy/public";
import { pipelinesApi, type Pipeline, type Stage, type StageCategory } from "./api";
import { categoryLabel, categoryTone, salesFailure } from "./labels";
import { CreatePipelineDialog } from "./pipeline-form";
import { usePipelineCommand, usePipelines } from "./queries";
import { BadgeSkeleton, ButtonSkeleton, FieldSkeleton, MenuSkeleton, TextSkeleton, shortWidthAt, times } from "../../components/shared/skeletons";

/**
 * Settings → Pipelines. Every member reads the pipelines; Owner and Admin (`pipelines.manage`) create, rename, archive
 * and restore pipelines and add, edit, reorder, archive and restore stages. Nothing is deleted (BR-SAL-026): the stage
 * editor offers "Archive", never "Delete". Reordering uses move up and move down buttons, which work by keyboard and
 * touch alike.
 */
export function PipelineSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const canManage = Boolean(membership.data?.permissions.includes("pipelines.manage"));
  const pipelines = usePipelines(workspaceId, true);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const active = pipelines.data?.filter((p) => !p.archivedAt) ?? [];
  const archived = pipelines.data?.filter((p) => p.archivedAt) ?? [];
  const atLimit = active.length >= pipelineLimits.pipelines;
  const failure = salesFailure(pipelines.error);

  return (
    <div className="grid min-w-0 gap-8">
      <PageHeader level={2}
        title="Pipelines"
        description="Your sales stages and their win probabilities. Deals move through the stages from left to right."
        actions={
          canManage && active.length > 0 ? (
            <Button variant="primary" disabled={atLimit} onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              Create pipeline
            </Button>
          ) : undefined
        }
      />
      {failure ? (
        <ErrorState message={failure.message} requestId={failure.requestId} onRetry={() => void pipelines.refetch()} />
      ) : !pipelines.data || !membership.data ? (
        <div className="grid gap-4" aria-busy="true">
          <LoadingStatus label="Loading pipelines" />
          <PipelinesSkeleton />
        </div>
      ) : (
        <>
          {active.length === 0 ? (
            <NoPipeline canManage={canManage} onCreate={() => setCreating(true)} />
          ) : (
            <div className="grid gap-6">
              {atLimit && canManage && (
                <p className="m-0 text-sm text-ink-muted">
                  This workspace has the maximum of {pipelineLimits.pipelines} active pipelines. Archive one to create another.
                </p>
              )}
              {active.map((pipeline) => (
                <PipelineCard key={pipeline.id} pipeline={pipeline} canManage={canManage} onDone={setToast} />
              ))}
            </div>
          )}
          {archived.length > 0 && (
            <section aria-labelledby="archived-pipelines" className="grid gap-3">
              <h2 id="archived-pipelines" className="m-0 text-base font-semibold">
                Archived pipelines
              </h2>
              <ul className="m-0 grid list-none gap-0 divide-y divide-border-subtle rounded-surface border border-border-subtle bg-surface p-0">
                {archived.map((pipeline) => (
                  <ArchivedPipeline key={pipeline.id} pipeline={pipeline} canManage={canManage} onDone={setToast} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {canManage && (
        <CreatePipelineDialog
          open={creating}
          onOpenChange={setCreating}
          onCreated={(pipeline) => setToast(`Pipeline “${pipeline.name}” created.`)}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

/** The empty state: Owners and Admins create the pipeline; everyone else is told whom to ask. */
export function NoPipeline({ canManage, onCreate }: { canManage: boolean; onCreate: () => void }) {
  return (
    <div className="grid justify-items-center gap-3 rounded-surface border border-border-subtle bg-surface px-6 py-12 text-center">
      <KanbanSquare className="size-8 text-ink-subtle" aria-hidden="true" />
      <h2 className="m-0 text-base font-semibold">{canManage ? "Create your pipeline" : "No pipeline yet"}</h2>
      <p className="m-0 max-w-md text-sm text-ink-muted">
        {canManage
          ? "Start from the suggested stages (New, Qualified, Proposal, Negotiation, Won and Lost) and change them to match how you sell."
          : "Ask an Owner or Admin to set one up."}
      </p>
      {canManage && (
        <Button variant="primary" onClick={onCreate}>
          <Plus aria-hidden="true" />
          Create your pipeline
        </Button>
      )}
    </div>
  );
}

function PipelineCard({ pipeline, canManage, onDone }: { pipeline: Pipeline; canManage: boolean; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const [dialog, setDialog] = useState<"rename" | "archive" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const move = usePipelineCommand(workspaceId, (input: { stage: Stage; position: number }) =>
    pipelinesApi.updateStage(workspaceId, pipeline, input.stage.id, { position: input.position }),
  );
  const restoreStage = usePipelineCommand(workspaceId, (stage: Stage) => pipelinesApi.restoreStage(workspaceId, pipeline, stage.id));
  // The card leaves the list once the pipeline is archived, so the confirmation is part of the command itself: a
  // component's own mutate callbacks are dropped when it unmounts.
  const archive = usePipelineCommand(workspaceId, async () => {
    await pipelinesApi.archive(workspaceId, pipeline);
    onDone(`Pipeline “${pipeline.name}” archived.`);
  });
  const stages = pipeline.stages.filter((s) => !s.archivedAt);
  const archivedStages = pipeline.stages.filter((s) => s.archivedAt);
  const headingId = `pipeline-${pipeline.id}`;
  const failure = salesFailure(move.error ?? restoreStage.error);
  const busy = move.isPending || restoreStage.isPending;

  return (
    <section aria-labelledby={headingId} className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <header className="flex items-start gap-3 border-b border-border-subtle px-4 py-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id={headingId} className="m-0 text-base font-semibold [overflow-wrap:anywhere]">
            {pipeline.name}
          </h2>
          <p className="m-0 text-xs text-ink-muted">{stages.length === 1 ? "1 stage" : `${stages.length} stages`}</p>
        </div>
        {canManage && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for pipeline ${pipeline.name}`}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setDialog("rename")}>Rename…</DropdownMenuItem>
              <DropdownMenuItem className="text-danger" onSelect={() => setDialog("archive")}>
                Archive…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>
      <ol className="m-0 list-none divide-y divide-border-subtle p-0" aria-label={`Stages of ${pipeline.name}`}>
        {stages.map((stage, index) => (
          <StageRow
            key={stage.id}
            pipeline={pipeline}
            stage={stage}
            index={index}
            count={stages.length}
            canManage={canManage}
            busy={busy}
            onMove={(position) => move.mutate({ stage, position }, { onSuccess: () => onDone(`${stage.name} moved to position ${position}.`) })}
            onDone={onDone}
          />
        ))}
      </ol>
      {failure && (
        <div className="px-4 pb-3">
          <ErrorState tone="warning" message={failure.message} requestId={failure.requestId} />
        </div>
      )}
      {archivedStages.length > 0 && (
        <details className="border-t border-border-subtle px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-ink-muted">
            Archived stages ({archivedStages.length})
          </summary>
          <ul className="m-0 mt-2 grid list-none gap-2 p-0">
            {archivedStages.map((stage) => (
              <li key={stage.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">{stage.name}</span>
                <Badge tone={categoryTone[stage.category]}>{categoryLabel[stage.category]}</Badge>
                <Badge>Archived</Badge>
                {canManage && (
                  <Button
                    size="sm"
                    disabled={busy}
                    pending={restoreStage.isPending && restoreStage.variables?.id === stage.id}
                    pendingLabel="Restoring…"
                    onClick={() => restoreStage.mutate(stage, { onSuccess: () => onDone(`Stage “${stage.name}” restored as the last column.`) })}
                  >
                    Restore
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {canManage && <AddStageForm pipeline={pipeline} count={stages.length} onDone={onDone} />}
      {dialog === "rename" && (
        <PipelineNameDialog pipeline={pipeline} returnFocusTo={trigger} onClose={() => setDialog(null)} onDone={onDone} />
      )}
      <ConfirmDialog
        open={dialog === "archive"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Archive ${pipeline.name}?`}
        description="The pipeline leaves the board and its stages keep their settings. Nothing is deleted, and you can restore it at any time."
        confirmLabel="Archive pipeline"
        pendingLabel="Archiving…"
        pending={archive.isPending}
        error={salesFailure(archive.error)}
        returnFocusTo={trigger}
        onConfirm={() =>
          archive.mutate(undefined, { onSuccess: () => setDialog(null) })
        }
      />
    </section>
  );
}

function StageRow({
  pipeline,
  stage,
  index,
  count,
  canManage,
  busy,
  onMove,
  onDone,
}: {
  pipeline: Pipeline;
  stage: Stage;
  index: number;
  count: number;
  canManage: boolean;
  busy: boolean;
  onMove: (position: number) => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [dialog, setDialog] = useState<"edit" | "archive" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // The row leaves the list once archived; confirm inside the command (see PipelineCard).
  const archive = usePipelineCommand(workspaceId, async () => {
    await pipelinesApi.archiveStage(workspaceId, pipeline, stage.id);
    onDone(`Stage “${stage.name}” archived.`);
  });
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
      <span className="w-6 text-sm text-ink-subtle tabular-nums" aria-hidden="true">
        {index + 1}
      </span>
      <span className="min-w-0 flex-1 basis-32 font-medium [overflow-wrap:anywhere]">
        <span className="sr-only">Position {index + 1}: </span>
        {stage.name}
      </span>
      <Badge tone={categoryTone[stage.category]}>{categoryLabel[stage.category]}</Badge>
      <span className="w-20 text-right text-sm text-ink-muted tabular-nums">
        <span className="sr-only">Win probability </span>
        {stage.probability} %
      </span>
      {canManage && (
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-9"
            disabled={busy || index === 0}
            aria-label={`Move ${stage.name} up`}
            onClick={() => onMove(index)}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-9"
            disabled={busy || index === count - 1}
            aria-label={`Move ${stage.name} down`}
            onClick={() => onMove(index + 2)}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for stage ${stage.name}`}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setDialog("edit")}>Edit…</DropdownMenuItem>
              <DropdownMenuItem className="text-danger" onSelect={() => setDialog("archive")}>
                Archive stage…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {dialog === "edit" && (
        <StageDialog pipeline={pipeline} stage={stage} returnFocusTo={trigger} onClose={() => setDialog(null)} onDone={onDone} />
      )}
      <ConfirmDialog
        open={dialog === "archive"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Archive ${stage.name}?`}
        description="The stage leaves the board. Deals and their history keep it, shown as archived. Nothing is deleted, and you can restore it later."
        confirmLabel="Archive stage"
        pendingLabel="Archiving…"
        pending={archive.isPending}
        error={salesFailure(archive.error)}
        returnFocusTo={trigger}
        onConfirm={() =>
          archive.mutate(undefined, { onSuccess: () => setDialog(null) })
        }
      />
    </li>
  );
}

function AddStageForm({ pipeline, count, onDone }: { pipeline: Pipeline; count: number; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const id = useId();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<StageCategory>("OPEN");
  const [probability, setProbability] = useState("50");
  const [errors, setErrors] = useState<{ name?: string | undefined; probability?: string | undefined }>({});
  const add = usePipelineCommand(workspaceId, (body: { name: string; category: StageCategory; probability: number }) =>
    pipelinesApi.createStage(workspaceId, pipeline, body),
  );
  const fixed = fixedProbability(category);
  const full = count >= pipelineLimits.stages;
  const failure = salesFailure(add.error);
  return (
    <form
      noValidate
      className="grid gap-3 border-t border-border-subtle bg-surface-subtle px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        const parsedName = salesFieldRules.stageName.safeParse(name);
        const value = fixed ?? (probability.trim() === "" ? Number.NaN : Number(probability));
        const parsedProbability = salesFieldRules.probability.safeParse(value);
        setErrors({
          name: parsedName.success ? undefined : parsedName.error.issues[0]?.message,
          probability: parsedProbability.success ? undefined : parsedProbability.error.issues[0]?.message,
        });
        if (!parsedName.success || !parsedProbability.success) return;
        add.mutate(
          { name: parsedName.data, category, probability: parsedProbability.data },
          {
            onSuccess: () => {
              onDone(`Stage “${parsedName.data}” added.`);
              setName("");
              setCategory("OPEN");
              setProbability("50");
            },
          },
        );
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-48">
        <FormField
          id={`${id}-name`}
          label="New stage"
          required
          value={name}
          maxLength={400}
          disabled={add.isPending || full}
          placeholder={full ? `At most ${pipelineLimits.stages} active stages` : "Stage name"}
          onChange={(event) => setName(event.target.value)}
          error={errors.name}
        />
        </div>
        <SelectField
          id={`${id}-category`}
          label="Kind"
          className="w-32"
          value={category}
          disabled={add.isPending || full}
          options={stageCategories.map((c) => ({ value: c, label: categoryLabel[c] }))}
          onValueChange={(value) => setCategory(value as StageCategory)}
        />
        <div className="w-24">
        <FormField
          id={`${id}-probability`}
          label="Win %"
          required
          inputMode="numeric"
          value={fixed === null ? probability : String(fixed)}
          readOnly={fixed !== null}
          disabled={add.isPending || full}
          onChange={(event) => setProbability(event.target.value)}
          error={errors.probability}
        />
        </div>
        <Button type="submit" pending={add.isPending} pendingLabel="Adding…" disabled={full}>
          Add stage
        </Button>
      </div>
      <p className="m-0 text-xs text-ink-muted">New stages are added as the last column. Won is always 100 % and Lost 0 %.</p>
      {failure && <ErrorState tone="warning" message={failure.message} requestId={failure.requestId} />}
    </form>
  );
}

function ArchivedPipeline({ pipeline, canManage, onDone }: { pipeline: Pipeline; canManage: boolean; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  // The row leaves the archived list once restored; confirm inside the command (see PipelineCard).
  const restore = usePipelineCommand(workspaceId, async () => {
    const restored = await pipelinesApi.restore(workspaceId, pipeline);
    onDone(`Pipeline “${pipeline.name}” restored.`);
    return restored;
  });
  const failure = salesFailure(restore.error);
  return (
    <li className="grid gap-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 flex-1 basis-40 font-medium [overflow-wrap:anywhere]">{pipeline.name}</span>
        <Badge>Archived</Badge>
        {canManage && (
          <Button size="sm" pending={restore.isPending} pendingLabel="Restoring…" onClick={() => restore.mutate()}>
            Restore
          </Button>
        )}
      </div>
      {failure && <ErrorState tone="warning" message={failure.message} requestId={failure.requestId} />}
    </li>
  );
}

function PipelineNameDialog({
  pipeline,
  returnFocusTo,
  onClose,
  onDone,
}: {
  pipeline: Pipeline;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [name, setName] = useState(pipeline.name);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const save = usePipelineCommand(workspaceId, (value: string) => pipelinesApi.rename(workspaceId, pipeline, value));
  const duplicate = save.error instanceof ApiFailure && save.error.code === "DUPLICATE_NAME";
  const failure = duplicate ? null : salesFailure(save.error);
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title="Rename pipeline"
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = updatePipelineInput.safeParse({ expectedVersion: pipeline.version, name });
            if (!parsed.success) {
              setFieldError(parsed.error.issues[0]?.message);
              return;
            }
            setFieldError(undefined);
            save.mutate(parsed.data.name, {
              onSuccess: (renamed) => {
                onDone(`Pipeline renamed to “${renamed.name}”.`);
                onClose();
              },
            });
          }}
        >
          <FormField
            id="pipeline-name"
            label="Pipeline name"
            required
            value={name}
            maxLength={400}
            disabled={save.isPending}
            onChange={(event) => setName(event.target.value)}
            hint="Unique among active pipelines."
            error={fieldError ?? (duplicate ? "An active pipeline already has this name." : undefined)}
          />
          {failure && <ErrorState message={failure.message} requestId={failure.requestId} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save name
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Edit a stage's name and, for Open stages, its win probability; Won and Lost show theirs read-only (BR-SAL-010). */
function StageDialog({
  pipeline,
  stage,
  returnFocusTo,
  onClose,
  onDone,
}: {
  pipeline: Pipeline;
  stage: Stage;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [name, setName] = useState(stage.name);
  const [probability, setProbability] = useState(String(stage.probability));
  const [errors, setErrors] = useState<{ name?: string | undefined; probability?: string | undefined }>({});
  const fixed = fixedProbability(stage.category);
  const save = usePipelineCommand(workspaceId, (body: { name?: string; probability?: number }) =>
    pipelinesApi.updateStage(workspaceId, pipeline, stage.id, body),
  );
  const duplicate = save.error instanceof ApiFailure && save.error.code === "DUPLICATE_NAME";
  const failure = duplicate ? null : salesFailure(save.error);
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={`Edit ${stage.name}`}
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            const parsedName = salesFieldRules.stageName.safeParse(name);
            const parsedProbability =
              fixed === null ? salesFieldRules.probability.safeParse(probability.trim() === "" ? Number.NaN : Number(probability)) : null;
            setErrors({
              name: parsedName.success ? undefined : parsedName.error.issues[0]?.message,
              probability: parsedProbability && !parsedProbability.success ? parsedProbability.error.issues[0]?.message : undefined,
            });
            if (!parsedName.success || (parsedProbability && !parsedProbability.success)) return;
            const body: { name?: string; probability?: number } = {};
            if (parsedName.data !== stage.name) body.name = parsedName.data;
            if (parsedProbability?.success && parsedProbability.data !== stage.probability) body.probability = parsedProbability.data;
            if (Object.keys(body).length === 0) {
              onClose();
              return;
            }
            save.mutate(body, {
              onSuccess: () => {
                onDone(`Stage “${parsedName.data}” saved.`);
                onClose();
              },
            });
          }}
        >
          <FormField
            id="stage-name"
            label="Stage name"
            required
            value={name}
            maxLength={400}
            disabled={save.isPending}
            onChange={(event) => setName(event.target.value)}
            hint="Unique among this pipeline's active stages."
            error={errors.name ?? (duplicate ? "An active stage of this pipeline already has this name." : undefined)}
          />
          <FormField
            id="stage-probability"
            label="Win probability (%)"
            required
            inputMode="numeric"
            value={fixed === null ? probability : String(fixed)}
            readOnly={fixed !== null}
            disabled={save.isPending}
            onChange={(event) => setProbability(event.target.value)}
            hint={
              fixed === null
                ? "A whole number from 0 to 100. Changing it affects current forecasts only."
                : `${categoryLabel[stage.category]} stages always have ${fixed} %.`
            }
            error={errors.probability}
          />
          {failure && <ErrorState message={failure.message} requestId={failure.requestId} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save stage
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One pipeline card: its name, the stages in order with their kind and probability, and the "New stage" row. */
export function PipelinesSkeleton() {
  return (
    <div aria-hidden="true" className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <div className="flex items-start gap-3 border-b border-border-subtle px-4 py-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <TextSkeleton line="h-6" className="w-36" />
          <TextSkeleton line="h-4" className="w-16" />
        </div>
        <MenuSkeleton className="size-9" />
      </div>
      <div className="grid divide-y divide-border-subtle">
        {times(5).map((stage) => (
          <div key={stage} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
            <span className="w-6 text-sm text-ink-subtle tabular-nums">{stage + 1}</span>
            <div className="min-w-0 flex-1 basis-32">
              <TextSkeleton className={shortWidthAt(stage)} />
            </div>
            <BadgeSkeleton />
            <div className="w-20">
              <TextSkeleton className="ml-auto w-10" />
            </div>
            <div className="flex gap-1">
              <span className="grid size-9 place-items-center text-border">
                <ArrowUp className="size-4" />
              </span>
              <span className="grid size-9 place-items-center text-border">
                <ArrowDown className="size-4" />
              </span>
              <MenuSkeleton className="size-9" />
            </div>
          </div>
        ))}
      </div>
      <div className="grid gap-3 border-t border-border-subtle bg-surface-subtle px-4 py-3">
        <div className="flex flex-wrap items-end gap-2">
          <FieldSkeleton label="New stage" required className="min-w-0 flex-1 basis-48" />
          <FieldSkeleton label="Kind" kind="select" className="w-32" />
          <FieldSkeleton label="Win %" required className="w-24" />
          <ButtonSkeleton className="w-28" />
        </div>
        <TextSkeleton line="h-4" className="w-96" />
      </div>
    </div>
  );
}
