"use client";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { BadgeSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { focusLost } from "../../lib/focus";
import { failureMessage, failureReference, failureScope } from "../tenancy/public";
import { ticketPriority, ticketStatus } from "./labels";
import { useConversationTicket, useTicketSignal } from "./queries";
import { type FromConversation, TicketFormDialog } from "./ticket-form";

/** The ticket of a conversation, or the way to make one. After a closed ticket the next one follows it. */
export function ConversationTicketPanel({
  workspaceId,
  conversation,
  permissions,
  onDone,
}: {
  workspaceId: string;
  conversation: FromConversation;
  permissions: readonly string[];
  onDone: (message: string) => void;
}) {
  const query = useConversationTicket(workspaceId, conversation.id);
  useTicketSignal(workspaceId);
  const [creating, setCreating] = useState(false);
  const createButton = useRef<HTMLButtonElement>(null);
  const ticket = query.data;
  // The new ticket takes the place of the button that made it, and the focus with it.
  const link = useRef<HTMLAnchorElement>(null);
  const made = useRef<string | null>(null);
  useEffect(() => {
    if (!made.current || ticket?.id !== made.current) return;
    made.current = null;
    if (focusLost()) link.current?.focus();
  }, [ticket?.id]);
  // Without a linked contact the requester has to be picked, which needs to see contacts.
  const canCreate = permissions.includes("tickets.write") && (conversation.hasContact || permissions.includes("contacts.read"));
  const offer = canCreate && ticket !== undefined && (ticket === null || ticket.status === "CLOSED");
  return (
    <section aria-labelledby="ticket-title" className="grid content-start gap-3 rounded-surface border border-border-subtle bg-surface p-4">
      <h3 id="ticket-title" className="m-0 text-sm font-semibold text-ink">
        Ticket
      </h3>
      {failureScope(query) === "refresh" && <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />}
      {failureScope(query) === "load" ? (
        <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
      ) : ticket === undefined ? (
        <div aria-busy="true" className="grid gap-2">
          <LoadingStatus label="Loading ticket" />
          <TextSkeleton className="w-40" />
          <BadgeSkeleton />
        </div>
      ) : ticket ? (
        <div className="grid justify-items-start gap-2 text-sm [overflow-wrap:anywhere]">
          <Link ref={link} href={`/w/${workspaceId}/tickets/${ticket.id}`} className="record-link">
            {ticket.number} {ticket.subject}
          </Link>
          <span className="flex flex-wrap items-center gap-2 text-ink-muted">
            <Badge tone={ticketStatus[ticket.status].tone}>{ticketStatus[ticket.status].label}</Badge>
            <Badge tone={ticketPriority[ticket.priority].tone}>{ticketPriority[ticket.priority].label}</Badge>
            {ticket.assignee?.name ?? "Unassigned"}
          </span>
        </div>
      ) : (
        <p className="m-0 text-sm text-ink-muted">{canCreate ? "Track this conversation as a customer problem until it is solved." : "This conversation has no ticket you can see."}</p>
      )}
      {offer && (
        <Button ref={createButton} size="sm" className="justify-self-start" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" />
          Create ticket
        </Button>
      )}
      {creating && (
        <TicketFormDialog
          workspaceId={workspaceId}
          conversation={conversation}
          returnFocusTo={createButton}
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            made.current = saved.id;
            onDone(`Ticket ${saved.number} is linked to this conversation.`);
          }}
        />
      )}
    </section>
  );
}
