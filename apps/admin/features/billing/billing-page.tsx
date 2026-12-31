"use client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CircleCheck, ReceiptText, Undo2 } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";
import { ChartPanel } from "../../components/chart-panel";
import { CurrencySwitch } from "../../components/currency-switch";
import { type DayRange, rangeFrom, rangeQuery } from "../../components/range";
import { RangeControl } from "../../components/range-control";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { Callout, LinkTabs, type Metric, Metrics, PageHeader, Person, RefreshFailure } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { date, dateTime, money, moneyShort, monthName, number, plural, relative } from "../../lib/format";
import { Page } from "../shell/public";
import { useBillingActions } from "./actions";
import { InvoiceBadge, type InvoiceSummary, type Payment, PaymentBadge, type Refund, RefundBadge, failureWords, invoiceName, invoiceStatuses, methodText, paymentStatuses, refundStates } from "./data";

const tabs = {
  transactions: { label: "Transactions", href: "/billing" },
  invoices: { label: "Invoices", href: "/billing/invoices" },
  failed: { label: "Failed payments", href: "/billing/failed" },
  refunds: { label: "Refunds", href: "/billing/refunds" },
} as const;
export type BillingTab = keyof typeof tabs;
const none = <span className="muted">—</span>;
const invoiceHref = ({ invoiceId }: { invoiceId: string | null }) => `/billing/invoices/${invoiceId}`;
const optionsOf = (choices: Record<string, { label: string }>) => Object.entries(choices).map(([value, { label }]) => ({ value, label }));

/** What the platform collected, what it did not, and what went back. */
export function BillingPage({ tab }: { tab: BillingTab }) {
  const content: Record<BillingTab, ReactNode> = { transactions: <Transactions />, invoices: <Invoices />, failed: <Failed />, refunds: <Refunds /> };
  return (
    <Page title={tabs[tab].label} permission="billing.view" {...(tab !== "transactions" && { parent: { label: "Billing & Transactions", href: "/billing" } })}>
      {content[tab]}
    </Page>
  );
}

const Header = ({ tab, actions }: { tab: BillingTab; actions?: ReactNode }) => (
  <>
    <PageHeader title="Billing & Transactions" description="Payments collected by the platform. A failed payment does not suspend a business by itself." actions={actions} />
    <LinkTabs label="Billing sections" current={tabs[tab].href} tabs={Object.values(tabs)} />
  </>
);

const paymentTable: TableConfig<Payment> = {
  label: "Transactions",
  path: "billing/payments",
  exportName: "payments",
  defaultSort: "-time",
  defaultSize: 25,
  search: "Search business or invoice",
  dateLabel: "Date",
  rowKey: ({ id }) => id,
  rowName: ({ businessName, invoiceNumber }) => `${businessName}, ${invoiceName(invoiceNumber)}`,
  empty: { icon: ReceiptText, title: "No payments yet", text: "Every charge Stripe makes for a subscription appears here." },
  columns: [
    { key: "business", label: "Business", sort: "business", render: (row) => <Person square name={row.businessName} detail={methodText(row)} /> },
    { key: "invoice", label: "Invoice", sort: "invoice", render: ({ invoiceId, invoiceNumber }) => (invoiceId ? <Link className="nowrap" href={invoiceHref({ invoiceId })}>{invoiceName(invoiceNumber)}</Link> : none) },
    { key: "amount", label: "Amount", sort: "amount", numeric: true, render: ({ amountMinor, currency }) => money(amountMinor, currency) },
    { key: "refunded", label: "Refunded", numeric: true, render: ({ refundedMinor, currency }) => (refundedMinor ? money(refundedMinor, currency) : none) },
    { key: "status", label: "Payment", sort: "status", render: ({ status, refundOpen }) => (refundOpen ? <RefundBadge state="UNKNOWN" /> : <PaymentBadge status={status} />) },
    { key: "reason", label: "Failure", hidden: true, render: ({ failureCode }) => (failureCode ? failureWords(failureCode) : none) },
    { key: "time", label: "Date", sort: "time", render: ({ occurredAt }) => <span className="nowrap">{dateTime(occurredAt)}</span> },
  ],
};
const paymentSpec = specOf(paymentTable, ["status"]);
const paymentFilters: Filter[] = [{ name: "status", label: "Status", options: optionsOf(paymentStatuses) }];

