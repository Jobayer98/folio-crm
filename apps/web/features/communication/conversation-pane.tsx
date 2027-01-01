"use client";
import { addConversationNoteInput } from "@folio/contracts/communication";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Building2, Link2, Lock, Plus, RotateCw, UserPlus, UserRound, UsersRound, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { BadgeSkeleton, ButtonSkeleton, PersonSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Avatar } from "../../components/ui/avatar";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { RadioGroup, RadioGroupOption } from "../../components/ui/radio-group";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/cn";
import { followInPage } from "../../lib/url";
import { formatInZone, searchRecords } from "../engagement/public";
import { type CreateLeadBody, LeadFormDialog, type LeadPrefill } from "../leads/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useModule, useSession } from "../tenancy/public";
import { ConversationTicketPanel } from "../tickets/public";
import { type ConversationDetail, type ConversationMessage, type ConversationStatus, communicationApi, type LinkedRecordType } from "./api";
import { Composer } from "./email-composer";
import { EmailBody } from "./email-body";
import { MessageFiles } from "./email-files";
import { conversationStatusLabel, conversationStatusTone, messageStatusLabel, recordPath, recordTypeLabel, sendFailure } from "./labels";
import { useConversation, useConversationCommand } from "./queries";

const recordIcon: Record<LinkedRecordType, LucideIcon> = { CONTACT: UserRound, LEAD: UserPlus, COMPANY: Building2 };
const searchKind = { CONTACT: "contact", LEAD: "lead", COMPANY: "company" } as const;
const recordTypes = ["CONTACT", "LEAD", "COMPANY"] as const satisfies readonly LinkedRecordType[];
const UNASSIGNED = "unassigned";

/** Whether keyboard focus was lost, to the page or to an element that is no longer shown. */
const focusLost = () => {
  const active = document.activeElement;
  return !(active instanceof HTMLElement) || active === document.body || active.getClientRects().length === 0;
};

/** The message a failed change shows; a version conflict says the latest is already on screen. */
function changeFailure(error: unknown) {
  if (error instanceof ApiFailure && error.code === "VERSION_CONFLICT") {
    return { tone: "warning" as const, message: "Someone else changed this conversation. The latest version is shown; try again." };
  }
  return { tone: "danger" as const, message: failureMessage(error) };
}

/** Oldest first; a note and an email sent in the same instant keep a stable order. */
export const byTime = (a: ConversationMessage, b: ConversationMessage) => a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id);

function PaneSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-4">
      <div className="flex items-center gap-3">
        <TextSkeleton line="h-6" className="w-2/3 max-w-md" />
        <BadgeSkeleton />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="h-28 rounded-surface border border-border-subtle bg-surface" />
        <div className="h-28 rounded-surface border border-border-subtle bg-surface" />
      </div>
      {[0, 1].map((place) => (
        <div key={place} className="grid gap-3 rounded-surface border border-border-subtle bg-surface p-4">
          <PersonSkeleton className="w-40" />
          <TextSkeleton className="w-full" />
          <TextSkeleton className="w-4/5" />
        </div>
      ))}
      <ButtonSkeleton primary className="w-28" />
    </div>
  );
}

/**
 * One conversation: its emails and internal notes, oldest first, a note composer, and its details (assignee, status,
 * linked records, suggested companies, and "Create lead" while the sender is unknown). Below 1600 px the details sit
 * above the thread, so assignment stays in reach without scrolling past every message.
 */
