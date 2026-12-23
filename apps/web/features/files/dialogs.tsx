"use client";
import { fileExtension, renameFileInput } from "@folio/contracts/files";
import { type RefObject, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure } from "../tenancy/public";
import { filesApi, type StoredFile } from "./api";
import { fileFailure } from "./labels";
import { useFileCommand } from "./queries";

interface Props {
  workspaceId: string;
  /** The file as it was when the dialog opened, so a change by someone else is noticed and not overwritten. */
  file: StoredFile;
  onClose: () => void;
  onDone: (message: string) => void;
  returnFocusTo: RefObject<HTMLElement | null>;
}

/** The name without its ending. The ending says what the content is, so it stays. */
export function RenameFileDialog({ workspaceId, file, onClose, onDone, returnFocusTo }: Props) {
  const ending = fileExtension(file.name) ? file.name.slice(file.name.lastIndexOf(".")) : "";
  const before = ending ? file.name.slice(0, -ending.length) : file.name;
  const [name, setName] = useState(before);
  const [problem, setProblem] = useState<{ message: string } | null>(null);
  const save = useFileCommand(workspaceId, (next: string) => filesApi.rename(workspaceId, file, next));
  const pending = save.isPending;
  // The field is disabled while the command runs, so a refusal can take focus only once it has ended.
  useEffect(() => {
    if (problem && !pending) document.getElementById("file-name")?.focus();
  }, [problem, pending]);
  const refused = save.error instanceof ApiFailure ? save.error.details.name : undefined;
  const failure = save.error && !refused ? fileFailure(save.error) : null;
  const submit = () => {
    const parsed = renameFileInput.safeParse({ expectedVersion: file.version, name: `${name.trim()}${ending}` });
    const message = !name.trim() ? "Enter a name." : parsed.success ? undefined : (parsed.error.issues[0]?.message ?? "Check the name.");
    if (message) return setProblem({ message });
    setProblem(null);
    if (name.trim() === before) return onClose();
    save.mutate(`${name.trim()}${ending}`, {
      onSuccess: (saved) => {
        onDone(`Renamed to ${saved.name}.`);
        onClose();
      },
      onError: (error) => error instanceof ApiFailure && error.details.name && setProblem({ message: error.details.name }),
    });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        title="Rename file"
        description="Fields marked * are required."
        unsaved={name !== before && !pending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        <form
          noValidate
          aria-label="Rename file"
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
          <FormField
            id="file-name"
            label="Name"
            required
            autoFocus
            autoComplete="off"
            value={name}
            disabled={pending}
            onChange={(event) => {
              setName(event.target.value);
              setProblem(null);
            }}
            hint={ending ? `The ending ${ending} stays as it is.` : undefined}
            error={problem?.message}
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={pending} pendingLabel="Saving…">
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteFileDialog({ workspaceId, file, onClose, onDone, returnFocusTo }: Props) {
  const remove = useFileCommand(workspaceId, () => filesApi.remove(workspaceId, file));
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Delete this file?"
      description={
        <>
          <strong className="font-medium text-ink [overflow-wrap:anywhere]">{file.name}</strong> is deleted for everyone. This can’t be undone.
        </>
      }
      confirmLabel="Delete file"
      pendingLabel="Deleting…"
      pending={remove.isPending}
      error={remove.error ? fileFailure(remove.error) : null}
      onConfirm={() =>
        remove.mutate(undefined, {
          onSuccess: () => {
            onDone(`${file.name} was deleted.`);
            onClose();
          },
        })
      }
      returnFocusTo={returnFocusTo}
    />
  );
}