/** The days of the figures stand beside those of the list in the address, so each keeps its own. */
const own = { date: "period", from: "periodFrom", to: "periodTo" } as const;
function useOwnRange() {
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const range = rangeFrom(new URLSearchParams(Object.entries(own).map(([name, key]) => [name, search.get(key) ?? ""])));
  const change = (next: Pick<DayRange, "date" | "from" | "to">) => {
    const chosen = new URLSearchParams(rangeQuery(next));
    const query = new URLSearchParams(search);
    for (const [name, key] of Object.entries(own)) {
      const value = chosen.get(name);
      if (value) query.set(key, value);
      else query.delete(key);
    }
    router.replace(query.size ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  return { range, change };
}

function Transactions() {
  const { paymentMenu, dialog } = useBillingActions();
  const { range, change } = useOwnRange();
  const [chosen, setChosen] = useState<string>();
  const query = useQuery({
    queryKey: ["billing-revenue", range.from, range.to],
    queryFn: ({ signal }) => api<Schema["OperatorRevenueResponse"]>("GET", `billing/revenue?from=${range.from}&to=${range.to}`, { signal }),
    enabled: !range.problem,
    placeholderData: keepPreviousData,
  });
  const currencies = query.data?.data.currencies;
  const shown = currencies?.find(({ currency }) => currency === chosen) ?? currencies?.[0];
  const currency = shown?.currency ?? "USD";
  return (
    <>
      <Header
        tab="transactions"
        actions={
          <>
            {currencies && currencies.length > 1 && <CurrencySwitch currencies={currencies.map((one) => one.currency)} chosen={currency} onChange={setChosen} />}
            <RangeControl range={range} onChange={change} />
          </>
        }
      />
      {range.problem && <Callout tone="danger">{range.problem}</Callout>}
      {query.isError && <RefreshFailure what="The figures" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
      {(currencies || (!query.isError && !range.problem)) && (
        <div className="stack-lg" aria-busy={query.isPlaceholderData}>
          <Metrics label="Payments in numbers" items={metricsOf(shown, query.data?.data.range, currencies !== undefined)} />
          <ChartPanel
            title="Net revenue collected"
            description="Payments less refunds and disputes that are open or lost, by calendar month in UTC. This month is incomplete."
            series={currencies && (shown?.months.some(({ collectedMinor, refundedMinor, disputedMinor }) => collectedMinor || refundedMinor || disputedMinor) ? [{ label: "Net revenue", values: shown.months.map(({ netMinor }) => netMinor) }] : [])}
            times={(shown?.months ?? []).map(({ month }) => monthName(month))}
            period="last 12 months"
            timeLabel="Month"
            format={(value) => money(value, currency)}
            axis={(value) => moneyShort(value, currency)}
            atLeast={100}
            kind="bar"
            empty={{ title: "Nothing collected yet", text: "The chart starts with the first payment." }}
          />
        </div>
      )}
      <DataTable config={{ ...paymentTable, rowActions: paymentMenu }} spec={paymentSpec} filters={paymentFilters} />
      {dialog}
    </>
  );
}

function metricsOf(figures: Schema["OperatorNetRevenueCurrency"] | undefined, range: Schema["OperatorRevenueRange"] | undefined, known: boolean): Metric[] {
  const names = ["Collected", "Refunded", "Disputed", "Failed attempts", "Outstanding now"];
  if (!figures || !range) return names.map((label) => ({ label, value: known ? null : undefined, ...(known && { hint: "Nothing billed yet" }) }));
  const { currency, collectedMinor, refundedMinor, disputedMinor, failed, failedMinor, outstanding, outstandingMinor } = figures;
  const days = range.from === range.to ? date(range.from) : `${date(range.from)} to ${date(range.to)}`;
  return [
    { label: "Collected", value: money(collectedMinor, currency), hint: days },
    { label: "Refunded", value: money(refundedMinor, currency), hint: days },
    { label: "Disputed", value: money(disputedMinor, currency), hint: "Open or lost", href: "/billing?status=DISPUTED,DISPUTE_LOST" },
    { label: "Failed attempts", value: failed, hint: `${money(failedMinor, currency)} attempted`, href: "/billing/failed" },
    { label: "Outstanding now", value: money(outstandingMinor, currency), hint: plural(outstanding, "open invoice"), href: "/billing/invoices?status=OPEN" },
  ];
}

const invoiceTable: TableConfig<InvoiceSummary> = {
  label: "Invoices",
  path: "billing/invoices",
  exportName: "invoices",
  defaultSort: "-issued",
  defaultSize: 25,
  search: "Search invoice or business",
  dateLabel: "Issued",
  rowKey: ({ id }) => id,
  rowName: (row) => invoiceName(row.number),
  rowHref: ({ id }) => `/billing/invoices/${id}`,
  empty: { icon: ReceiptText, title: "No invoices yet", text: "Stripe issues one for every paid period of a subscription." },
  columns: [
    { key: "number", label: "Invoice", sort: "number", render: (row) => <strong className="medium nowrap">{invoiceName(row.number)}</strong> },
    { key: "business", label: "Business", sort: "business", render: ({ businessName }) => businessName },
    { key: "amount", label: "Amount", sort: "amount", numeric: true, render: ({ totalMinor, currency }) => money(totalMinor, currency) },
    { key: "status", label: "Status", sort: "status", render: ({ status }) => <InvoiceBadge status={status} /> },
    { key: "issued", label: "Issued", sort: "issued", render: ({ issuedAt }) => <span className="nowrap">{date(issuedAt)}</span> },
    { key: "due", label: "Due", sort: "due", render: ({ dueAt }) => (dueAt ? <span className="nowrap">{date(dueAt)}</span> : none) },
    { key: "paid", label: "Paid", sort: "paid", render: ({ paidAt }) => (paidAt ? <span className="nowrap">{date(paidAt)}</span> : none) },
  ],
};
const invoiceSpec = specOf(invoiceTable, ["status"]);
const invoiceFilters: Filter[] = [{ name: "status", label: "Status", options: optionsOf(invoiceStatuses) }];

function Invoices() {
  const { invoiceMenu, dialog } = useBillingActions();
  return (
    <>
      <Header tab="invoices" />
      <DataTable config={{ ...invoiceTable, rowActions: invoiceMenu }} spec={invoiceSpec} filters={invoiceFilters} />
      {dialog}
    </>
  );
}

const failedTable: TableConfig<InvoiceSummary> = {
  label: "Failed payments",
  path: "billing/failed-payments",
  exportName: "failed-payments",
  defaultSort: "-failed",
  defaultSize: 25,
  search: "Search business or invoice",
  rowKey: ({ id }) => id,
  rowName: (row) => invoiceName(row.number),
  rowHref: ({ id }) => `/billing/invoices/${id}`,
  empty: { icon: CircleCheck, title: "No failed payments", text: "No open invoice has a payment that failed." },
  columns: [
    { key: "business", label: "Business", sort: "business", render: (row) => <Person square name={row.businessName} detail={invoiceName(row.number)} /> },
    { key: "amount", label: "Amount", sort: "amount", numeric: true, render: ({ dueMinor, currency }) => money(dueMinor, currency) },
    { key: "reason", label: "Last failure", render: ({ failureCode, retryAskedAt }) => (retryAskedAt ? <RefundBadge state="UNKNOWN" /> : failureWords(failureCode)) },
    { key: "attempts", label: "Attempts", sort: "attempts", numeric: true, render: ({ attempts }) => number(attempts) },
    { key: "failed", label: "Last tried", sort: "failed", render: ({ failedAt }) => (failedAt ? <span className="nowrap">{relative(failedAt)}</span> : none) },
    { key: "next", label: "Next try", sort: "next", render: ({ nextAttemptAt }) => (nextAttemptAt ? <span className="nowrap">{dateTime(nextAttemptAt)}</span> : <span className="muted">None planned</span>) },
  ],
};
const failedSpec = specOf(failedTable, []);

function Failed() {
  const { invoiceMenu, dialog } = useBillingActions();
  return (
    <>
      <Header tab="failed" />
      <Callout tone="neutral">Stripe tries again by itself on the days set in its account. An invoice leaves this list once it is paid or canceled.</Callout>
      <DataTable config={{ ...failedTable, rowActions: invoiceMenu }} spec={failedSpec} filters={[]} />
      {dialog}
    </>
  );
}

const refundTable: TableConfig<Refund> = {
  label: "Refunds",
  path: "billing/refunds",
  exportName: "refunds",
  defaultSort: "-time",
  defaultSize: 25,
  search: "Search business, invoice or reason",
  dateLabel: "Date",
  rowKey: ({ id }) => id,
  rowName: ({ businessName, invoiceNumber }) => `${businessName}, ${invoiceName(invoiceNumber)}`,
  empty: { icon: Undo2, title: "No refunds yet", text: "Money that goes back to a business appears here." },
  columns: [
    { key: "business", label: "Business", sort: "business", render: ({ businessName }) => <strong className="medium">{businessName}</strong> },
    { key: "invoice", label: "Payment of", render: ({ invoiceId, invoiceNumber }) => (invoiceId ? <Link className="nowrap" href={invoiceHref({ invoiceId })}>{invoiceName(invoiceNumber)}</Link> : none) },
    { key: "amount", label: "Amount", sort: "amount", numeric: true, render: ({ amountMinor, currency }) => money(amountMinor, currency) },
    { key: "reason", label: "Reason", render: ({ reason }) => reason ?? <span className="muted">Made at Stripe</span> },
    { key: "by", label: "Issued by", render: ({ requestedBy }) => requestedBy ?? none },
    { key: "state", label: "State", sort: "state", render: ({ state }) => <RefundBadge state={state} /> },
    { key: "why", label: "Failure", hidden: true, render: ({ failureCode }) => (failureCode ? failureWords(failureCode) : none) },
    { key: "time", label: "Date", sort: "time", render: ({ occurredAt }) => <span className="nowrap">{date(occurredAt)}</span> },
  ],
};
const refundSpec = specOf(refundTable, ["state"]);
const refundFilters: Filter[] = [{ name: "state", label: "State", options: optionsOf(refundStates) }];

const Refunds = () => (
  <>
    <Header tab="refunds" />
    <DataTable config={refundTable} spec={refundSpec} filters={refundFilters} />
  </>
);