export function ConversationPane({
  workspaceId,
  conversationId,
  zone,
  permissions,
  backHref,
  onDone,
}: {
  workspaceId: string;
  conversationId: string;
  zone: string;
  permissions: readonly string[];
  backHref: string;
  onDone: (message: string) => void;
}) {
  const query = useConversation(workspaceId, conversationId);
  const pane = useRef<HTMLElement>(null);
  // Choosing a conversation below 1024 px hides the list that held focus: focus moves to the conversation instead.
  useEffect(() => {
    if (focusLost()) pane.current?.focus();
  }, []);
  const conversation = query.data;
  const missing = query.error instanceof ApiFailure && query.error.status === 404;

  return (
    <section ref={pane} tabIndex={-1} aria-label={conversation ? conversation.subject || "(no subject)" : "Conversation"} className="grid min-w-0 gap-4 outline-none">
      <a href={backHref} onClick={followInPage(backHref)} className="inline-flex items-center gap-1.5 justify-self-start text-sm lg:hidden">
        <ArrowLeft className="size-4" aria-hidden="true" />
        All conversations
      </a>
      {failureScope(query) === "load" ? (
        missing ? (
          <ErrorState tone="warning" message="This conversation isn't available. It may have been removed, or you can no longer see it." />
        ) : (
          <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
        )
      ) : !conversation ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading conversation" />
          <PaneSkeleton />
        </div>
      ) : (
        <>
          {failureScope(query) === "refresh" && <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />}
          <Loaded workspaceId={workspaceId} conversation={conversation} zone={zone} permissions={permissions} onDone={onDone} />
        </>
      )}
    </section>
  );
}

function Loaded({
  workspaceId,
  conversation,
  zone,
  permissions,
  onDone,
}: {
  workspaceId: string;
  conversation: ConversationDetail;
  zone: string;
  permissions: readonly string[];
  onDone: (message: string) => void;
}) {
  const [older, setOlder] = useState<{ messages: ConversationMessage[]; before: string | null } | null>(null);
  const [olderFailure, setOlderFailure] = useState<unknown>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Earlier pages are kept with the window they were loaded next to, so a new email arriving later loses nothing.
  const shown = new Map<string, ConversationMessage>();
  for (const message of [...(older?.messages ?? []), ...conversation.messages]) shown.set(message.id, message);
  const messages = [...shown.values()].sort(byTime);
  const before = older ? older.before : conversation.messagesBefore;
  const showOlder = async () => {
    if (!before) return;
    setLoadingOlder(true);
    setOlderFailure(null);
    try {
      const page = await communicationApi.earlierMessages(workspaceId, conversation.id, before);
      setOlder({ messages: [...page.data, ...messages], before: page.before });
    } catch (error) {
      setOlderFailure(error);
    } finally {
      setLoadingOlder(false);
    }
  };
  const hasTickets = useModule(workspaceId, "support") && permissions.includes("tickets.read");
  const where = conversation.inbox?.name ?? (conversation.account.kind === "PERSONAL" ? `Personal mailbox · ${conversation.account.address}` : conversation.account.address);

  return (
    <>
      <header className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 min-w-0 text-lg font-semibold text-ink [overflow-wrap:anywhere]">{conversation.subject || "(no subject)"}</h2>
          <Badge tone={conversationStatusTone[conversation.status]}>{conversationStatusLabel[conversation.status]}</Badge>
          {!conversation.matched && <Badge tone="warning">Unmatched</Badge>}
        </div>
        <p className="m-0 text-sm text-ink-muted [overflow-wrap:anywhere]">{where}</p>
      </header>
      <div className="grid min-w-0 items-start gap-4 min-[100rem]:grid-cols-[minmax(0,1fr)_18rem]">
        <aside aria-label="Conversation details" className="grid min-w-0 items-start gap-3 md:grid-cols-2 min-[100rem]:col-start-2 min-[100rem]:row-start-1 min-[100rem]:grid-cols-1">
          <AssignmentPanel workspaceId={workspaceId} conversation={conversation} zone={zone} onDone={onDone} />
          <LinksPanel workspaceId={workspaceId} conversation={conversation} permissions={permissions} onDone={onDone} />
          {hasTickets && (
            <ConversationTicketPanel
              key={conversation.id}
              workspaceId={workspaceId}
              conversation={{ id: conversation.id, subject: conversation.subject, hasContact: conversation.links.some((link) => link.recordType === "CONTACT") }}
              permissions={permissions}
              onDone={onDone}
            />
          )}
        </aside>
        <div className="grid min-w-0 gap-3 min-[100rem]:col-start-1 min-[100rem]:row-start-1">
          {before && (
            <div className="grid justify-items-center gap-2">
              <Button size="sm" variant="ghost" pending={loadingOlder} pendingLabel="Loading…" onClick={() => void showOlder()}>
                Show earlier messages
              </Button>
              {olderFailure !== null && <ErrorState message={failureMessage(olderFailure)} requestId={failureReference(olderFailure)} onRetry={() => void showOlder()} />}
            </div>
          )}
          {messages.length === 0 ? (
            <p className="m-0 rounded-surface border border-border-subtle bg-surface px-4 py-6 text-center text-sm text-ink-muted">No messages are kept for this conversation.</p>
          ) : (
            <ol aria-label="Messages and notes" className="m-0 grid list-none gap-3 p-0">
              {messages.map((message) => (
                <li key={message.id}>
                  <MessageCard workspaceId={workspaceId} message={message} zone={zone} onDone={onDone} />
                </li>
              ))}
            </ol>
          )}
          <Composer
            workspaceId={workspaceId}
            conversation={conversation}
            canReply={permissions.includes("conversations.reply")}
            note={<NoteComposer workspaceId={workspaceId} conversationId={conversation.id} onDone={onDone} />}
            onDone={onDone}
          />
        </div>
      </div>
    </>
  );
}

