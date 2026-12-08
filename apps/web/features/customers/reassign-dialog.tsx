"use client";
import { useEffect, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, failureMessage } from "../tenancy/public";
import { useOwnerOptions } from "./owners";

const UNASSIGNED = "unassigned";

/** The command behind the dialog: a react-query mutation taking the new owner (null unassigns). */
export interface ReassignCommand<T> {
  mutate: (owner: string | null, options: { onSuccess: (saved: T | undefined) => void }) => void;
  reset: () => void;
  isPending: boolean;
  error: unknown;
}

/**
 * Reassign a company, contact, lead or deal (REQ-CUS-004, BR-SAL-021). Offers only owners the caller may choose; never
 * the caller for an unassigned record. Failures, such as a member who left the caller's scope (AC-CUS-016), show in place.
 */
export function ReassignDialog<T>({
  workspaceId,
  noun,
  name,
  ownerMembershipId,
  ownerName,
  open,
  onClose,
  save,
  onDone,
  verb = "Reassign",
}: {
  workspaceId: string;
  noun: "company" | "contact" | "lead" | "deal";
  name: string;
  ownerMembershipId: string | null;
  ownerName: string | null;
  open: boolean;
  onClose: () => void;
  save: ReassignCommand<T>;
  onDone: (saved: T) => void;
  /** "Assign" for a record that has no owner yet (Leads wireframe C03); "Reassign" otherwise. */
  verb?: "Assign" | "Reassign";
}) {
  const owners = useOwnerOptions(workspaceId);
  const [owner, setOwner] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const { reset } = save;
  useEffect(() => {
    if (open) {
      setOwner("");
      setFieldError(undefined);
      reset();
    }
  }, [open, reset]);

  const unassigned = ownerMembershipId === null;
  const options = [
    ...owners.options.filter((o) => o.value !== ownerMembershipId && !(unassigned && o.value === owners.me?.membershipId)),
    ...(owners.canUnassign && !unassigned ? [{ value: UNASSIGNED, label: "Unassigned" }] : []),
  ];
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !save.isPending && onClose()}>
      <DialogContent title={`${verb} ${name}`} description={`Current owner: ${ownerName ?? "Unassigned"}`}>
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!owner) {
              setFieldError("Choose the new owner.");
              return;
            }
            save.mutate(owner === UNASSIGNED ? null : owner, { onSuccess: (saved) => saved && onDone(saved) });
          }}
        >
          {save.error !== null && save.error !== undefined && (
            <ErrorState
              tone={save.error instanceof ApiFailure && save.error.status === 409 ? "warning" : "danger"}
              message={failureMessage(save.error)}
              requestId={save.error instanceof ApiFailure ? save.error.requestId : undefined}
            />
          )}
          <ComboboxField
            id="reassign-owner"
            label="New owner"
            required
            placeholder="Choose a member"
            searchPlaceholder="Search members"
            emptyText="No member matches."
            options={options}
            value={owner}
            onChange={(next) => {
              setOwner(next);
              setFieldError(undefined);
            }}
            disabled={save.isPending || !owners.ready}
            hint={
              unassigned
                ? `You can't assign an unassigned ${noun} to yourself. Choose another member.`
                : owners.me?.role === "MANAGER"
                  ? "Members of the teams you manage."
                  : undefined
            }
            error={fieldError}
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={save.isPending}>
              {save.isPending ? `${verb === "Assign" ? "Assigning" : "Reassigning"}…` : verb}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
