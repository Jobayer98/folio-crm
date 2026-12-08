"use client";
import { closeFieldRules } from "@folio/contracts/sales";
import { useRef, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure } from "../tenancy/public";
import { dealsApi, type Deal, type MoveDealBody, type Pipeline } from "./api";

/** What the dialog needs of a deal: the detail's deal or a board card. */
export type StageDeal = Pick<Deal, "id" | "title" | "amount" | "version" | "closedAt"> & {
  archivedAt?: string | null;
  stage: { id: string; name: string };
};
import { dealFailure, formatMoney } from "./labels";
import { useDealCommand } from "./queries";

export type StageMode = "move" | "close" | "reopen";
type Field = "targetStageId" | "closingAmount" | "lostReason";
type Errors = Partial<Record<Field, string>>;
type Request = { mode: "reopen"; targetStageId: string } | { mode: "move" | "close"; body: MoveDealBody };

const titles: Record<StageMode, string> = { move: "Move deal", close: "Close deal", reopen: "Reopen deal" };
const legends: Record<StageMode, string> = { move: "Move to", close: "Outcome", reopen: "Reopen into" };
const actions: Record<StageMode, [idle: string, pending: string]> = {
  move: ["Move deal", "Moving…"],
  close: ["Close deal", "Closing…"],
  reopen: ["Reopen deal", "Reopening…"],
};
/** Errors the server explains per field; every other refusal is shown above the form. */
const fieldCodes = new Set(["INVALID_INPUT", "LOST_REASON_REQUIRED"]);

/**
 * Moving, closing and reopening a deal (Sales §J, WF-13, WF-14; M05-C04). Never optimistic: the deal changes only when
 * the server accepts it (ui-ux interaction rules). The stages offered are the active stages of the deal's pipeline: other
 * Open stages to move to, Won and Lost stages to close in (closing amount pre-filled, loss reason required for Lost,
 * BR-SAL-016), Open stages to reopen into. The server rechecks every rule; its field errors land on the fields, and a
 * conflict shows the latest deal (the command refetches it).
 */
