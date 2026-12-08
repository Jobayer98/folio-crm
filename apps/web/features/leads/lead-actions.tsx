"use client";
import { disqualificationReason, isFinalLead, leadName } from "@folio/contracts/leads";
import { type RefObject, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ReassignDialog } from "../customers/public";
import { ApiFailure, failureMessage } from "../tenancy/public";
import { leadsApi, type Lead } from "./api";
import { LeadFormDialog } from "./lead-form";
import { useLeadCommand } from "./queries";

export type LeadAction = "edit" | "assign" | "disqualify" | "convert" | "archive" | "restore";

const failureOf = (error: unknown) =>
  error ? { message: failureMessage(error), requestId: error instanceof ApiFailure ? error.requestId : undefined } : null;

/**
 * What the caller's role may attempt on a lead it can see (Leads §I). Final leads offer only archive and restore
 * (BR-LEA-015). The server decides regardless (DESIGN.md principle 3).
 */
export function leadActions(permissions: readonly string[] | undefined, lead: Lead): LeadAction[] {
  if (!permissions) return [];
  const open = !isFinalLead(lead.status);
  const actions: LeadAction[] = [];
  if (open && permissions.includes("leads.update")) actions.push("edit");
  if (open && permissions.includes("leads.assign")) actions.push("assign");
  if (open && permissions.includes("leads.update")) actions.push("disqualify");
  // REQ-LEA-008, BR-LEA-013: only a Qualified lead converts; BR-LEA-021: an archived one is restored first.
  if (lead.status === "QUALIFIED" && !lead.archivedAt && permissions.includes("leads.convert")) actions.push("convert");
  if (permissions.includes("leads.archive")) actions.push(lead.archivedAt ? "restore" : "archive");
  return actions;
}

/**
 * The dialogs behind a lead's actions, shared by the list's row menu and the detail page. Each closes only after the
 * server confirms and reports the outcome through `onDone`; failures stay in the dialog with their reference.
 */