export function MessageCard({ workspaceId, message, zone, onDone }: { workspaceId: string; message: ConversationMessage; zone: string; onDone: (message: string) => void }) {
  const retry = useConversationCommand(workspaceId, () => communicationApi.retry(workspaceId, message.id));
  const note = message.visibility === "INTERNAL";
  // An email written in Folio shows its author, since several members can send from one mailbox.
  const who = note ? (message.author?.name ?? "Former member") : message.author?.name || message.from?.name || message.from?.address || "Unknown sender";
  const recipients = [...message.to, ...message.cc];
  return (
    <article
      aria-label={note ? `Internal note by ${who}` : `Email from ${who}`}
      className={cn("grid min-w-0 gap-3 rounded-surface border px-4 py-3", note ? "border-warning/40 bg-warning-tint" : "border-border-subtle bg-surface")}
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <Avatar name={who} />
          <div className="grid min-w-0">
            <span className="truncate text-sm font-medium text-ink">{who}</span>
            {note ? (
              <span className="flex items-center gap-1 text-xs text-ink-muted">
                <Lock className="size-3" aria-hidden="true" />
                Internal note, never sent
              </span>
            ) : (
              <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">
                {message.from && message.from.address !== who ? `${message.from.address} · ` : ""}
                {recipients.length > 0 ? `to ${recipients.join(", ")}` : "no recipients"}
              </span>
            )}
          </div>
        </div>
        <span className="flex items-center gap-2 text-xs text-ink-subtle">
          <time dateTime={message.sentAt} className="tabular-nums">
            {formatInZone(message.sentAt, zone)}
          </time>
          {message.status && <Badge tone={message.status === "FAILED" ? "danger" : "neutral"}>{messageStatusLabel[message.status]}</Badge>}
        </span>
      </div>
      {message.hasHtml ? (
        <EmailBody workspaceId={workspaceId} message={message} from={who} />
      ) : (
        <div className="text-sm whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{message.text || <span className="text-ink-muted">(no text)</span>}</div>
      )}
      <MessageFiles workspaceId={workspaceId} files={message.attachments} onDone={onDone} />
      {message.status === "FAILED" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-danger-tint px-3 py-2 text-sm text-ink">
          <span>Not sent. {sendFailure(message.failureCode)}</span>
          {message.canRetry && (
            <Button size="sm" pending={retry.isPending} pendingLabel="Retrying…" onClick={() => retry.mutate(undefined, { onSuccess: () => onDone("Email queued again") })}>
              <RotateCw aria-hidden="true" />
              Retry
            </Button>
          )}
        </div>
      )}
      {retry.error && <ErrorState message={failureMessage(retry.error)} requestId={failureReference(retry.error)} />}
      {message.truncated && <p className="m-0 text-xs text-ink-muted">This email was shortened when it was stored.</p>}
    </article>
  );
}

function historyLine(entry: ConversationDetail["history"][number]) {
  const to = entry.to?.name;
  if (!entry.actor) return to ? `Assigned to ${to} automatically` : "Left unassigned";
  if (!to) return `${entry.actor.name} unassigned it`;
  return entry.actor.membershipId === entry.to?.membershipId ? `${entry.actor.name} took it` : `${entry.actor.name} assigned it to ${to}`;
}

