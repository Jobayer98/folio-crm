"use client";
import { ticketTransitions } from "@folio/contracts/tickets";
import { ChevronLeft, Mails, Pencil } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Fact, RecordColumns } from "../../components/shared/record-layout";
import { SelectField } from "../../components/shared/select-field";
import { ButtonSkeleton, FactsSkeleton, FieldSkeleton, RecordHeaderSkeleton, TextSkeleton, times, widthAt } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { useKeepFocus } from "../../lib/focus";
import { isRecordId } from "../../lib/record-id";
import { useRecordTitle } from "../../lib/title";
import { usePickList } from "../customization/public";
import { formatInZone } from "../engagement/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useMembership, useModule, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { type Ticket, type TicketChanges, type TicketEvent, type TicketPriority, type TicketStatus, ticketsApi } from "./api";
import { usePlaceChoices } from "./choices";
import { eventActor, eventText, moveLabel, priorityOptions, requesterName, ticketFailure, ticketPriority, ticketStatus } from "./labels";
import { useTicket, useTicketCommand, useTicketSignal } from "./queries";
import { TicketTargets } from "./ticket-targets";
import { TicketSubjectDialog } from "./ticket-form";

const card = "min-w-0 rounded-surface border border-border-subtle bg-surface p-5";

/**
 * One ticket: who asked, where it stands, who handles it, and everything that happened to it. `conversation` shows what
 * was written; it appears only for a member who can open the ticket's conversation.
 */