export function LeadActionDialogs({
  workspaceId,
  lead,
  action,
  onClose,
  onDone,
  returnFocusTo,
}: {
  workspaceId: string;
  lead: Lead | null;
  action: LeadAction | null;
  onClose: () => void;
  onDone: (message: string, lead?: Lead) => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const archive = useLeadCommand(workspaceId, async (target: Lead) => {
    await leadsApi.archive(workspaceId, target);
    return undefined;
  });
  const restore = useLeadCommand(workspaceId, (target: Lead) => leadsApi.restore(workspaceId, target));
  const assign = useLeadCommand(workspaceId, ({ target, owner }: { target: Lead; owner: string | null }) =>
    leadsApi.assign(workspaceId, target, owner),
  );
  useEffect(() => {
    if (action === null) {
      archive.reset();
      restore.reset();
    }
  }, [action, archive.reset, restore.reset]);

  if (!lead) return null;
  const name = leadName(lead);
  return (
    <>
      <LeadFormDialog
        workspaceId={workspaceId}
        lead={lead}
        open={action === "edit"}
        onOpenChange={(open) => !open && onClose()}
        onSaved={(saved) => onDone("Lead saved.", saved)}
      />
      <ReassignDialog<Lead>
        workspaceId={workspaceId}
        noun="lead"
        verb={lead.ownerMembershipId ? "Reassign" : "Assign"}
        name={name}
        ownerMembershipId={lead.ownerMembershipId}
        ownerName={lead.ownerName}
        open={action === "assign"}
        onClose={onClose}
        save={{
          mutate: (owner, options) => assign.mutate({ target: lead, owner }, options),
          reset: assign.reset,
          isPending: assign.isPending,
          error: assign.error,
        }}
        onDone={(saved) => onDone(lead.ownerMembershipId ? "Lead reassigned." : "Lead assigned.", saved)}
      />
      <DisqualifyDialog
        workspaceId={workspaceId}
        lead={lead}
        open={action === "disqualify"}
        onClose={onClose}
        onDone={(saved) => onDone("Lead disqualified.", saved)}
      />
      <ConfirmDialog
        open={action === "archive"}
        onOpenChange={(open) => !open && onClose()}
        title={`Archive ${name}?`}
        description="It will be hidden from the lead list. Its status and history are kept, and you can restore it later."
        confirmLabel="Archive lead"
        pendingLabel="Archiving…"
        pending={archive.isPending}
        error={failureOf(archive.error)}
        returnFocusTo={returnFocusTo}
        onConfirm={() => archive.mutate(lead, { onSuccess: () => onDone("Lead archived.") })}
      />
      <Dialog open={action === "restore"} onOpenChange={(open) => !open && !restore.isPending && onClose()}>
        <DialogContent title={`Restore ${name}?`} description="It will appear in the lead list again, with its status unchanged.">
          {restore.error !== null && (
            <ErrorState message={failureMessage(restore.error)} requestId={failureOf(restore.error)?.requestId} />
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={restore.isPending} autoFocus>
                Cancel
              </Button>
            </DialogClose>
            <Button
              variant="primary"
              disabled={restore.isPending}
              onClick={() => restore.mutate(lead, { onSuccess: (saved) => onDone("Lead restored.", saved) })}
            >
              {restore.isPending ? "Restoring…" : "Restore lead"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Disqualify with a required reason, 1–500 characters (BR-LEA-014, AC-LEA-009); final once confirmed (BR-LEA-015). */
function DisqualifyDialog({
  workspaceId,
  lead,
  open,
  onClose,
  onDone,
}: {
  workspaceId: string;
  lead: Lead;
  open: boolean;
  onClose: () => void;
  onDone: (lead: Lead) => void;
}) {
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const save = useLeadCommand(workspaceId, (text: string) => leadsApi.transition(workspaceId, lead, "DISQUALIFIED", text));
  const { reset } = save;
  useEffect(() => {
    if (open) {
      setReason("");
      setFieldError(undefined);
      reset();
    }
  }, [open, reset]);
  const length = Array.from(reason.trim()).length;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !save.isPending && onClose()}>
      <DialogContent
        role="alertdialog"
        title={`Disqualify ${leadName(lead)}?`}
        description="A disqualified lead can't be edited, reassigned or moved again. It can still be archived."
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            const checked = disqualificationReason.safeParse(reason);
            if (!checked.success) {
              setFieldError(checked.error.issues[0]?.message);
              return;
            }
            save.mutate(checked.data, { onSuccess: (saved) => saved && onDone(saved) });
          }}
        >
          {save.error !== null && (
            <ErrorState
              tone={save.error instanceof ApiFailure && save.error.status === 409 ? "warning" : "danger"}
              message={failureMessage(save.error)}
              requestId={failureOf(save.error)?.requestId}
            />
          )}
          <div className="grid gap-2">
            <label htmlFor="disqualify-reason" className="label-required text-sm font-semibold">
              Reason
            </label>
            <textarea
              id="disqualify-reason"
              rows={4}
              value={reason}
              disabled={save.isPending}
              aria-invalid={Boolean(fieldError)}
              aria-describedby={fieldError ? "disqualify-reason-error" : "disqualify-reason-hint"}
              onChange={(event) => {
                setReason(event.target.value);
                if (fieldError) setFieldError(undefined);
              }}
              className="min-h-24 w-full min-w-0 resize-y rounded-control border border-border bg-surface px-3 py-2 font-sans text-[length:inherit] text-ink hover:border-ink-muted aria-invalid:border-danger"
            />
            {fieldError ? (
              <span role="alert" id="disqualify-reason-error" className="text-sm text-danger">
                {fieldError}
              </span>
            ) : (
              <span id="disqualify-reason-hint" className="flex justify-between gap-3 text-sm text-ink-muted">
                <span>Tell your team why, so they can learn from it.</span>
                <span className={length > 500 ? "text-danger" : undefined}>{length} / 500</span>
              </span>
            )}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending} autoFocus>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="danger" disabled={save.isPending}>
              {save.isPending ? "Disqualifying…" : "Disqualify lead"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