export function StageDialog({
  deal,
  pipeline,
  stagesFailed,
  currency,
  workspaceId,
  mode,
  initialStageId,
  onClose,
  onDone,
}: {
  deal: StageDeal;
  pipeline: Pipeline | undefined;
  /** Set when the pipelines could not be loaded: a retry. */
  stagesFailed: (() => void) | null;
  currency: string;
  workspaceId: string;
  mode: StageMode | null;
  /** A stage to start with, such as the Won or Lost stage a card was dropped on. */
  initialStageId?: string | undefined;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const save = useDealCommand(workspaceId, (request: Request) =>
    request.mode === "reopen" ? dealsApi.reopen(workspaceId, deal, request.targetStageId) : dealsApi.move(workspaceId, deal, request.body),
  );
  const close = () => {
    if (save.isPending) return;
    save.reset();
    onClose();
  };
  return (
    <Dialog open={mode !== null} onOpenChange={(next) => !next && close()}>
      {mode !== null && (
        <DialogContent title={titles[mode]} description={describe(mode, deal)}>
          {/* Mounted on every open, so each opening starts from the deal as it is now. */}
          <StageForm
            mode={mode}
            deal={deal}
            pipeline={pipeline}
            stagesFailed={stagesFailed}
            currency={currency}
            initialStageId={initialStageId}
            pending={save.isPending}
            error={save.error}
            onSubmit={(request, message) => save.mutate(request, { onSuccess: () => {
              save.reset();
              onDone(message);
            } })}
          />
        </DialogContent>
      )}
    </Dialog>
  );
}

function describe(mode: StageMode, deal: StageDeal) {
  if (mode === "close") return `${deal.title}: record the outcome and the amount it closed at.`;
  if (mode === "reopen") return `${deal.title} returns to the pipeline. Its closing amount and loss reason are cleared; its history keeps them.`;
  return `${deal.title} is in ${deal.stage.name}.`;
}

function StageForm({
  mode,
  deal,
  pipeline,
  stagesFailed,
  currency,
  initialStageId,
  pending,
  error,
  onSubmit,
}: {
  mode: StageMode;
  deal: StageDeal;
  pipeline: Pipeline | undefined;
  stagesFailed: (() => void) | null;
  currency: string;
  initialStageId: string | undefined;
  pending: boolean;
  error: unknown;
  onSubmit: (request: Request, message: string) => void;
}) {
  const active = (pipeline?.stages ?? []).filter((stage) => stage.archivedAt === null);
  // After a conflict the deal is refetched; if it is no longer in a state this dialog applies to, only the explanation
  // stays, so a second click cannot repeat a refused command.
  const fits = !deal.archivedAt && (mode === "reopen" ? deal.closedAt !== null : deal.closedAt === null);
  const options = !fits
    ? []
    : mode === "close"
      ? active.filter((stage) => stage.category !== "OPEN")
      : active.filter((stage) => stage.category === "OPEN" && stage.id !== deal.stage.id);
  const [targetStageId, setTarget] = useState(() =>
    options.some((stage) => stage.id === initialStageId) ? (initialStageId ?? "") : options.length === 1 ? (options[0]?.id ?? "") : "",
  );
  const [closingAmount, setClosingAmount] = useState(deal.amount);
  const [lostReason, setLostReason] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const target = options.find((stage) => stage.id === targetStageId);
  const lost = target?.category === "LOST";

  const failure = error instanceof ApiFailure ? error : null;
  const onFields = failure !== null && fieldCodes.has(failure.code) && Object.keys(failure.details).length > 0;
  const shown: Errors = { ...(onFields ? (failure.details as Errors) : {}), ...errors };
  const problem = onFields ? null : dealFailure(error);
  const reasonLength = Array.from(lostReason.trim()).length;
  const clear = (field: Field) => setErrors((current) => ({ ...current, [field]: undefined }));

  const submit = () => {
    const next: Errors = {};
    if (!target) next.targetStageId = mode === "close" ? "Choose Won or Lost." : "Choose a stage.";
    if (mode === "close") {
      const amount = closeFieldRules.closingAmount.safeParse(closingAmount);
      if (!amount.success) next.closingAmount = amount.error.issues[0]?.message ?? "Check the amount.";
      if (lost) {
        const reason = closeFieldRules.lostReason.safeParse(lostReason);
        if (!reason.success) next.lostReason = reason.error.issues[0]?.message ?? "Enter a reason.";
      }
    }
    setErrors(next);
    if (next.targetStageId) return document.getElementById(`stage-target-${options[0]?.id ?? ""}`)?.focus();
    if (next.closingAmount) return document.getElementById("stage-closing-amount")?.focus();
    if (next.lostReason) return reasonRef.current?.focus();
    if (!target) return;
    if (mode === "reopen") return onSubmit({ mode, targetStageId: target.id }, `Deal reopened in ${target.name}.`);
    if (mode === "move") return onSubmit({ mode, body: { targetStageId: target.id } }, `Deal moved to ${target.name}.`);
    onSubmit(
      { mode, body: { targetStageId: target.id, closingAmount: closingAmount.trim(), ...(lost ? { lostReason } : {}) } },
      lost ? "Deal closed as lost." : "Deal closed as won.",
    );
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {problem && <ErrorState tone={problem.stale ? "warning" : "danger"} message={problem.message} requestId={problem.requestId} />}
      {!fits ? (
        problem ? null : (
          <p className="m-0 text-sm text-ink-muted">This deal changed. Close this dialog to see it as it is now.</p>
        )
      ) : stagesFailed ? (
        <ErrorState message="The stages could not be loaded." onRetry={stagesFailed} />
      ) : options.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">
          {!pipeline
            ? "This deal's pipeline is archived. Ask an Owner or Admin to restore it first."
            : mode === "close"
              ? "This pipeline has no active Won or Lost stage. Ask an Owner or Admin to restore one."
              : "This pipeline has no other active Open stage. Ask an Owner or Admin to add one."}
        </p>
      ) : (
        <fieldset disabled={pending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
          <div className="grid gap-2">
            <RadioGroupField
              name="stage-target"
              legend={legends[mode]}
              required
              value={targetStageId}
              options={options.map((stage) => ({
                value: stage.id,
                label: stage.name,
                description:
                  stage.category === "WON"
                    ? "Closes the deal as won."
                    : stage.category === "LOST"
                      ? "Closes the deal as lost. A reason is required."
                      : `${stage.probability} % win probability`,
              }))}
              onChange={(value) => {
                setTarget(value);
                clear("targetStageId");
              }}
            />
            {shown.targetStageId && (
              <span role="alert" className="text-sm text-danger">
                {shown.targetStageId}
              </span>
            )}
          </div>
          {mode === "close" && (
            <FormField
              id="stage-closing-amount"
              label={`Closing amount (${currency})`}
              required
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              maxLength={19}
              value={closingAmount}
              hint={`The deal amount is ${formatMoney(deal.amount, currency)}. Change it if the deal closed at another amount.`}
              onChange={(event) => {
                setClosingAmount(event.target.value);
                clear("closingAmount");
              }}
              error={shown.closingAmount}
            />
          )}
          {lost && (
            <div className="grid gap-2">
              <label htmlFor="stage-lost-reason" className="label-required text-sm font-semibold">
                Loss reason
              </label>
              <textarea
                id="stage-lost-reason"
                ref={reasonRef}
                rows={4}
                value={lostReason}
                aria-invalid={Boolean(shown.lostReason)}
                aria-describedby={shown.lostReason ? "stage-lost-reason-error" : "stage-lost-reason-hint"}
                onChange={(event) => {
                  setLostReason(event.target.value);
                  clear("lostReason");
                }}
                className="min-h-24 w-full min-w-0 resize-y rounded-control border border-border bg-surface px-3 py-2 font-sans text-[length:inherit] text-ink hover:border-ink-muted aria-invalid:border-danger"
              />
              {shown.lostReason ? (
                <span role="alert" id="stage-lost-reason-error" className="text-sm text-danger">
                  {shown.lostReason}
                </span>
              ) : (
                <span id="stage-lost-reason-hint" className="flex justify-between gap-3 text-sm text-ink-muted">
                  <span>Say why, so the team learns from it.</span>
                  <span className={reasonLength > 500 ? "shrink-0 whitespace-nowrap text-danger" : "shrink-0 whitespace-nowrap"}>{reasonLength} / 500</span>
                </span>
              )}
            </div>
          )}
        </fieldset>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button disabled={pending}>{options.length > 0 ? "Cancel" : "Back to deal"}</Button>
        </DialogClose>
        {options.length > 0 && (
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? actions[mode][1] : actions[mode][0]}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}
