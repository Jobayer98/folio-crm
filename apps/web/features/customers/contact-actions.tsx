"use client";
import { contactName } from "@folio/contracts/customers";
import { type RefObject, useEffect } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, failureMessage } from "../tenancy/public";
import { contactsApi, type Contact } from "./api";
import { ContactFormDialog } from "./contact-form";
import { useContactCommand } from "./queries";
import { ReassignDialog } from "./reassign-dialog";

export type ContactAction = "edit" | "reassign" | "archive" | "restore";

const failureOf = (error: unknown) =>
  error ? { message: failureMessage(error), requestId: error instanceof ApiFailure ? error.requestId : undefined } : null;

/** What the caller's role may attempt on a contact it can see. The server decides regardless. */
export function contactActions(permissions: readonly string[] | undefined, contact: Contact): ContactAction[] {
  if (!permissions) return [];
  const actions: ContactAction[] = [];
  if (permissions.includes("contacts.update")) actions.push("edit");
  if (permissions.includes("contacts.reassign")) actions.push("reassign");
  if (permissions.includes("contacts.archive")) actions.push(contact.archivedAt ? "restore" : "archive");
  return actions;
}

/**
 * The dialogs behind a contact's actions, shared by the list's row menu and the detail page. Each closes only after
 * the server confirms and reports the outcome through `onDone`; failures stay in the dialog with their reference.
 */
export function ContactActionDialogs({
  workspaceId,
  contact,
  action,
  onClose,
  onDone,
  returnFocusTo,
  onMerge,
}: {
  workspaceId: string;
  contact: Contact | null;
  action: ContactAction | null;
  onClose: () => void;
  onDone: (message: string, contact?: Contact) => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
  /** Merge this contact with a look-alike the edit form found. */
  onMerge?: ((otherId: string) => void) | undefined;
}) {
  const archive = useContactCommand(workspaceId, async (target: Contact) => {
    await contactsApi.archive(workspaceId, target.id, target.version);
    return undefined;
  });
  const restore = useContactCommand(workspaceId, (target: Contact) =>
    contactsApi.restore(workspaceId, target.id, target.version),
  );
  const reassign = useContactCommand(workspaceId, ({ id, version, owner }: { id: string; version: number; owner: string | null }) =>
    contactsApi.update(workspaceId, id, { expectedVersion: version, ownerMembershipId: owner }),
  );
  useEffect(() => {
    if (action === null) {
      archive.reset();
      restore.reset();
    }
  }, [action, archive.reset, restore.reset]);

  if (!contact) return null;
  const name = contactName(contact);
  const restoreConflict = restore.error instanceof ApiFailure && restore.error.code === "EMAIL_IN_USE";
  return (
    <>
      <ContactFormDialog
        workspaceId={workspaceId}
        contact={contact}
        open={action === "edit"}
        onOpenChange={(open) => !open && onClose()}
        onSaved={(saved) => onDone("Contact saved.", saved)}
        onMerge={onMerge}
      />
      <ReassignDialog<Contact>
        workspaceId={workspaceId}
        noun="contact"
        name={name}
        ownerMembershipId={contact.ownerMembershipId}
        ownerName={contact.ownerName}
        open={action === "reassign"}
        onClose={onClose}
        save={{
          mutate: (owner, options) => reassign.mutate({ id: contact.id, version: contact.version, owner }, options),
          reset: reassign.reset,
          isPending: reassign.isPending,
          error: reassign.error,
        }}
        onDone={(saved) => onDone("Contact reassigned.", saved)}
      />
      <ConfirmDialog
        open={action === "archive"}
        onOpenChange={(open) => !open && onClose()}
        title={`Archive ${name}?`}
        description="They will be hidden from lists and pickers, and their email address can then be used by another contact. You can restore them later if the address is still free."
        confirmLabel="Archive contact"
        pendingLabel="Archiving…"
        pending={archive.isPending}
        error={failureOf(archive.error)}
        returnFocusTo={returnFocusTo}
        onConfirm={() => archive.mutate(contact, { onSuccess: () => onDone("Contact archived.") })}
      />
      <Dialog open={action === "restore"} onOpenChange={(open) => !open && !restore.isPending && onClose()}>
        <DialogContent title={`Restore ${name}?`} description="They will appear in lists and pickers again.">
          {restore.error !== null && (
            // The conflict says nothing about the other contact.
            <ErrorState
              tone={restoreConflict ? "warning" : "danger"}
              message={
                restoreConflict
                  ? "Can't restore this contact. Another active contact already uses this email address. Change this contact's email, then restore it."
                  : failureMessage(restore.error)
              }
              requestId={failureOf(restore.error)?.requestId}
            />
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
              onClick={() => restore.mutate(contact, { onSuccess: (saved) => onDone("Contact restored.", saved) })}
            >
              Restore contact
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
