"use client";
import { useQuery } from "@tanstack/react-query";
import { ReceiptText } from "lucide-react";
import Link from "next/link";
import { ErrorState, Loading, Panel, RefreshFailure, Skeleton, State } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { date, money, number } from "../../lib/format";
import { InvoiceBadge, invoiceName } from "./data";

const LATEST = 5;

/** The newest invoices of one business. For those who may see invoices. */
export function BusinessInvoices({ businessId, name }: { businessId: string; name: string }) {
  const query = useQuery({
    queryKey: ["business-invoices", businessId],
    queryFn: ({ signal }) => api<Schema["OperatorInvoiceListResponse"]>("GET", `billing/invoices?businessId=${businessId}&limit=${LATEST}`, { signal }),
  });
  const answer = query.data;
  return (
    <Panel
      title="Latest invoices"
      flush
      {...(answer && answer.total > LATEST && { footer: <Link className="small" href={`/billing/invoices?search=${encodeURIComponent(name)}`}>All {number(answer.total)} invoices</Link> })}
    >
      {answer && query.isError && (
        <div className="panel-body">
          <RefreshFailure what="The invoices" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        </div>
      )}
      {!answer && query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : !answer ? (
        <div className="panel-body">
          <Loading>
            {[72, 64, 76].map((width) => (
              <Skeleton key={width} width={`${width}%`} height={18} />
            ))}
          </Loading>
        </div>
      ) : answer.data.length === 0 ? (
        <State icon={ReceiptText} title="No invoices yet">
          The first one comes with the first paid period.
        </State>
      ) : (
        <ul className="list">
          {answer.data.map((invoice) => (
            <li key={invoice.id}>
              <Link className="row-link" href={`/billing/invoices/${invoice.id}`}>
                <span className="grow">
                  <span className="medium">{invoiceName(invoice.number)}</span>
                  <span className="xsmall muted block">Issued {date(invoice.issuedAt)}</span>
                </span>
                <InvoiceBadge status={invoice.status} />
                <span className="num nowrap">{money(invoice.totalMinor, invoice.currency)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
