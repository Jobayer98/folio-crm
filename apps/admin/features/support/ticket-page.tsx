"use client";
import { Building2, Check, Clock, Lock, RotateCcw, User, UserX } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { BusinessStatusBadge, SubscriptionBadge } from "../../components/business-status";
import { ChangeHistory } from "../../components/feature-access";
import { SelectField, TextArea } from "../../components/fields";
import { useLeaveGuard } from "../../components/leave-guard";
import { useToast } from "../../components/overlays";
import { TicketPriorityBadge, TicketStatusBadge, ticketCategories, ticketPriorities, ticketStatuses } from "../../components/ticket-status";
import { Avatar, Badge, Button, Callout, ErrorState, FailureCallout, Icon, KeyValues, NotFoundState, PageHeader, Panel, RefreshFailure } from "../../components/ui";
import { failureText, isMissing } from "../../lib/api";
import { useForm } from "../../lib/form";
import { dateTime, number, relative } from "../../lib/format";
import { Page, PageSkeleton, useSession, useTicketOverview } from "../shell/public";
import { useRequestAccess } from "./access-dialog";
import { type TicketDetail, useTicket, useTicketChange } from "./data";

/** One question: the conversation, who works on it, and the business it comes from. */
export function TicketPage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  const { can } = useSession();
  const query = useTicket(ticketId, can("support.view"));
  const ticket = query.data;
  return (
    <Page title={ticket ? ticket.number : "Ticket"} permission="support.view" parent={{ label: "Customer Support", href: "/support" }}>
      {ticket ? (
        <>
          {query.isError && <RefreshFailure what="This ticket" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Details key={ticket.id} ticket={ticket} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Ticket" back="/support" backLabel="Back to Customer Support" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

interface Props {
  ticket: TicketDetail;
}

function Details({ ticket }: Props) {
  const { can } = useSession();
  const { business, requester, number: name, subject, status, createdAt } = ticket;
  const manage = can("support.manage");
  const access = useRequestAccess();
  const askForAccess = access.entry({ business, ticket: { id: ticket.id, number: name } });
  // Both forms are guarded together: only one question can be asked at a time.
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<Draft>({});
  const guard = useLeaveGuard(text.trim() !== "" || Object.keys(draft).length > 0);
  return (
    <>
      <PageHeader
        title={subject}
        badges={<TicketStatusBadge status={status} />}
        meta={
          <>
            <span className="mono">{name}</span>
            <span>
              <Icon of={Building2} />
              {can("businesses.view") ? <Link href={`/businesses/${business.id}`}>{business.name}</Link> : business.name}
            </span>
            <span>
              <Icon of={User} />
              {can("users.view") ? <Link href={`/users/${requester.id}`}>{requester.name}</Link> : requester.name}
            </span>
            <span title={dateTime(createdAt)}>
              <Icon of={Clock} />
              Asked {relative(createdAt)}
            </span>
          </>
        }
        actions={
          <>
            {askForAccess && (
              <Button {...(askForAccess.icon && { icon: askForAccess.icon })} onClick={askForAccess.onSelect}>
                Request access
              </Button>
            )}
            {manage && <Settle ticket={ticket} />}
          </>
        }
      />
      <div className="grid cols-side">
        <div className="stack">
          <Thread ticket={ticket} />
          {manage ? <Composer ticket={ticket} text={text} setText={setText} /> : <Callout tone="neutral" icon={Lock}>Your role can read tickets, not answer them.</Callout>}
        </div>
        <div className="stack">
          {manage ? <Handling ticket={ticket} draft={draft} setDraft={setDraft} /> : <Handled ticket={ticket} />}
          <BusinessPanel ticket={ticket} />
          <Panel title="Change history">
            <ChangeHistory entries={ticket.history} empty="Nobody at Folio did anything yet." />
          </Panel>
        </div>
      </div>
      {guard}
      {access.dialog}
    </>
  );
}

const authors = { CUSTOMER: null, SUPPORT: <Badge key="support" tone="info">Support</Badge>, NOTE: <Badge key="note" tone="warning" icon={Lock}>Internal note</Badge> };
const Thread = ({ ticket: { messages } }: Props) => (
  <ol className="thread" aria-label="Conversation">
    {messages.map(({ id, kind, authorName, createdAt, text }) => (
      <li key={id} className="message" data-kind={kind}>
        <Avatar name={authorName} />
        <div className="bubble">
          <div className="bubble-head">
            <strong className="wrap-anywhere">{authorName}</strong>
            {authors[kind]}
            <time className="muted xsmall" dateTime={createdAt}>
              {dateTime(createdAt)}
            </time>
          </div>
          <p className="bubble-text">{text}</p>
        </div>
      </li>
    ))}
  </ol>
);

/** The one step that most tickets need next. */
function Settle({ ticket }: Props) {
  const { update } = useTicketChange();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const done = ticket.status === "SOLVED" || ticket.status === "CLOSED";
  const settle = async () => {
    setPending(true);
    try {
      await update(ticket, { status: done ? "OPEN" : "SOLVED" });
      toast(done ? "Ticket reopened" : "Ticket solved", { detail: `${ticket.number} ${ticket.subject}` });
    } catch (error) {
      toast(done ? "Not reopened" : "Not marked as solved", { tone: "danger", detail: failureText(error) });
    } finally {
      setPending(false);
    }
  };
  return (
    <Button icon={done ? RotateCcw : Check} variant={done ? undefined : "primary"} pending={pending} pendingLabel="Saving…" onClick={settle}>
      {done ? "Reopen" : "Mark solved"}
    </Button>
  );
}

const LONGEST = 2000;
const modes = {
  replies: { label: "Reply", button: "Send reply", sent: "Reply sent", missing: "Enter your reply." },
  notes: { label: "Note", button: "Add note", sent: "Note added", missing: "Enter the note." },
} as const;

/** Writes to the customer or to colleagues. What was typed stays when the kind changes or sending fails. */
function Composer({ ticket, text, setText }: Props & { text: string; setText: (text: string) => void }) {
  const { requester, business, id } = ticket;
  const [mode, setMode] = useState<keyof typeof modes>("replies");
  const { write } = useTicketChange();
  const toast = useToast();
  const { label, button, sent, missing } = modes[mode];
  const length = text.trim().length;
  const { errors, failed, pending, onSubmit } = useForm(
    () => (length === 0 ? { message: missing } : length > LONGEST ? { message: `Use up to ${number(LONGEST)} characters. This is ${number(length)}.` } : ({} as Record<string, string>)),
    async () => {
      await write(id, mode, text);
      setText("");
      toast(sent, { detail: mode === "replies" && requester.active ? `${requester.name} gets it by email.` : ticket.number });
    },
  );
  const closing = business.status === "ERASING";
  const hint = mode === "notes" ? "Only Folio’s administrators see this." : `${requester.active ? `Goes to ${requester.name} by email, and to their page in the CRM.` : "Appears on their page in the CRM."} They see your first name.`;
  return (
    <form className="panel composer" data-mode={mode} method="post" noValidate onSubmit={onSubmit} aria-label="Write in this ticket">
      <div className="panel-head">
        <fieldset className="segmented" disabled={pending}>
          <legend className="sr-only">Who is it for?</legend>
          <button type="button" aria-pressed={mode === "replies"} onClick={() => setMode("replies")}>
            Reply to customer
          </button>
          <button type="button" aria-pressed={mode === "notes"} onClick={() => setMode("notes")}>
            <Icon of={Lock} />
            Internal note
          </button>
        </fieldset>
      </div>
      <div className="panel-body stack">
        {mode === "replies" && closing && <Callout tone="warning">This business is being erased. It can’t get an answer any more.</Callout>}
        {mode === "replies" && !closing && !requester.active && (
          <Callout tone="warning" icon={UserX}>
            {requester.name} has left this business and gets no email. Its Owners and Admins can read the answer.
          </Callout>
        )}
        {failed !== undefined && <FailureCallout error={failed} />}
        <TextArea name="message" label={label} hint={hint} error={errors.message} required rows={5} value={text} readOnly={pending} onChange={(event) => setText(event.target.value)} />
      </div>
      <div className="panel-foot">
        <Button type="submit" variant="primary" pending={pending} pendingLabel="Sending…" disabled={mode === "replies" && closing}>
          {button}
        </Button>
      </div>
    </form>
  );
}

interface Draft {
  status?: TicketDetail["status"];
  priority?: TicketDetail["priority"];
  assigneeId?: string | null;
}
/** Saved with a button: a list box changes with every arrow key, and each change would be stored and logged. */
function Handling({ ticket, draft, setDraft }: Props & { draft: Draft; setDraft: (draft: Draft) => void }) {
  const { update } = useTicketChange();
  const { me } = useSession();
  const overview = useTicketOverview();
  const toast = useToast();
  const [failed, setFailed] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const { assignee } = ticket;
  const people = overview.data?.assignees ?? [];
  // Someone who may no longer have tickets still has this one until it is given to somebody else.
  const options = assignee && !people.some(({ id }) => id === assignee.id) ? [assignee, ...people] : people;
  const is: Required<Draft> = { status: ticket.status, priority: ticket.priority, assigneeId: assignee?.id ?? null };
  const set = (change: Draft) => {
    const next = { ...draft, ...change };
    setDraft(Object.fromEntries(Object.entries(next).filter(([name, value]) => is[name as keyof Draft] !== value)));
  };
  const chosen = { ...is, ...draft };
  const changed = Object.keys(draft).length > 0;
  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || !changed) return;
    busy.current = true;
    setPending(true);
    setFailed(undefined);
    try {
      await update(ticket, draft);
      setDraft({});
      toast("Ticket changed", { detail: ticket.number });
    } catch (error) {
      setFailed(error);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <form method="post" onSubmit={onSubmit} aria-label="Ticket">
      <Panel
        title="Ticket"
        footer={
          <>
            {changed && !pending && (
              <Button onClick={() => { setDraft({}); setFailed(undefined); }}>
                Undo
              </Button>
            )}
            <Button type="submit" variant="primary" disabled={!changed} pending={pending} pendingLabel="Saving…">
              Save changes
            </Button>
          </>
        }
      >
        <div className="stack">
          {failed !== undefined && <FailureCallout error={failed} />}
          <SelectField label="Status" name="status" value={chosen.status} disabled={pending} onChange={({ target }) => set({ status: target.value as TicketDetail["status"] })}>
            {Object.entries(ticketStatuses).map(([value, { label }]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectField>
          <SelectField label="Priority" name="priority" value={chosen.priority} disabled={pending} onChange={({ target }) => set({ priority: target.value as TicketDetail["priority"] })}>
            {Object.entries(ticketPriorities).map(([value, { label }]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectField>
          <SelectField label="Assigned to" name="assigneeId" value={chosen.assigneeId ?? ""} disabled={pending} onChange={({ target }) => set({ assigneeId: target.value || null })} {...(overview.isError && !overview.data && { hint: "The other administrators could not be loaded." })}>
            <option value="">Unassigned</option>
            {options.map(({ id, name }) => (
              <option key={id} value={id}>
                {id === me.id ? `${name} (you)` : name}
              </option>
            ))}
          </SelectField>
          <KeyValues pairs={[["Topic", ticketCategories[ticket.category]]]} />
        </div>
      </Panel>
    </form>
  );
}

const Handled = ({ ticket: { status, priority, assignee, category } }: Props) => (
  <Panel title="Ticket">
    <KeyValues
      pairs={[
        ["Status", <TicketStatusBadge key="status" status={status} />],
        ["Priority", <TicketPriorityBadge key="priority" priority={priority} />],
        ["Assigned to", assignee?.name ?? "Nobody"],
        ["Topic", ticketCategories[category]],
      ]}
    />
  </Panel>
);

const roles = { OWNER: "Owner", ADMIN: "Admin", MANAGER: "Manager", REP: "Rep", CUSTOM: "Custom role" } as const;
function BusinessPanel({ ticket: { business, requester, others } }: Props) {
  const { can } = useSession();
  return (
    <Panel title="Business">
      <KeyValues
        pairs={[
          ["Name", can("businesses.view") ? <Link key="name" href={`/businesses/${business.id}`}>{business.name}</Link> : business.name],
          ["Status", <BusinessStatusBadge key="status" status={business.status} />],
          ["Plan", business.planName ?? "None"],
          ["Subscription", <SubscriptionBadge key="subscription" state={business.subscriptionState} />],
          ["Asked by", <span key="requester">{requester.name}<span className="block xsmall muted">{requester.active ? roles[requester.role] : "Left this business"}</span><span className="block xsmall muted">{requester.email}</span></span>],
          [
            "Other tickets",
            others.length === 0 ? "None" : (
              <span key="others">
                {others.map(({ id, number: name, subject, status }) => (
                  <Link key={id} className="block" href={`/support/${id}`} title={subject}>
                    {name} <span className="muted">{ticketStatuses[status].label}</span>
                  </Link>
                ))}
              </span>
            ),
          ],
        ]}
      />
    </Panel>
  );
}
