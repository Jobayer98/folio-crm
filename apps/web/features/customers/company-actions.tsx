"use client";
import { type RefObject, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { ComboboxField } from "../../components/shared/combobox-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, failureMessage } from "../tenancy/public";
import { companiesApi, type Company } from "./api";
import { CompanyFormDialog } from "./company-form";
import { useOwnerOptions } from "./owners";
import { useCompanyCommand } from "./queries";

export type CompanyAction = "edit" | "reassign" | "archive" | "restore";

const failureOf = (error: unknown) =>
  error ? { message: failureMessage(error), requestId: error instanceof ApiFailure ? error.requestId : undefined } : null;

/** What the caller's role may attempt on a company it can see. The server decides regardless (DESIGN.md principle 3). */
export function companyActions(permissions: readonly string[] | undefined, company: Company): CompanyAction[] {
  if (!permissions) return [];
  const actions: CompanyAction[] = [];
  if (permissions.includes("companies.update")) actions.push("edit");
  if (permissions.includes("companies.reassign")) actions.push("reassign");
  if (permissions.includes("companies.archive")) actions.push(company.archivedAt ? "restore" : "archive");
  return actions;
}

/**
 * The dialogs behind a company's actions, shared by the list's row menu and the detail page. Each closes only after
 * the server confirms and reports the outcome through `onDone`; failures stay in the dialog with their reference.
 */
export function CompanyActionDialogs({
  workspaceId,
  company,
  action,
  onClose,
  onDone,
  returnFocusTo,
}: {
  workspaceId: string;
  company: Company | null;
  action: CompanyAction | null;
  onClose: () => void;
  onDone: (message: string, company?: Company) => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const archive = useCompanyCommand(workspaceId, async (target: Company) => {
    await companiesApi.archive(workspaceId, target.id, target.version);
    return undefined;
  });
  const restore = useCompanyCommand(workspaceId, (target: Company) =>
    companiesApi.restore(workspaceId, target.id, target.version),
  );
  useEffect(() => {
    if (action === null) {
      archive.reset();
      restore.reset();
    }
  }, [action, archive.reset, restore.reset]);

  if (!company) return null;
  return (
    <>
      <CompanyFormDialog
        workspaceId={workspaceId}
        company={company}
        open={action === "edit"}
        onOpenChange={(open) => !open && onClose()}
        onSaved={(saved) => onDone("Company saved.", saved)}
      />
      <ReassignDialog
        workspaceId={workspaceId}
        company={company}
        open={action === "reassign"}
        onClose={onClose}
        onDone={(saved) => onDone("Company reassigned.", saved)}
      />
      <ConfirmDialog
        open={action === "archive"}
        onOpenChange={(open) => !open && onClose()}
        title={`Archive ${company.name}?`}
        description="It will be hidden from lists and pickers. Its contacts stay linked and show it as archived. You can restore it later."
        confirmLabel="Archive company"
        pendingLabel="Archiving…"
        pending={archive.isPending}
        error={failureOf(archive.error)}
        returnFocusTo={returnFocusTo}
        onConfirm={() => archive.mutate(company, { onSuccess: () => onDone("Company archived.") })}
      />
      <Dialog open={action === "restore"} onOpenChange={(open) => !open && !restore.isPending && onClose()}>
        <DialogContent title={`Restore ${company.name}?`} description="It will appear in lists and pickers again.">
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
              onClick={() => restore.mutate(company, { onSuccess: (saved) => onDone("Company restored.", saved) })}
            >
              {restore.isPending ? "Restoring…" : "Restore company"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const UNASSIGNED = "unassigned";

/** Reassign (REQ-CUS-004). Offers only owners the caller may choose; never the caller for an unassigned company. */
function ReassignDialog({
  workspaceId,
  company,
  open,
  onClose,
  onDone,
}: {
  workspaceId: string;
  company: Company;
  open: boolean;
  onClose: () => void;
  onDone: (company: Company) => void;
}) {
  const owners = useOwnerOptions(workspaceId);
  const [owner, setOwner] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const save = useCompanyCommand(workspaceId, (ownerMembershipId: string | null) =>
    companiesApi.update(workspaceId, company.id, { expectedVersion: company.version, ownerMembershipId }),
  );
  useEffect(() => {
    if (open) {
      setOwner("");
      setFieldError(undefined);
      save.reset();
    }
  }, [open, save.reset]);

  const unassigned = company.ownerMembershipId === null;
  const options = [
    ...owners.options.filter(
      (o) => o.value !== company.ownerMembershipId && !(unassigned && o.value === owners.me?.membershipId),
    ),
    ...(owners.canUnassign && !unassigned ? [{ value: UNASSIGNED, label: "Unassigned" }] : []),
  ];
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !save.isPending && onClose()}>
      <DialogContent title={`Reassign ${company.name}`} description={`Current owner: ${company.ownerName ?? "Unassigned"}`}>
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
          {save.error !== null && (
            <ErrorState
              tone={save.error instanceof ApiFailure && save.error.status === 409 ? "warning" : "danger"}
              message={failureMessage(save.error)}
              requestId={failureOf(save.error)?.requestId}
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
                ? "You can't assign an unassigned company to yourself. Choose another member."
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
              {save.isPending ? "Reassigning…" : "Reassign"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
