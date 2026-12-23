"use client";
import { createTemplateInput, mergeFields } from "@folio/contracts/communication";
import { Ellipsis, Plus } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TableSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { Textarea } from "../../components/ui/textarea";
import { ApiFailure, failureMessage, failureReference, failureScope } from "../tenancy/public";
import { communicationApi, type MessageTemplate } from "./api";
import { useTemplateCommand, useTemplates } from "./queries";

type Fields = Partial<Record<"name" | "subject" | "body", string>>;

/** Email templates (BR-COM-010): the shared ones and the member's own, with create, edit and delete where allowed. */
export function TemplatesSection({ workspaceId, canShare, onDone }: { workspaceId: string; canShare: boolean; onDone: (message: string) => void }) {
  const templates = useTemplates(workspaceId, true);
  const [creating, setCreating] = useState(false);
  const add = (variant: "primary" | "secondary") => (
    <Button variant={variant} onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      New template
    </Button>
  );
  return (
    <section aria-labelledby="templates-title" className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-0 flex-1 basis-72 gap-0.5">
          <h2 id="templates-title" className="m-0 text-base font-semibold text-ink">
            Email templates
          </h2>
          <p className="m-0 text-sm text-ink-muted">Saved texts to insert when you write an email. Fields such as {"{{contact.firstName}}"} are filled in from the linked records.</p>
        </div>
        {templates.data && templates.data.length > 0 && add("secondary")}
      </div>
      {failureScope(templates) === "load" ? (
        <ErrorState message={failureMessage(templates.error)} requestId={failureReference(templates.error)} onRetry={() => void templates.refetch()} />
      ) : !templates.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading templates" />
          <TableSkeleton columns={[{ label: "Template", cell: "titleAndDetail" }]} actions rows={2} />
        </div>
      ) : (
        <>
          {failureScope(templates) === "refresh" && <RefreshFailure requestId={failureReference(templates.error)} onRetry={() => void templates.refetch()} />}
          {templates.data.length === 0 ? (
            <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
              <h3 className="m-0 text-base font-semibold text-ink">No templates yet</h3>
              <p className="m-0 max-w-md text-sm text-ink-muted">Save an answer you write often, then insert it in a reply.</p>
              <div className="mt-2">{add("primary")}</div>
            </div>
          ) : (
            <ul aria-label="Email templates" className="m-0 list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0">
              {templates.data.map((template) => (
                <TemplateRow key={template.id} workspaceId={workspaceId} template={template} canShare={canShare} onDone={onDone} />
              ))}
            </ul>
          )}
        </>
      )}
      {creating && <TemplateDialog workspaceId={workspaceId} canShare={canShare} onClose={() => setCreating(false)} onDone={onDone} />}
    </section>
  );
}

