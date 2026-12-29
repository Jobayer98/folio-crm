"use client";
import { FileText, Plus } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { BadgeSkeleton, TextSkeleton, times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { formatMoney, useDeal } from "../sales/public";
import { failureMessage, failureReference, failureScope, useMembership, useModule, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { quotesApi } from "./api";
import { useDealQuotes, useQuoteCommand } from "./queries";
import { calendarDay, quoteFailure, quoteStatus } from "./quote-labels";

/** The quotes of the deal whose page this is, and "New quote", which opens a draft for the deal's primary contact. */
export function DealQuotes() {
  const workspaceId = useWorkspaceId();
  const { dealId } = useParams<{ dealId: string }>();
  const router = useRouter();
  const deal = useDeal(workspaceId, dealId);
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const open = useModule(workspaceId, "sales_operations");
  const quotes = useDealQuotes(workspaceId, dealId, open);
  // One key per quote wanted: pressing again after a lost answer finds the quote that was made.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const create = useQuoteCommand(workspaceId, (contactId: string | null) => quotesApi.create(workspaceId, dealId, contactId ? { contactId } : {}, key));
  const canCreate = Boolean(membership.data?.permissions.includes("deals.update") && deal.data && deal.data.archivedAt === null);
  const primary = deal.data?.contacts.find((contact) => contact.isPrimary && !contact.restricted);
  const items = quotes.data?.pages.flatMap((page) => page.data) ?? [];
  const failure = quoteFailure(create.error);
  const start = () =>
    create.mutate(primary?.contactId ?? null, {
      onSuccess: (quote) => {
        setKey(crypto.randomUUID());
        router.push(`/w/${workspaceId}/quotes/${quote.id}`);
      },
    });

  if (!open) return null;
  return (
    <section aria-labelledby="deal-quotes" className="grid gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <h2 id="deal-quotes" className="m-0 text-base font-semibold">
          Quotes
        </h2>
        {canCreate && (
          <Button size="sm" pending={create.isPending || create.isSuccess} pendingLabel="Creating…" onClick={start}>
            <Plus aria-hidden="true" />
            New quote
          </Button>
        )}
      </div>
      {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
      {failureScope(quotes) === "load" ? (
        <ErrorState message={failureMessage(quotes.error)} requestId={failureReference(quotes.error)} onRetry={() => void quotes.refetch()} />
      ) : !quotes.data || !settings.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading quotes" />
          <div aria-hidden="true" className="grid">
            {times(2).map((row) => (
              <div key={row} className="grid gap-1 border-t border-border-subtle py-3 first:border-t-0 first:pt-0">
                <div className="flex items-center justify-between gap-3">
                  <TextSkeleton className="w-24" />
                  <TextSkeleton className="w-20" />
                </div>
                <div className="flex items-center gap-2">
                  <BadgeSkeleton />
                  <TextSkeleton className="w-32" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          {failureScope(quotes) === "refresh" && <RefreshFailure requestId={failureReference(quotes.error)} onRetry={() => void quotes.refetch()} />}
          {items.length === 0 ? (
            <p className="m-0 flex items-start gap-2 text-sm text-ink-muted">
              <FileText className="mt-0.5 size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
              {canCreate ? "No quotes yet. Start one from your products or typed lines." : "No quotes yet."}
            </p>
          ) : (
            <ul aria-label="Quotes" className="m-0 grid list-none p-0">
              {items.map((quote) => (
                <li key={quote.id} className="grid gap-1 border-t border-border-subtle py-3 first:border-t-0 first:pt-0 last:pb-0">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <Link href={`/w/${workspaceId}/quotes/${quote.id}`} className="record-link [overflow-wrap:anywhere]">
                      {quote.number}
                      {quote.version > 1 && ` version ${quote.version}`}
                    </Link>
                    <span className="text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{formatMoney(quote.subtotal, settings.data.currency)}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                    <Badge tone={quoteStatus[quote.status].tone}>{quoteStatus[quote.status].label}</Badge>
                    {(quote.status === "DRAFT" || quote.status === "SENT") && `Valid until ${calendarDay(quote.validUntil)}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {quotes.hasNextPage && (
            <div>
              <Button size="sm" pending={quotes.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void quotes.fetchNextPage()}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
