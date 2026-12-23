"use client";
import { Download, ReceiptText } from "lucide-react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { BadgeSkeleton, TextSkeleton, times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { formatDay } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import type { BillingInvoice } from "./api";
import { formatMinor, invoiceBadge } from "./labels";
import { useInvoices } from "./queries";

const panel = "min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface";

export function InvoicesSkeleton() {
  return (
    <div aria-hidden="true" className={panel}>
      {times(3).map((row) => (
        <div key={row} className="flex items-center justify-between gap-4 border-t border-border-subtle px-4 py-3 first:border-t-0">
          <TextSkeleton className="w-28" />
          <TextSkeleton className="w-20" />
          <BadgeSkeleton />
        </div>
      ))}
    </div>
  );
}

/** The latest invoices. They come from the payment provider, so they can fail while the rest of the page works. */
export function Invoices({ zone, trial }: { zone: string; trial: boolean }) {
  const invoices = useInvoices(useWorkspaceId());
  const rows = invoices.data;
  return (
    <section aria-labelledby="billing-invoices" className="grid min-w-0 gap-3">
      <h3 id="billing-invoices" className="m-0 text-base font-semibold text-ink">
        Invoices
      </h3>
      {failureScope(invoices) === "refresh" && <RefreshFailure requestId={failureReference(invoices.error)} onRetry={() => void invoices.refetch()} />}
      {failureScope(invoices) === "load" ? (
        <ErrorState message={failureMessage(invoices.error)} requestId={failureReference(invoices.error)} onRetry={() => void invoices.refetch()} />
      ) : !rows ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading invoices" />
          <InvoicesSkeleton />
        </div>
      ) : rows.length === 0 ? (
        <div className={`grid justify-items-center gap-2 px-6 py-10 text-center ${panel}`}>
          <ReceiptText className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
          <h4 className="m-0 text-base font-semibold text-ink">No invoices yet</h4>
          <p className="m-0 text-sm text-ink-muted">{trial ? "The first one appears when you pay for a plan." : "Invoices for Folio appear here."}</p>
        </div>
      ) : (
        <InvoiceTable rows={rows} zone={zone} />
      )}
    </section>
  );
}

const cell = "px-4 py-3 max-md:p-0";
const heading = "px-4 py-2.5 font-medium";

function InvoiceTable({ rows, zone }: { rows: readonly BillingInvoice[]; zone: string }) {
  return (
    <div className={panel}>
      <table aria-label="Invoices" className="w-full border-collapse text-left text-sm max-md:block">
        <thead className="text-xs text-ink-subtle max-md:sr-only">
          <tr>
            <th scope="col" className={heading}>Invoice</th>
            <th scope="col" className={heading}>Date</th>
            <th scope="col" className={`${heading} text-right`}>Amount</th>
            <th scope="col" className={heading}>Status</th>
            <th scope="col" className={heading}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="max-md:block">
          {rows.map((invoice) => {
            const badge = invoiceBadge[invoice.status];
            const day = formatDay(invoice.issuedAt, zone);
            return (
              <tr
                key={`${invoice.number}-${invoice.issuedAt}`}
                className="border-t border-border-subtle align-middle max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3 max-md:first:border-t-0"
              >
                <td className={`${cell} font-medium text-ink tabular-nums [overflow-wrap:anywhere]`}>{invoice.number ?? "No number yet"}</td>
                <td className={`${cell} text-ink-muted tabular-nums max-md:order-3`}>{day}</td>
                <td className={`${cell} text-right text-ink tabular-nums max-md:order-2`}>{formatMinor(invoice.totalMinor, invoice.currency)}</td>
                <td className={`${cell} max-md:order-4 max-md:text-right`}>
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                </td>
                <td className={`${cell} text-right max-md:order-5 max-md:col-span-2 max-md:text-left`}>
                  {invoice.pdfUrl && (
                    <Button size="sm" asChild>
                      <a href={invoice.pdfUrl} target="_blank" rel="noreferrer" aria-label={`PDF of invoice ${invoice.number ?? day} (opens in a new tab)`}>
                        <Download aria-hidden="true" />
                        PDF
                      </a>
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
