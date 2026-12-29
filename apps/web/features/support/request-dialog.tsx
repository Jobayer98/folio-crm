"use client";
import { createSupportRequestInput } from "@folio/contracts/support";
import { useRef, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, failureReference, useSession, useWorkspaceId } from "../tenancy/public";
import type { SupportRequest } from "./api";
import { sentFailure, topics } from "./labels";
import { MessageField } from "./message-field";
import { useCreateRequest } from "./queries";

const fields = ["category", "subject", "message"] as const;
type Field = (typeof fields)[number];
type Errors = Partial<Record<Field, string>>;
const idOf = (field: Field) => `support-${field}`;

/** Writes to Folio's support. What was typed stays when sending fails. */
export function RequestDialog({ onClose, onSent }: { onClose: () => void; onSent: (request: SupportRequest) => void }) {
  const workspaceId = useWorkspaceId();
  const { identity } = useSession();
  const [form, setForm] = useState<Record<Field, string>>({ category: "", subject: "", message: "" });
  const [errors, setErrors] = useState<Errors>({});
  const create = useCreateRequest(workspaceId);
  const formElement = useRef<HTMLFormElement>(null);
  const set = (field: Field) => (value: string) => setForm((before) => ({ ...before, [field]: value }));
  const show = (next: Errors) => {
    setErrors(next);
    const first = fields.find((field) => next[field]);
    if (first) formElement.current?.querySelector<HTMLElement>(`#${idOf(first)}`)?.focus();
  };
  const submit = () => {
    if (create.isPending) return;
    const parsed = createSupportRequestInput.safeParse(form);
    if (!parsed.success) {
      const next: Errors = {};
      for (const { path, message } of parsed.error.issues) next[path[0] as Field] ??= message;
      return show(next);
    }
    setErrors({});
    create.mutate(parsed.data, {
      onSuccess: (request) => {
        onSent(request);
        onClose();
      },
      onError: (error) => error instanceof ApiFailure && show(error.details),
    });
  };
  const failure = create.error && !(create.error instanceof ApiFailure && fields.some((field) => field in (create.error as ApiFailure).details)) ? create.error : null;
  return (
    <Dialog open onOpenChange={(open) => !open && !create.isPending && onClose()}>
      <DialogContent title="Contact support" description={`Answers come by email to ${identity.email} and appear here.`} unsaved={Object.values(form).some((value) => value.trim() !== "")}>
        <form
          ref={formElement}
          noValidate
          className="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {failure && <ErrorState message={sentFailure(failure)} requestId={failureReference(failure)} />}
          <SelectField id={idOf("category")} label="What is it about?" value={form.category} onValueChange={set("category")} options={topics} emptyLabel="Choose a topic" required error={errors.category} disabled={create.isPending} />
          <FormField id={idOf("subject")} label="Subject" value={form.subject} onChange={(event) => set("subject")(event.target.value)} maxLength={120} required error={errors.subject} readOnly={create.isPending} autoComplete="off" />
          <MessageField
            id={idOf("message")}
            label="Message"
            value={form.message}
            onChange={set("message")}
            rows={6}
            error={errors.message}
            disabled={create.isPending}
            hint="Up to 2,000 characters. What did you do, and what happened? Leave out passwords and card numbers."
          />
          <p className="m-0 text-sm text-ink-muted">Folio gets your name, your email address, your role and the name of this workspace. Support can’t see your records.</p>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={create.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={create.isPending} pendingLabel="Sending…">
              Send
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