export function TicketDetail({ conversation }: { conversation?: ReactNode }) {
  const workspaceId = useWorkspaceId();
  const { ticketId } = useParams<{ ticketId: string }>();
  const membership = useMembership(workspaceId);
  const allowed = membership.data?.permissions.includes("tickets.read") ?? false;
  const detail = useTicket(workspaceId, ticketId, allowed);
  const settings = useWorkspaceSettings(workspaceId);
  const categories = usePickList(workspaceId, "TICKET_CATEGORY");
  const conversationsOpen = useModule(workspaceId, "conversations");
  useRecordTitle(detail.data && `${detail.data.ticket.number} ${detail.data.ticket.subject}`);
  useTicketSignal(workspaceId);
  const [renaming, setRenaming] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const renameButton = useRef<HTMLButtonElement>(null);
  const change = useTicketCommand(workspaceId, ({ ticket, changes }: { ticket: Ticket; changes: TicketChanges; done: (saved: Ticket) => string }) =>
    ticketsApi.update(workspaceId, ticket, changes),
  );
  // A status button goes away with its status, so the heading takes the focus; a list of choices has closed by then.
  const heading = useRef<HTMLHeadingElement>(null);
  const control = useRef<string | null>(null);
  const place = useCallback(() => (control.current ? document.getElementById(control.current) : null) ?? heading.current, []);
  useKeepFocus(change.isPending, place);

  if (membership.data && !allowed) {
    return (
      <div className="grid min-w-0 gap-6">
        <PageHeader title="Ticket" />
        <p className="m-0 text-sm text-ink-muted">Your role in this workspace can't see tickets. Ask an owner or admin if you need to.</p>
      </div>
    );
  }

  const blocking = [detail, membership, settings].find((query) => failureScope(query) === "load");
  if (blocking) {
    const missing = blocking === detail && (!isRecordId(ticketId) || (detail.error instanceof ApiFailure && detail.error.status === 404));
    return (
      <div className="grid max-w-record gap-6">
        <BackLink workspaceId={workspaceId} />
        {missing ? (
          <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
            <h1 className="m-0 text-base font-semibold">Ticket not found</h1>
            <p className="m-0 text-sm text-ink-muted">It may belong to a customer or team you don't have access to.</p>
          </div>
        ) : (
          <ErrorState message={failureMessage(blocking.error)} requestId={failureReference(blocking.error)} onRetry={() => void blocking.refetch()} />
        )}
      </div>
    );
  }
  if (!detail.data || !membership.data || !settings.data) {
    return (
      <div className="grid max-w-record grid-cols-1 gap-6" aria-busy="true">
        <LoadingStatus label="Loading ticket" />
        <BackLink workspaceId={workspaceId} />
        <TicketSkeleton />
      </div>
    );
  }

  const { ticket, events } = detail.data;
  const zone = settings.data.timezone;
  const { permissions } = membership.data;
  const canWrite = permissions.includes("tickets.write") && ticket.status !== "CLOSED";
  const canOpenConversation = conversationsOpen && permissions.includes("conversations.read") && ticket.conversation?.id && !ticket.conversation.restricted;
  const failure = ticketFailure(change.error);
  // Controls stay in place while a change is saved, but take no second one.
  const apply = (changes: TicketChanges, done: (saved: Ticket) => string, controlId?: string) => {
    control.current = controlId ?? null;
    change.mutate({ ticket, changes, done }, { onSuccess: (saved, { done }) => setToast(done(saved)) });
  };
  const when = (at: string | null) => at && <time dateTime={at}>{formatInZone(at, zone)}</time>;

  return (
    <div className="grid max-w-record min-w-0 gap-6">
      <BackLink workspaceId={workspaceId} />
      {failureScope(detail) === "refresh" && <RefreshFailure requestId={failureReference(detail.error)} onRetry={() => void detail.refetch()} />}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 flex-[1_1_20rem] gap-2">
          <h1 ref={heading} tabIndex={-1} className="m-0 text-xl font-semibold tracking-tight text-ink outline-none [overflow-wrap:anywhere]">
            {ticket.subject}
            {canWrite && (
              <Button ref={renameButton} variant="ghost" size="icon" className="ml-1 size-8 align-middle" aria-label="Edit subject" onClick={() => setRenaming(true)}>
                <Pencil aria-hidden="true" />
              </Button>
            )}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            <span className="tabular-nums">{ticket.number}</span>
            <Badge tone={ticketStatus[ticket.status].tone}>{ticketStatus[ticket.status].label}</Badge>
            <Badge tone={ticketPriority[ticket.priority].tone}>{ticketPriority[ticket.priority].label}</Badge>
          </div>
        </div>
        <div className="flex max-w-full min-w-0 flex-wrap gap-2">
          {canOpenConversation && (
            <Button asChild>
              <Link href={`/w/${workspaceId}/inbox?conversation=${ticket.conversation?.id}`}>
                <Mails aria-hidden="true" />
                {ticket.status === "CLOSED" ? "Open conversation" : "Reply in conversation"}
              </Link>
            </Button>
          )}
          {canWrite &&
            ticketTransitions[ticket.status].map((next: TicketStatus) => (
              <Button
                key={next}
                variant={next === "RESOLVED" ? "primary" : "secondary"}
                pending={change.isPending && change.variables.changes.status === next}
                pendingLabel="Saving…"
                disabled={change.isPending}
                onClick={() => apply({ status: next }, (saved) => `${saved.number} is now ${ticketStatus[saved.status].label.toLowerCase()}.`)}
              >
                {moveLabel[next]}
              </Button>
            ))}
        </div>
      </div>

      {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
      <StateNotice ticket={ticket} zone={zone} canWrite={canWrite} />

      <RecordColumns
        rail={
          <>
            <TicketTargets ticket={ticket} zone={zone} />
            <Handling workspaceId={workspaceId} ticket={ticket} editable={canWrite} busy={change.isPending} categories={categories} onChange={apply} />
            <section aria-labelledby="ticket-facts" className={card}>
              <h2 id="ticket-facts" className="m-0 mb-4 text-sm font-semibold">
                Details
              </h2>
              <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-1">
                <Fact label="Requester">
                  {ticket.requester.restricted ? <span className="text-ink-muted">{requesterName(ticket)}</span> : <Link href={`/w/${workspaceId}/contacts/${ticket.requester.id}`}>{requesterName(ticket)}</Link>}
                </Fact>
                <Fact label="Company">
                  {ticket.company &&
                    (ticket.company.restricted ? (
                      <span className="text-ink-muted">A company you can't see</span>
                    ) : (
                      <Link href={`/w/${workspaceId}/companies/${ticket.company.id}`}>{ticket.company.name}</Link>
                    ))}
                </Fact>
                <Fact label="Conversation">
                  {ticket.conversation ? canOpenConversation ? "Linked" : <span className="text-ink-muted">Linked to a conversation you can't open</span> : <span className="text-ink-muted">None: made by hand</span>}
                </Fact>
                {ticket.previousTicket && (
                  <Fact label="Follows">
                    <Link href={`/w/${workspaceId}/tickets/${ticket.previousTicket.id}`}>{ticket.previousTicket.number}</Link>
                  </Fact>
                )}
                <Fact label="Created">{when(ticket.createdAt)}</Fact>
                <Fact label="First reply">{when(ticket.firstRespondedAt)}</Fact>
                <Fact label="Resolved">{when(ticket.resolvedAt)}</Fact>
                {ticket.closedAt && <Fact label="Closed">{when(ticket.closedAt)}</Fact>}
              </dl>
            </section>
          </>
        }
        main={
          <>
            {canOpenConversation && conversation}
            <HistorySection events={events} zone={zone} categoryLabel={categories.label} />
          </>
        }
      />

      {renaming && <TicketSubjectDialog workspaceId={workspaceId} ticket={ticket} returnFocusTo={renameButton} onClose={() => setRenaming(false)} onSaved={() => setToast("Subject saved.")} />}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

function BackLink({ workspaceId }: { workspaceId: string }) {
  return (
    <Link href={`/w/${workspaceId}/tickets`} className="inline-flex min-w-0 items-center gap-1 justify-self-start text-sm font-medium no-underline">
      <ChevronLeft className="size-4 shrink-0" aria-hidden="true" />
      Tickets
    </Link>
  );
}

/** What happens next, where the status alone does not say it. */
function StateNotice({ ticket, zone, canWrite }: { ticket: Ticket; zone: string; canWrite: boolean }) {
  const text =
    ticket.status === "NEW" && canWrite
      ? "Nobody has taken this ticket yet. It opens when you assign it or reply to the customer."
      : ticket.status === "RESOLVED"
        ? `It opens again if the customer replies${ticket.closesAt ? `, and closes on ${formatInZone(ticket.closesAt, zone)} if they don't` : ""}.`
        : ticket.status === "CLOSED"
          ? "This ticket no longer changes. If the customer writes again, a new ticket starts."
          : null;
  return text && <p className="m-0 rounded-surface border border-border-subtle bg-surface-subtle px-4 py-3 text-sm text-ink-muted">{text}</p>;
}

function Handling({
  workspaceId,
  ticket,
  editable,
  busy,
  categories,
  onChange,
}: {
  workspaceId: string;
  ticket: Ticket;
  editable: boolean;
  busy: boolean;
  categories: ReturnType<typeof usePickList>;
  /** `controlId`: what the member changed it with. */
  onChange: (changes: TicketChanges, done: (saved: Ticket) => string, controlId: string) => void;
}) {
  const places = usePlaceChoices(workspaceId, ticket);
  return (
    <section aria-labelledby="ticket-handling" className={card}>
      <h2 id="ticket-handling" className="m-0 mb-4 text-sm font-semibold">
        Handling
      </h2>
      {editable ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
          <SelectField
            id="ticket-assignee"
            label="Assignee"
            emptyLabel="Unassigned"
            value={ticket.assignee?.membershipId ?? ""}
            options={places.assignees}
            disabled={busy || !places.ready}
            onValueChange={(next) => onChange({ assigneeMembershipId: next || null }, (saved) => (saved.assignee ? `Assigned to ${saved.assignee.name}.` : "Ticket unassigned."), "ticket-assignee")}
            hint={places.failed ? "Members and teams could not be loaded. Reload the page to change them." : undefined}
          />
          <SelectField
            id="ticket-team"
            label="Team"
            emptyLabel="No team"
            value={ticket.team?.id ?? ""}
            options={places.teams}
            disabled={busy || !places.ready}
            onValueChange={(next) => onChange({ teamId: next || null }, (saved) => (saved.team ? `Given to ${saved.team.name}.` : "No team any more."), "ticket-team")}
          />
          <SelectField
            id="ticket-priority"
            label="Priority"
            value={ticket.priority}
            options={priorityOptions}
            disabled={busy}
            onValueChange={(next) => onChange({ priority: next as TicketPriority }, (saved) => `Priority set to ${ticketPriority[saved.priority].label.toLowerCase()}.`, "ticket-priority")}
          />
          <SelectField
            id="ticket-category"
            label="Category"
            emptyLabel="No category"
            value={ticket.category ?? ""}
            // A category that is not known yet still shows, by its key.
            options={ticket.category && !categories.choicesWith(ticket.category).some((one) => one.value === ticket.category) ? [{ value: ticket.category, label: ticket.category }, ...categories.choices] : categories.choicesWith(ticket.category)}
            disabled={busy}
            onValueChange={(next) => onChange({ category: next || null }, () => "Category saved.", "ticket-category")}
          />
          {busy && <LoadingStatus label="Saving" />}
        </div>
      ) : (
        <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-1">
          <Fact label="Assignee">{ticket.assignee?.name ?? "Unassigned"}</Fact>
          <Fact label="Team">{ticket.team?.name}</Fact>
          <Fact label="Priority">{ticketPriority[ticket.priority].label}</Fact>
          <Fact label="Category">{categories.label(ticket.category)}</Fact>
        </dl>
      )}
    </section>
  );
}

function HistorySection({ events, zone, categoryLabel }: { events: readonly TicketEvent[]; zone: string; categoryLabel: (key: string | null) => string | null }) {
  return (
    <section aria-labelledby="ticket-history" className={card}>
      <h2 id="ticket-history" className="m-0 mb-4 text-sm font-semibold">
        History
      </h2>
      <ol className="m-0 grid list-none gap-4 p-0">
        {events.map((event) => (
          <li key={event.id} className="grid gap-0.5 text-sm [overflow-wrap:anywhere]">
            <span className="text-ink">{eventText(event, categoryLabel)}</span>
            <span className="text-xs text-ink-muted">
              {eventActor(event)} · <time dateTime={event.at}>{formatInZone(event.at, zone)}</time>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function TicketSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-6">
      <RecordHeaderSkeleton
        actions={
          <>
            <ButtonSkeleton className="w-44" />
            <ButtonSkeleton primary className="w-24" />
          </>
        }
      />
      <RecordColumns
        rail={
          <>
            <div className={card}>
              <p className="m-0 mb-4 text-sm font-semibold text-ink">Handling</p>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
                {["Assignee", "Team", "Priority", "Category"].map((label) => (
                  <FieldSkeleton key={label} label={label} kind="select" />
                ))}
              </div>
            </div>
            <FactsSkeleton title="Details" labels={["Requester", "Company", "Conversation", "Created", "First reply", "Resolved"]} />
          </>
        }
        main={
          <div className={card}>
            <p className="m-0 mb-4 text-sm font-semibold text-ink">History</p>
            <div className="grid gap-4">
              {times(3).map((place) => (
                <div key={place} className="grid">
                  <TextSkeleton className={widthAt(place)} />
                  <TextSkeleton line="h-4" className="w-32" />
                </div>
              ))}
            </div>
          </div>
        }
      />
    </div>
  );
}
