"use client";
import { ticketSubject } from "@folio/contracts/tickets";
import { type FormEvent, type RefObject, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { afterGesture } from "../../lib/after-gesture";
import { useKeepFocus } from "../../lib/focus";
import { ContactPicker } from "../customers/public";
import { usePickList } from "../customization/public";
import { ApiFailure } from "../tenancy/public";
import { type Ticket, type TicketPriority, ticketsApi } from "./api";
import { usePlaceChoices } from "./choices";
import { priorityOptions, ticketFailure } from "./labels";
import { useTicketCommand } from "./queries";

/** Where a ticket comes from when it is made in a conversation. */
export interface FromConversation {
  id: string;
  subject: string;
  /** The conversation's own contact asks, so nobody has to be chosen. */
  hasContact: boolean;
}

/** Focus goes back to what opened the dialog, unless that is gone. */
export const refocus = (target: RefObject<HTMLElement | null> | undefined) => (event: Event) => {
  if (!target?.current?.isConnected) return;
  event.preventDefault();
  target.current.focus();
};

const subjectProblem = (value: string) => {
  const result = ticketSubject.safeParse(value);
  return result.success ? undefined : (result.error.issues[0]?.message ?? "Check this field.");
};
const fields = ["subject", "requesterContactId", "category", "assigneeMembershipId", "teamId"] as const;
type Errors = Partial<Record<(typeof fields)[number], string>>;

/** Creates a ticket by hand, or for a conversation, whose subject and contact it starts from. */
export function TicketFormDialog({
  workspaceId,
  conversation,
  onClose,
  onSaved,
  returnFocusTo,
}: {
  workspaceId: string;
  conversation?: FromConversation | undefined;
  onClose: () => void;
  onSaved: (ticket: Ticket) => void;
  returnFocusTo?: RefObject<HTMLElement | null> | undefined;
}) {
  // The server cuts a longer email subject the same way.
  const startingSubject = Array.from(conversation?.subject.trim() ?? "").slice(0, 200).join("").trim();
  const [subject, setSubject] = useState(startingSubject);
  const [contactId, setContactId] = useState("");
  const [priority, setPriority] = useState<TicketPriority>("NORMAL");
  const [category, setCategory] = useState("");
  // Undefined until chosen: the member who creates it.
  const [assignee, setAssignee] = useState<string | undefined>(undefined);
  const [team, setTeam] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const places = usePlaceChoices(workspaceId);
  const categories = usePickList(workspaceId, "TICKET_CATEGORY");
  const asksRequester = !conversation?.hasContact;
  const assigneeId = assignee ?? places.me ?? "";

  const save = useTicketCommand(workspaceId, () => {
    const placement = { priority, category: category || null, assigneeMembershipId: assigneeId || null, teamId: team || null };
    if (!conversation) return ticketsApi.create(workspaceId, { subject: subject.trim(), requesterContactId: contactId, ...placement });
    return ticketsApi.createFromConversation(workspaceId, conversation.id, { subject: subject.trim(), ...(asksRequester ? { requesterContactId: contactId } : {}), ...placement });
  });
  const pending = save.isPending;
  const correct = useKeepFocus(pending);
  const clear = (field: keyof Errors) => setErrors(({ [field]: _stale, ...rest }) => rest);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // A portal's submit reaches the page's own form otherwise.
    event.stopPropagation();
    const problem = subjectProblem(subject);
    const found: Errors = { ...(problem ? { subject: problem } : {}), ...(asksRequester && !contactId ? { requesterContactId: "Choose the contact who asked." } : {}) };
    setErrors(found);
    const first = fields.find((field) => found[field]);
    if (first) {
      document.getElementById(`ticket-${first}`)?.focus();
      return;
    }
    save.mutate(undefined, {
      onSuccess: (ticket) => {
        onClose();
        onSaved(ticket);
      },
      onError: (error) => {
        if (!(error instanceof ApiFailure)) return;
        const { details } = error;
        const refused = fields.filter((field) => details[field]);
        setErrors(Object.fromEntries(refused.map((field) => [field, details[field]])));
        if (refused[0]) correct(`ticket-${refused[0]}`);
      },
    });
  };

  // A refusal that names a field of this form is told at that field; anything else above the form.
  const refusal = save.error instanceof ApiFailure ? save.error : null;
  const atField = refusal && fields.some((field) => refusal.details[field] && (field !== "requesterContactId" || asksRequester));
  const failure = atField ? null : ticketFailure(save.error);
  const dirty = subject !== startingSubject || contactId !== "" || priority !== "NORMAL" || category !== "" || assignee !== undefined || team !== "";
  const title = conversation ? "Create ticket" : "New ticket";
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        title={title}
        description="Fields marked * are required."
        unsaved={dirty && !pending}
        className="w-[min(36rem,calc(100vw-2rem))] max-md:inset-0 max-md:h-svh max-md:max-h-none max-md:w-full max-md:translate-x-0 max-md:translate-y-0 max-md:content-start max-md:rounded-none"
        onCloseAutoFocus={refocus(returnFocusTo)}
      >
        <form noValidate onSubmit={submit} className="grid gap-5" aria-label={title}>
          {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
          <FormField
            id="ticket-subject"
            label="Subject"
            required
            autoComplete="off"
            maxLength={400}
            disabled={pending}
            value={subject}
            onChange={(event) => {
              setSubject(event.target.value);
              clear("subject");
            }}
            onBlur={() => afterGesture(() => setErrors((shown) => ({ ...shown, subject: subjectProblem(subject) })))}
            hint={conversation ? "From the conversation. Change it to say what the problem is." : "What the problem is, in a few words."}
            error={errors.subject}
          />
          {asksRequester ? (
            <ContactPicker
              workspaceId={workspaceId}
              id="ticket-requesterContactId"
              label="Requester"
              required
              disabled={pending}
              value={contactId}
              onChange={(next) => {
                setContactId(next);
                clear("requesterContactId");
              }}
              hint="The contact who asked."
              error={errors.requesterContactId}
            />
          ) : (
            <p className="m-0 text-sm text-ink-muted">The requester is this conversation's contact; if it has several, the one who last wrote.</p>
          )}
          <div className="grid items-start gap-5 md:grid-cols-2">
            <SelectField id="ticket-priority" label="Priority" value={priority} options={priorityOptions} disabled={pending} onValueChange={(next) => setPriority(next as TicketPriority)} />
            <SelectField
              id="ticket-category"
              label="Category"
              emptyLabel="No category"
              value={category}
              options={categories.choices}
              disabled={pending}
              onValueChange={(next) => {
                setCategory(next);
                clear("category");
              }}
              error={errors.category}
            />
            <SelectField
              id="ticket-assigneeMembershipId"
              label="Assignee"
              emptyLabel="Unassigned"
              value={assigneeId}
              options={places.assignees}
              disabled={pending || !places.ready}
              onValueChange={(next) => {
                setAssignee(next);
                clear("assigneeMembershipId");
              }}
              hint={places.failed ? "Members and teams could not be loaded. Close and try again." : undefined}
              error={errors.assigneeMembershipId}
            />
            <SelectField
              id="ticket-teamId"
              label="Team"
              emptyLabel="No team"
              value={team}
              options={places.teams}
              disabled={pending || !places.ready}
              onValueChange={(next) => {
                setTeam(next);
                clear("teamId");
              }}
              error={errors.teamId}
            />
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={pending} pendingLabel="Creating…">
              Create ticket
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Changes what a ticket is called. */
export function TicketSubjectDialog({
  workspaceId,
  ticket,
  onClose,
  onSaved,
  returnFocusTo,
}: {
  workspaceId: string;
  ticket: Ticket;
  onClose: () => void;
  onSaved: () => void;
  returnFocusTo: RefObject<HTMLElement | null>;
}) {
  const [subject, setSubject] = useState(ticket.subject);
  const [error, setError] = useState<string | undefined>(undefined);
  const save = useTicketCommand(workspaceId, (next: string) => ticketsApi.update(workspaceId, ticket, { subject: next }));
  const pending = save.isPending;
  useKeepFocus(pending);
  const failure = ticketFailure(save.error);
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent title="Edit subject" unsaved={subject !== ticket.subject && !pending} onCloseAutoFocus={refocus(returnFocusTo)}>
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            const problem = subjectProblem(subject);
            setError(problem);
            if (problem) return document.getElementById("ticket-new-subject")?.focus();
            if (subject.trim() === ticket.subject) return onClose();
            save.mutate(subject.trim(), {
              onSuccess: () => {
                onClose();
                onSaved();
              },
            });
          }}
        >
          {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
          <FormField
            id="ticket-new-subject"
            label="Subject"
            required
            autoComplete="off"
            maxLength={400}
            disabled={pending}
            value={subject}
            onChange={(event) => {
              setSubject(event.target.value);
              setError(undefined);
            }}
            error={error}
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={pending} pendingLabel="Saving…">
              Save subject
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