function AssignmentPanel({ workspaceId, conversation, zone, onDone }: { workspaceId: string; conversation: ConversationDetail; zone: string; onDone: (message: string) => void }) {
  const assign = useConversationCommand(workspaceId, (assigneeMembershipId: string | null) =>
    communicationApi.assign(workspaceId, conversation.id, { expectedVersion: conversation.version, assigneeMembershipId }),
  );
  const status = useConversationCommand(workspaceId, (next: ConversationStatus) =>
    communicationApi.setStatus(workspaceId, conversation.id, { expectedVersion: conversation.version, status: next }),
  );
  const failure = assign.error ?? status.error;
  const failed = failure ? changeFailure(failure) : null;
  const busy = assign.isPending || status.isPending;
  const options = [
    ...conversation.assignees.map((member) => ({ value: member.membershipId, label: member.name })),
    { value: UNASSIGNED, label: "Unassigned" },
  ];
  // A former assignee is still named, though they can no longer be chosen.
  if (conversation.assignee && !options.some((option) => option.value === conversation.assignee?.membershipId)) {
    options.unshift({ value: conversation.assignee.membershipId, label: conversation.assignee.name });
  }
  const latest = conversation.history.slice(0, 3);
  return (
    <section aria-labelledby="assignment-title" className="grid content-start gap-3 rounded-surface border border-border-subtle bg-surface p-4">
      <h3 id="assignment-title" className="m-0 text-sm font-semibold text-ink">
        Assignment
      </h3>
      {conversation.canWork ? (
        <div className="grid gap-3">
          <SelectField
            id="conversation-assignee"
            label="Assigned to"
            value={conversation.assignee?.membershipId ?? UNASSIGNED}
            options={options}
            disabled={busy}
            onValueChange={(next) => {
              status.reset();
              assign.mutate(next === UNASSIGNED ? null : next, {
                onSuccess: (saved) => onDone(saved.assignee ? `Assigned to ${saved.assignee.name}` : "Conversation unassigned"),
              });
            }}
          />
          <SelectField
            id="conversation-status"
            label="Status"
            value={conversation.status}
            options={(["OPEN", "PENDING", "CLOSED"] as const).map((value) => ({ value, label: conversationStatusLabel[value] }))}
            disabled={busy}
            onValueChange={(next) => {
              assign.reset();
              status.mutate(next as ConversationStatus, { onSuccess: (saved) => onDone(`Marked ${conversationStatusLabel[saved.status].toLowerCase()}`) });
            }}
          />
          {busy && <LoadingStatus label="Saving" />}
        </div>
      ) : (
        <dl className="m-0 grid gap-2 text-sm">
          <div className="grid gap-0.5">
            <dt className="text-ink-muted">Assigned to</dt>
            <dd className="m-0 text-ink">{conversation.assignee?.name ?? "Unassigned"}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-ink-muted">Status</dt>
            <dd className="m-0 text-ink">{conversationStatusLabel[conversation.status]}</dd>
          </div>
          <p className="m-0 text-xs text-ink-muted">Only members of its inbox can assign it or change its status.</p>
        </dl>
      )}
      {failed && <ErrorState tone={failed.tone} message={failed.message} requestId={failureReference(failure)} />}
      {latest.length > 0 && (
        <div className="grid gap-1 border-t border-border-subtle pt-3">
          <h4 className="m-0 text-xs font-medium text-ink-muted">History</h4>
          <ol className="m-0 grid list-none gap-1 p-0 text-xs text-ink-muted">
            {latest.map((entry) => (
              <li key={`${entry.at}-${entry.to?.membershipId ?? "none"}`}>
                {historyLine(entry)} · <time dateTime={entry.at}>{formatInZone(entry.at, zone)}</time>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

/** The sender of a conversation from someone unknown, as a new lead starts. */
function leadPrefill(conversation: ConversationDetail): LeadPrefill {
  const sender = conversation.participants.find((person) => person.role === "FROM" && person.address !== conversation.account.address);
  if (!sender) return {};
  const words = (sender.name ?? "").trim().split(/\s+/u).filter(Boolean);
  const lastName = words.length > 0 ? words[words.length - 1] : undefined;
  return {
    email: sender.address,
    ...(lastName ? { lastName } : {}),
    ...(words.length > 1 ? { firstName: words.slice(0, -1).join(" ") } : {}),
  };
}

type Suggestion = { recordType: LinkedRecordType; id: string; name: string };

/** Records that match the conversation but are not linked. Nothing opens to anyone until a reader links one. */
function Suggestions({ title, note, records, linkingId, onLink }: { title: string; note?: string; records: readonly Suggestion[]; linkingId: string | undefined; onLink: (record: Suggestion) => void }) {
  if (records.length === 0) return null;
  return (
    <div className="grid gap-1 border-t border-border-subtle pt-3">
      <h4 className="m-0 text-xs font-medium text-ink-muted">{title}</h4>
      <ul className="m-0 grid list-none gap-1 p-0">
        {records.map((record) => {
          const Icon = recordIcon[record.recordType];
          return (
            <li key={record.id} className="flex min-w-0 items-center gap-2 text-sm">
              <Icon className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{record.name}</span>
              <span className="shrink-0 text-xs text-ink-subtle">{recordTypeLabel[record.recordType]}</span>
              <Button size="sm" variant="ghost" aria-label={`Link ${record.name}`} pending={linkingId === record.id} disabled={linkingId !== undefined} onClick={() => onLink(record)}>
                <Link2 aria-hidden="true" />
                Link
              </Button>
            </li>
          );
        })}
      </ul>
      {note && <p className="m-0 text-xs text-ink-muted">{note}</p>}
    </div>
  );
}

function LinksPanel({
  workspaceId,
  conversation,
  permissions,
  onDone,
}: {
  workspaceId: string;
  conversation: ConversationDetail;
  permissions: readonly string[];
  onDone: (message: string) => void;
}) {
  const [linking, setLinking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [prefill, setPrefill] = useState<LeadPrefill | undefined>(undefined);
  const unlink = useConversationCommand(workspaceId, (link: { id: string; name: string }) => communicationApi.unlink(workspaceId, conversation.id, link.id));
  const suggest = useConversationCommand(workspaceId, (record: Suggestion) =>
    communicationApi.link(workspaceId, conversation.id, { recordType: record.recordType, recordId: record.id }),
  );
  const failure = unlink.error ?? suggest.error;
  const linkSuggested = (record: Suggestion) => {
    unlink.reset();
    suggest.mutate(record, { onSuccess: () => onDone(`Linked ${record.name}`) });
  };
  const linkingId = suggest.isPending ? suggest.variables?.id : undefined;
  const canCreateLead = permissions.includes("leads.create");
  return (
    <section aria-labelledby="links-title" className="grid content-start gap-3 rounded-surface border border-border-subtle bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id="links-title" className="m-0 text-sm font-semibold text-ink">
          Linked records
        </h3>
        <Button size="sm" variant="ghost" onClick={() => setLinking(true)}>
          <Plus aria-hidden="true" />
          Link
        </Button>
      </div>
      {conversation.links.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">Not linked to any record yet.</p>
      ) : (
        <ul className="m-0 grid list-none gap-1 p-0">
          {conversation.links.map((link) => {
            const Icon = recordIcon[link.recordType];
            return (
              <li key={link.id} className="flex min-w-0 items-center gap-2 text-sm">
                <Icon className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
                {link.name ? (
                  <Link href={`/w/${workspaceId}${recordPath[link.recordType]}/${link.recordId}`} className="record-link min-w-0 flex-1 truncate">
                    {link.name}
                  </Link>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-ink-muted">A {recordTypeLabel[link.recordType].toLowerCase()} you can't see</span>
                )}
                <span className="shrink-0 text-xs text-ink-subtle">{recordTypeLabel[link.recordType]}</span>
                {link.name && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={`Unlink ${link.name}`}
                    disabled={unlink.isPending}
                    onClick={() => {
                      suggest.reset();
                      unlink.mutate({ id: link.id, name: link.name ?? "" }, { onSuccess: () => onDone(`Unlinked ${link.name}`) });
                    }}
                  >
                    <X aria-hidden="true" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Suggestions
        title="Same email address"
        note="Everyone who can see the record will be able to read this conversation."
        records={conversation.suggestedPeople}
        linkingId={linkingId}
        onLink={linkSuggested}
      />
      <Suggestions
        title="Suggested from the email domain"
        records={conversation.suggestedCompanies.map((company) => ({ ...company, recordType: "COMPANY" }))}
        linkingId={linkingId}
        onLink={linkSuggested}
      />
      {failure && <ErrorState message={failureMessage(failure)} requestId={failureReference(failure)} />}
      {!conversation.matched && (
        <div className="grid gap-2 border-t border-border-subtle pt-3">
          <h4 className="m-0 flex items-center gap-1.5 text-xs font-medium text-ink-muted">
            <UsersRound className="size-3.5" aria-hidden="true" />
            {conversation.suggestedPeople.length > 0 ? "Not linked yet" : "Unknown sender"}
          </h4>
          <p className="m-0 text-sm text-ink-muted">
            {canCreateLead ? "Create a lead from this email or link it to a record. Nothing is created by itself." : "Link it to a record. Nothing is created by itself."}
          </p>
          {canCreateLead && (
            <Button
              size="sm"
              className="justify-self-start"
              onClick={() => {
                setPrefill(leadPrefill(conversation));
                setCreating(true);
              }}
            >
              <UserPlus aria-hidden="true" />
              Create lead
            </Button>
          )}
        </div>
      )}
      <LinkDialog workspaceId={workspaceId} conversationId={conversation.id} open={linking} onOpenChange={setLinking} onLinked={(name) => onDone(`Linked ${name}`)} />
      {canCreateLead && (
        <LeadFormDialog
          workspaceId={workspaceId}
          open={creating}
          onOpenChange={setCreating}
          prefill={prefill}
          createWith={(body: CreateLeadBody) => communicationApi.createLead(workspaceId, conversation.id, body)}
          onCreatedWith={() => onDone("Lead created and linked")}
        />
      )}
    </section>
  );
}

/** Links the conversation to a contact, lead or company the member can see, found by a server search. */
function LinkDialog({
  workspaceId,
  conversationId,
  open,
  onOpenChange,
  onLinked,
}: {
  workspaceId: string;
  conversationId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLinked: (name: string) => void;
}) {
  const { identity } = useSession();
  const [type, setType] = useState<LinkedRecordType>("CONTACT");
  const [choice, setChoice] = useState<{ id: string; name: string } | null>(null);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [active, setActive] = useState(false);
  const [missing, setMissing] = useState<string>();
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim().slice(0, 100)), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  const search = useQuery({
    queryKey: ["identity", identity.id, "workspace", workspaceId, "conversation-link-search", type, debounced],
    queryFn: ({ signal }) => searchRecords(workspaceId, searchKind[type], debounced, signal),
    placeholderData: keepPreviousData,
    enabled: open && active,
  });
  const link = useConversationCommand(workspaceId, (input: { recordType: LinkedRecordType; recordId: string }) => communicationApi.link(workspaceId, conversationId, input));
  // Each opening starts clean.
  useEffect(() => {
    if (!open) return;
    setType("CONTACT");
    setChoice(null);
    setQuery("");
    setDebounced("");
    setActive(false);
    setMissing(undefined);
    link.reset();
  }, [open, link.reset]);
  const noun = recordTypeLabel[type].toLowerCase();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!choice) {
      setMissing(`Choose a ${noun}.`);
      document.getElementById("conversation-link-record")?.focus();
      return;
    }
    link.mutate(
      { recordType: type, recordId: choice.id },
      {
        onSuccess: () => {
          onOpenChange(false);
          onLinked(choice.name);
        },
      },
    );
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !link.isPending && onOpenChange(next)}>
      <DialogContent title="Link to a record" description="The conversation then shows on the record, for everyone who can see it." className="w-[min(32rem,calc(100vw-2rem))]">
        <form noValidate onSubmit={submit} className="grid gap-4" aria-label="Link to a record">
          {link.error !== null && <ErrorState message={failureMessage(link.error)} requestId={failureReference(link.error)} />}
          <fieldset disabled={link.isPending} className="m-0 grid min-w-0 gap-2 border-0 p-0">
            <legend className="label-required mb-1.5 p-0 text-meta font-medium text-ink">Record</legend>
            <RadioGroup
              name="conversation-link-type"
              value={type}
              onValueChange={(next) => {
                setType(next as LinkedRecordType);
                setChoice(null);
                setQuery("");
                setDebounced("");
                setMissing(undefined);
              }}
              aria-label="Kind of record"
              className="grid grid-cols-3 gap-0.5 rounded-control bg-surface-muted p-0.5"
            >
              {recordTypes.map((option) => (
                <RadioGroupOption
                  key={option}
                  value={option}
                  className="inline-flex h-8 cursor-pointer items-center justify-center rounded-inline border-0 bg-transparent px-2 font-sans text-meta font-medium text-ink-muted hover:text-ink data-[state=checked]:bg-surface data-[state=checked]:text-ink data-[state=checked]:shadow-[0_0_0_1px_var(--border-subtle)] max-md:h-10"
                >
                  {recordTypeLabel[option]}
                </RadioGroupOption>
              ))}
            </RadioGroup>
            <ComboboxField
              id="conversation-link-record"
              label={recordTypeLabel[type]}
              hideLabel
              value={choice?.id ?? ""}
              selectedLabel={choice?.name}
              onChange={(id) => {
                const option = search.data?.find((item) => item.value === id);
                setChoice(id ? { id, name: option?.label ?? "" } : null);
                setMissing(undefined);
              }}
              onQueryChange={(next) => {
                setActive(true);
                setQuery(next);
              }}
              loading={search.isFetching || query.trim().slice(0, 100) !== debounced}
              options={search.data ?? []}
              placeholder={`Choose a ${noun}`}
              searchPlaceholder={`Search ${noun === "company" ? "companies" : `${noun}s`}`}
              emptyText={search.isError ? "Records could not be loaded. Try again." : `No ${noun} you can see matches.`}
              hint="Only records you can see are listed."
              error={missing}
              required
            />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={link.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={link.isPending} pendingLabel="Linking…">
              Link
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** An internal note: stored on the conversation for everyone who can see it, and never sent (BR-COM-009). */
function NoteComposer({ workspaceId, conversationId, onDone }: { workspaceId: string; conversationId: string; onDone: (message: string) => void }) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);
  const add = useConversationCommand(workspaceId, (text: string) => communicationApi.addNote(workspaceId, conversationId, { body: text }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = addConversationNoteInput.safeParse({ body });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the note.");
      field.current?.focus();
      return;
    }
    add.mutate(parsed.data.body, {
      onSuccess: () => {
        setBody("");
        onDone("Note added");
      },
      onError: (failure) => {
        if (failure instanceof ApiFailure && failure.details.body) setError(failure.details.body);
      },
    });
  };
  const describedBy = error ? "conversation-note-error" : "conversation-note-hint";
  return (
    <form noValidate onSubmit={submit} aria-label="Add an internal note" className="grid gap-3">
      {add.error !== null && !(add.error instanceof ApiFailure && add.error.details.body) && (
        <ErrorState message={failureMessage(add.error)} requestId={failureReference(add.error)} />
      )}
      <div className="grid gap-1.5">
        <label htmlFor="conversation-note" className="label-required text-meta font-medium text-ink">
          Internal note
        </label>
        <Textarea
          id="conversation-note"
          ref={field}
          rows={3}
          value={body}
          maxLength={10_000}
          disabled={add.isPending}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => {
            setBody(event.target.value);
            if (error) setError(undefined);
          }}
        />
        {error ? (
          <p id="conversation-note-error" className="m-0 text-meta text-danger">
            {error}
          </p>
        ) : (
          <p id="conversation-note-hint" className="m-0 flex items-center gap-1 text-meta text-ink-muted">
            <Lock className="size-3" aria-hidden="true" />
            Seen by everyone who can see this conversation. Never sent.
          </p>
        )}
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" pending={add.isPending} pendingLabel="Adding…">
          Add note
        </Button>
      </div>
    </form>
  );
}
