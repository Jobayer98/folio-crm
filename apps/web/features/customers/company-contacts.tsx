"use client";
import { contactName } from "@folio/contracts/customers";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { ApiFailure, failureMessage, failureReference, failureScope } from "../tenancy/public";
import type { Company } from "./api";
import { ContactFormDialog } from "./contact-form";
import { useCompanyContacts } from "./queries";
import { TextSkeleton, times, widthAt } from "../../components/shared/skeletons";

/**
 * A company's contacts: the active contacts the viewer can see, 20 at a time, with no count anywhere, so the hidden
 * ones are never hinted at. "New contact" pre-selects the company while it is active (a new link to an archived company
 * is refused).
 */
export function CompanyContacts({
  workspaceId,
  company,
  canCreate,
  onCreated,
}: {
  workspaceId: string;
  company: Company;
  canCreate: boolean;
  onCreated: (message: string) => void;
}) {
  const contacts = useCompanyContacts(workspaceId, company.id);
  const [creating, setCreating] = useState(false);
  const preset = useMemo(() => ({ id: company.id, name: company.name }), [company.id, company.name]);
  const rows = (contacts.data?.pages ?? []).flatMap((page) => page.data);
  const offerCreate = canCreate && !company.archivedAt;
  return (
    <section aria-labelledby="company-contacts" className="grid gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="company-contacts" className="m-0 text-base font-semibold">
          Contacts
        </h2>
        {offerCreate && (
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            New contact
          </Button>
        )}
      </div>
      {failureScope(contacts) === "refresh" && (
        <RefreshFailure requestId={failureReference(contacts.error)} onRetry={() => void contacts.refetch()} />
      )}
      {failureScope(contacts) === "load" ? (
        <ErrorState
          message={failureMessage(contacts.error)}
          requestId={contacts.error instanceof ApiFailure ? contacts.error.requestId : undefined}
          onRetry={() => void contacts.refetch()}
        />
      ) : contacts.isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <LoadingStatus label="Loading contacts" />
          <ContactRowsSkeleton />
        </div>
      ) : rows.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">No contacts you can see at this company.</p>
      ) : (
        <>
          <ul className="m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0">
            {rows.map((contact) => (
              <li key={contact.id} className="grid gap-0.5 border-t border-border-subtle px-4 py-3 first:border-t-0">
                <Link href={`/w/${workspaceId}/contacts/${contact.id}`} className="record-link">
                  {contactName(contact)}
                </Link>
                {(contact.jobTitle || contact.email) && (
                  <span className="text-sm text-ink-muted [overflow-wrap:anywhere]">
                    {[contact.jobTitle, contact.email].filter(Boolean).join(" · ")}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {contacts.hasNextPage && (
            <div>
              <Button onClick={() => void contacts.fetchNextPage()} pending={contacts.isFetchingNextPage} pendingLabel="Loading…">
                Show more
              </Button>
            </div>
          )}
        </>
      )}
      <ContactFormDialog
        workspaceId={workspaceId}
        company={preset}
        open={creating}
        onOpenChange={setCreating}
        onSaved={() => onCreated("Contact created.")}
      />
    </section>
  );
}

/** Two contacts: a name over their job title and email. */
export function ContactRowsSkeleton() {
  return (
    <div aria-hidden="true" className="grid overflow-hidden rounded-surface border border-border-subtle bg-surface">
      {times(2).map((row) => (
        <div key={row} className="grid gap-0.5 border-t border-border-subtle px-4 py-3 first:border-t-0">
          <TextSkeleton className={widthAt(row + 1)} />
          <TextSkeleton className="w-52" />
        </div>
      ))}
    </div>
  );
}
