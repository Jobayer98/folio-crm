"use client";
import { Mails } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PersonSkeleton, TextSkeleton, times } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { ApiFailure, failureMessage, failureReference, failureScope, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { useTicket } from "../tickets/public";
import { byTime, MessageCard } from "./conversation-pane";
import { useConversation, useConversationSignal } from "./queries";

/** How many of the latest messages a ticket shows; the rest are in the inbox. */
const SHOWN = 5;

/** The latest messages of the conversation behind the ticket whose page this is. Answering happens in the inbox. */
export function TicketConversation() {
  const workspaceId = useWorkspaceId();
  const { ticketId } = useParams<{ ticketId: string }>();
  const conversationId = useTicket(workspaceId, ticketId).data?.ticket.conversation?.id ?? null;
  const settings = useWorkspaceSettings(workspaceId);
  const query = useConversation(workspaceId, conversationId);
  useConversationSignal(workspaceId);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const zone = settings.data?.timezone;
  const messages = [...(query.data?.messages ?? [])].sort(byTime);
  const earlier = messages.length > SHOWN || Boolean(query.data?.messagesBefore);
  const missing = query.error instanceof ApiFailure && query.error.status === 404;
  return (
    <section aria-labelledby="ticket-conversation" className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <h2 id="ticket-conversation" className="m-0 text-sm font-semibold">
          Conversation
        </h2>
        {earlier && conversationId && (
          <Button asChild size="sm" variant="ghost">
            <Link href={`/w/${workspaceId}/inbox?conversation=${conversationId}`}>
              <Mails aria-hidden="true" />
              See earlier messages
            </Link>
          </Button>
        )}
      </div>
      {failureScope(query) === "refresh" && <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />}
      {failureScope(query) === "load" ? (
        missing ? (
          <ErrorState tone="warning" message="This conversation isn't available. It may have been removed, or you can no longer see it." />
        ) : (
          <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
        )
      ) : !query.data || !zone ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading conversation" />
          <div aria-hidden="true" className="grid gap-3">
            {times(2).map((place) => (
              <div key={place} className="grid gap-3 rounded-surface border border-border-subtle px-4 py-3">
                <PersonSkeleton className="w-40" />
                <TextSkeleton className="w-4/5" />
              </div>
            ))}
          </div>
        </div>
      ) : messages.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">No messages are kept for this conversation.</p>
      ) : (
        <ol aria-label="Latest messages and notes" className="m-0 grid min-w-0 list-none gap-3 p-0">
          {messages.slice(-SHOWN).map((message) => (
            <li key={message.id} className="min-w-0">
              <MessageCard workspaceId={workspaceId} message={message} zone={zone} onDone={setToast} />
            </li>
          ))}
        </ol>
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </section>
  );
}
