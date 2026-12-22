"use client";
import { type RefObject, useEffect } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, failureMessage } from "../tenancy/public";
import { companiesApi, type Company } from "./api";
import { CompanyFormDialog } from "./company-form";
import { useCompanyCommand } from "./queries";
import { ReassignDialog } from "./reassign-dialog";

export type CompanyAction = "edit" | "reassign" | "archive" | "restore";

const failureOf = (error: unknown) =>
  error ? { message: failureMessage(error), requestId: error instanceof ApiFailure ? error.requestId : undefined } : null;

/** What the caller's role may attempt on a company it can see. The server decides regardless. */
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
  onMerge,
}: {
  workspaceId: string;
  company: Company | null;
  action: CompanyAction | null;
  onClose: () => void;
  onDone: (message: string, company?: Company) => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
  /** Merge this company with a look-alike the edit form found. */
  onMerge?: ((otherId: string) => void) | undefined;
}) {
  const archive = useCompanyCommand(workspaceId, async (target: Company) => {
    await companiesApi.archive(workspaceId, target.id, target.version);
    return undefined;
  });
  const restore = useCompanyCommand(workspaceId, (target: Company) =>
    companiesApi.restore(workspaceId, target.id, target.version),
  );
  const reassign = useCompanyCommand(workspaceId, ({ id, version, owner }: { id: string; version: number; owner: string | null }) =>
    companiesApi.update(workspaceId, id, { expectedVersion: version, ownerMembershipId: owner }),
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
        onMerge={onMerge}
      />
      <ReassignDialog<Company>
        workspaceId={workspaceId}
        noun="company"
        name={company.name}
        ownerMembershipId={company.ownerMembershipId}
        ownerName={company.ownerName}
        open={action === "reassign"}
        onClose={onClose}
        save={{
          mutate: (owner, options) => reassign.mutate({ id: company.id, version: company.version, owner }, options),
          reset: reassign.reset,
          isPending: reassign.isPending,
          error: reassign.error,
        }}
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
              pending={restore.isPending}
              pendingLabel="Restoring…"
              onClick={() => restore.mutate(company, { onSuccess: (saved) => onDone("Company restored.", saved) })}
            >
              Restore company
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