function TemplateRow({ workspaceId, template, canShare, onDone }: { workspaceId: string; template: MessageTemplate; canShare: boolean; onDone: (message: string) => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const remove = useTemplateCommand(workspaceId, () => communicationApi.deleteTemplate(workspaceId, template.id));
  return (
    <li className="flex min-w-0 items-center gap-3 border-t border-border-subtle px-4 py-3 text-sm first:border-t-0">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-medium text-ink [overflow-wrap:anywhere]">{template.name}</span>
          <Badge tone="outline">{template.visibility === "SHARED" ? "Shared" : "Only you"}</Badge>
        </span>
        <span className="truncate text-ink-muted">{template.subject || "No subject"}</span>
        {template.visibility === "SHARED" && <span className="text-xs text-ink-subtle">By {template.owner.name}</span>}
      </div>
      {template.canEdit && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for ${template.name}`}>
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setDialog("edit")}>Edit…</DropdownMenuItem>
            <DropdownMenuItem className="text-danger" onSelect={() => setDialog("delete")}>
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {dialog === "edit" && <TemplateDialog workspaceId={workspaceId} template={template} canShare={canShare} returnFocusTo={trigger} onClose={() => setDialog(null)} onDone={onDone} />}
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(open) => {
          if (open) return;
          setDialog(null);
          remove.reset();
        }}
        title={`Delete ${template.name}?`}
        description="Emails already sent with it stay as they are."
        confirmLabel="Delete template"
        pendingLabel="Deleting…"
        pending={remove.isPending}
        error={remove.error ? { message: failureMessage(remove.error), requestId: failureReference(remove.error) } : null}
        returnFocusTo={trigger}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              setDialog(null);
              onDone(`Template “${template.name}” deleted.`);
            },
          })
        }
      />
    </li>
  );
}

function TemplateDialog({
  workspaceId,
  template,
  canShare,
  onClose,
  onDone,
  returnFocusTo,
}: {
  workspaceId: string;
  template?: MessageTemplate;
  canShare: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
}) {
  const [name, setName] = useState(template?.name ?? "");
  const [subject, setSubject] = useState(template?.subject ?? "");
  const [body, setBody] = useState(template?.body ?? "");
  const [shared, setShared] = useState(template?.visibility === "SHARED");
  const [errors, setErrors] = useState<Fields>({});
  const text = useRef<HTMLTextAreaElement>(null);
  const save = useTemplateCommand(workspaceId, (input: { name: string; subject: string; body: string; visibility: "PERSONAL" | "SHARED" }) =>
    template ? communicationApi.updateTemplate(workspaceId, template.id, { expectedVersion: template.version, ...input }) : communicationApi.createTemplate(workspaceId, input),
  );
  const dirty = name !== (template?.name ?? "") || subject !== (template?.subject ?? "") || body !== (template?.body ?? "") || shared !== (template?.visibility === "SHARED");
  const clear = (field: keyof Fields) => setErrors(({ [field]: _stale, ...rest }) => rest);
  /** Puts a field where the cursor is in the message. */
  const insert = (field: string) => {
    const area = text.current;
    const [start, end] = area ? [area.selectionStart, area.selectionEnd] : [body.length, body.length];
    const token = `{{${field}}}`;
    // The cursor goes back at once: a key pressed meanwhile would press the field's button again.
    flushSync(() => setBody(`${body.slice(0, start)}${token}${body.slice(end)}`));
    clear("body");
    area?.focus();
    area?.setSelectionRange(start + token.length, start + token.length);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={template ? `Edit ${template.name}` : "New template"}
        description="Fields marked * are required."
        unsaved={dirty && !save.isPending}
        className="w-[min(40rem,calc(100vw-2rem))]"
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form
          noValidate
          aria-label={template ? "Edit template" : "New template"}
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = createTemplateInput.safeParse({ name, subject, body, visibility: shared ? "SHARED" : "PERSONAL" });
            if (!parsed.success) {
              const found: Fields = {};
              for (const issue of parsed.error.issues) found[String(issue.path[0]) as keyof Fields] ??= issue.message;
              setErrors(found);
              const first = (["name", "subject", "body"] as const).find((field) => found[field]);
              if (first) document.getElementById(`template-${first}`)?.focus();
              return;
            }
            save.mutate(
              { subject: "", ...parsed.data },
              {
                onSuccess: (saved) => {
                  onDone(`Template “${saved.name}” saved.`);
                  onClose();
                },
                onError: (error) => {
                  if (error instanceof ApiFailure) setErrors(error.details as Fields);
                },
              },
            );
          }}
        >
          {save.error && !(save.error instanceof ApiFailure && Object.keys(save.error.details).length > 0) && (
            <ErrorState
              tone={save.error instanceof ApiFailure && save.error.status < 500 ? "warning" : "danger"}
              message={failureMessage(save.error)}
              requestId={failureReference(save.error)}
            />
          )}
          <FormField
            id="template-name"
            label="Name"
            required
            value={name}
            maxLength={240}
            disabled={save.isPending}
            onChange={(event) => {
              setName(event.target.value);
              clear("name");
            }}
            error={errors.name}
          />
          <FormField
            id="template-subject"
            label="Subject"
            value={subject}
            maxLength={400}
            disabled={save.isPending}
            onChange={(event) => {
              setSubject(event.target.value);
              clear("subject");
            }}
            hint="Used for a new email; a reply keeps its conversation's subject."
            error={errors.subject}
          />
          <div className="grid gap-1.5">
            <label htmlFor="template-body" className="label-required text-meta font-medium text-ink">
              Message
            </label>
            <Textarea
              id="template-body"
              ref={text}
              rows={8}
              value={body}
              disabled={save.isPending}
              aria-invalid={errors.body ? true : undefined}
              aria-describedby={errors.body ? "template-body-error" : undefined}
              onChange={(event) => {
                setBody(event.target.value);
                clear("body");
              }}
            />
            {errors.body && (
              <p id="template-body-error" className="m-0 text-meta text-danger">
                {errors.body}
              </p>
            )}
            <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0" disabled={save.isPending}>
              <legend className="mb-1 p-0 text-meta text-ink-muted">Insert a field</legend>
              {mergeFields.map((field) => (
                <button
                  key={field}
                  type="button"
                  onClick={() => insert(field)}
                  className="h-7 cursor-pointer rounded-inline border border-border-subtle bg-surface-subtle px-2 font-sans text-xs text-ink-muted hover:text-ink max-md:h-9"
                >
                  {field}
                </button>
              ))}
            </fieldset>
          </div>
          {canShare && (
            <label htmlFor="template-shared" className="flex cursor-pointer items-center gap-2 text-sm text-ink">
              <Checkbox id="template-shared" checked={shared} disabled={save.isPending} onCheckedChange={(checked) => setShared(checked === true)} />
              Share with everyone in the workspace
            </label>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save template
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
