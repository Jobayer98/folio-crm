"use client";
import { Mail, Plus } from "lucide-react";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { useRecordEmail } from "../../components/shared/record-tabs";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { LinkedRecordType } from "./api";
import { NewEmailDialog } from "./email-composer";
import { ConversationRow, ListSkeleton } from "./inbox";
import { useConversationList, useConversationSignal, useSendingAccounts } from "./queries";

const kinds = { contactId: "CONTACT", companyId: "COMPANY", leadId: "LEAD", dealId: "DEAL" } as const;
const files = {
  CONTACT: { type: "contacts", label: "This contact" },
  COMPANY: { type: "companies", label: "This company" },
  LEAD: { type: "leads", label: "This lead" },
  DEAL: { type: "deals", label: "This deal" },
} as const;

/**
 * The conversations of the record whose page this is, among those the member may see, and "New email", which links the
 * new conversation to the record. A deal shows the conversations of its contacts: email is with people, not with deals.
 */
export function RecordEmails() {
  const workspaceId = useWorkspaceId();
  const params = useParams<Record<string, string>>();
  const [name] = (Object.keys(kinds) as Array<keyof typeof kinds>).filter((key) => params[key]);
  const recordType = name ? kinds[name] : "CONTACT";
  const recordId = (name && params[name]) || "";
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const can = (permission: string) => Boolean(membership.data?.permissions.includes(permission));
  const allowed = can("conversations.read") && recordId !== "";
  const list = useConversationList(workspaceId, { recordType, recordId }, allowed);
  const sending = useSendingAccounts(workspaceId, can("conversations.reply"));
  useConversationSignal(workspaceId);
  const email = useRecordEmail();
  const [writing, setWriting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const zone = settings.data?.timezone;
  const items = list.data?.pages.flatMap((page) => page.data) ?? [];
  const canWrite = Boolean(sending.data && sending.data.length > 0);

  if (membership.data && !allowed) return <p className="m-0 text-sm text-ink-muted">Your role in this workspace can't see conversations.</p>;
  return (
    <section aria-labelledby="record-emails-title" className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <h2 id="record-emails-title" className="m-0 text-base font-semibold text-ink">
          Emails
        </h2>
        {canWrite && (
          <Button size="sm" onClick={() => setWriting(true)}>
            <Plus aria-hidden="true" />
            New email
          </Button>
        )}
      </div>
      {failureScope(list) === "load" ? (
        <ErrorState message={failureMessage(list.error)} requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />
      ) : !list.data || !zone ? (
        <div aria-busy="true" className="-mx-5 -mb-5 border-t border-border-subtle">
          <LoadingStatus label="Loading emails" />
          <ListSkeleton />
        </div>
      ) : (
        <>
          {failureScope(list) === "refresh" && <RefreshFailure requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />}
          {items.length === 0 ? (
            <div className="grid justify-items-center gap-2 px-6 py-8 text-center">
              <Mail className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
              <h3 className="m-0 text-base font-semibold text-ink">No emails yet</h3>
              <p className="m-0 max-w-sm text-sm text-ink-muted">
                {recordType === "DEAL" ? "Emails with this deal's contacts show here." : "Emails linked to this record show here."}
              </p>
            </div>
          ) : (
            <ul aria-label="Conversations" className="-mx-5 -mb-5 grid min-w-0 list-none border-t border-border-subtle p-0">
              {items.map((item) => (
                <ConversationRow key={item.id} item={item} href={`/w/${workspaceId}/inbox?conversation=${item.id}`} zone={zone} now={now} />
              ))}
              {list.hasNextPage && (
                <li className="border-t border-border-subtle p-3">
                  <Button className="w-full" pending={list.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void list.fetchNextPage()}>
                    Show more
                  </Button>
                </li>
              )}
            </ul>
          )}
        </>
      )}
      {writing && sending.data && (
        <NewEmailDialog
          workspaceId={workspaceId}
          accounts={sending.data}
          to={email}
          // Emails link to people and companies. On a deal, the address written to finds the contact.
          {...(recordType === "DEAL" ? {} : { record: { recordType: recordType satisfies LinkedRecordType, recordId } })}
          sources={[{ ...files[recordType], id: recordId }]}
          onClose={() => setWriting(false)}
          onSent={() => {
            setWriting(false);
            setToast("Email queued");
          }}
        />
      )}
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </section>
  );
}
