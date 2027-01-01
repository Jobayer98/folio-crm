"use client";
import { accessHoursText, accessScopeText, denySupportAccessInput } from "@folio/contracts/support";
import { type RefObject, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { failureMessage, failureReference, useWorkspaceId } from "../tenancy/public";
import { firstName } from "./access-parts";
import type { AccessStep, SupportAccess } from "./api";
import { useDecideAccess } from "./queries";

interface Props {
  access: SupportAccess;
  onClose: () => void;
  onDone: (message: string) => void;
  /** Set once the panel with the button is gone, for the focus. */
  returnFocusTo: RefObject<HTMLElement | null>;
}

/** Asks once more before one step is taken. A step that came too late says so here, over the list as it is now. */
export function AccessDialog({ step, ...props }: Props & { step: AccessStep }) {
  return step === "deny" ? <DenyDialog {...props} /> : <StepDialog step={step} {...props} />;
}

function StepDialog({ step, access, onClose, onDone, returnFocusTo }: Props & { step: "approve" | "end" }) {
  const decide = useDecideAccess(useWorkspaceId());
  const name = firstName(access);
  const hours = accessHoursText(access.hours);
  const text =
    step === "approve"
      ? {
          title: `Allow access for ${hours}?`,
          description: `${access.operatorName} can read: ${access.scopes.map((scope) => accessScopeText[scope].about).join("; ")}. Access ends by itself after ${hours}, and you can end it at any time.`,
          confirmLabel: "Approve",
          pendingLabel: "Approving…",
          done: `Access approved for ${hours}`,
        }
      : { title: "End access now?", description: `${name} can’t open anything from this moment.`, confirmLabel: "End access", pendingLabel: "Ending…", done: "Access ended" };
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={text.title}
      description={text.description}
      confirmLabel={text.confirmLabel}
      pendingLabel={text.pendingLabel}
      tone={step === "approve" ? "primary" : "danger"}
      pending={decide.isPending}
      error={decide.isError ? { message: failureMessage(decide.error), requestId: failureReference(decide.error) } : null}
      returnFocusTo={returnFocusTo}
      onConfirm={() => !decide.isPending && decide.mutate({ id: access.id, step }, { onSuccess: () => onDone(text.done) })}
    />
  );
}

function DenyDialog({ access, onClose, onDone, returnFocusTo }: Props) {
  const decide = useDecideAccess(useWorkspaceId());
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string>();
  const name = firstName(access);
  const submit = () => {
    if (decide.isPending) return;
    const parsed = denySupportAccessInput.safeParse({ note });
    setProblem(parsed.error?.issues[0]?.message);
    if (!parsed.success) return document.getElementById("deny-note")?.focus();
    decide.mutate({ id: access.id, step: "deny", ...parsed.data }, { onSuccess: () => onDone("Request denied") });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !decide.isPending && onClose()}>
      <DialogContent
        title="Deny the request?"
        description={`${name} gets no access and is told that you said no.`}
        unsaved={note.trim() !== ""}
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form
          noValidate
          className="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {decide.isError && <ErrorState message={failureMessage(decide.error)} requestId={failureReference(decide.error)} />}
          <FormField id="deny-note" label={`Tell ${name} why (optional)`} value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} error={problem} readOnly={decide.isPending} autoComplete="off" />
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={decide.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="danger" pending={decide.isPending} pendingLabel="Denying…">
              Deny
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
