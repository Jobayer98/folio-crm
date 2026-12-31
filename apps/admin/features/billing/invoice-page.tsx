"use client";
import { Check, Clock, Download, RotateCw, Scale, Send, Undo2, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useToast } from "../../components/overlays";
import { Button, Callout, ErrorState, KeyValues, NotFoundState, PageHeader, Panel, RefreshFailure, State, Timeline } from "../../components/ui";
import { type Schema, api, failureText, isMissing } from "../../lib/api";
import { date, dateTime, money } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { canRefund, canRetry, useBillingActions } from "./actions";
import { type Dispute, DisputeBadge, type Invoice, InvoiceBadge, type Payment, PaymentBadge, RefundBadge, failureWords, invoiceName, methodText, objectionWords, useInvoice } from "./data";

/** One invoice: what was billed, how it was paid and what went back. */
export function InvoicePage() {
  const { invoiceId } = useParams<{ invoiceId: string }>();
  const { can } = useSession();
  const query = useInvoice(invoiceId, can("billing.view"));
  const invoice = query.data;
  return (
    <Page title={invoice ? `Invoice ${invoiceName(invoice.number)}` : "Invoice"} permission="billing.view" parent={{ label: "Invoices", href: "/billing/invoices" }}>
      {invoice ? (
        <>
          {query.isError && <RefreshFailure what="This invoice" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Details invoice={invoice} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Invoice" back="/billing/invoices" backLabel="Back to invoices" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Details({ invoice }: { invoice: Invoice }) {
  const { manage, refund, retry, email, dialog } = useBillingActions();
  const { id, number, businessName, status, issuedAt, payments, retryAskedAt, disputes } = invoice;
  const awaited = (state: Dispute["state"]) => disputes.flatMap((one) => (one.state === state && one.respondBy) || []).sort()[0];
  const [answerBy, replyBy] = [awaited("OPEN"), awaited("INQUIRY")];
  const refundable = payments.find(canRefund);
  const waiting = payments.some(({ refundOpen }) => refundOpen);
  return (
    <>
      <PageHeader
        title={`Invoice ${invoiceName(number)}`}
        description={`${businessName}, issued ${date(issuedAt)}`}
        badges={<InvoiceBadge status={status} />}
        actions={
          <>
            <DownloadButton id={id} />
            {manage && (
              <Button icon={Send} onClick={() => email(invoice)}>
                Email copy
              </Button>
            )}
            {manage && canRetry(invoice) && (
              <Button icon={RotateCw} variant="primary" onClick={() => retry(invoice)}>
                Retry payment
              </Button>
            )}
            {manage && refundable && (
              <Button icon={Undo2} variant="danger-soft" onClick={() => refund(refundable)}>
                Refund
              </Button>
            )}
          </>
        }
      />
      {retryAskedAt && <Callout tone="warning">A payment was tried on {dateTime(retryAskedAt)} and Stripe has not said how it ended. This page shows the result by itself.</Callout>}
      {waiting && <Callout tone="warning">A refund was asked for and Stripe has not confirmed it. This page shows the result by itself. Until then the payment cannot be refunded again.</Callout>}
      {answerBy && <Callout tone="warning">The customer objected to this payment at the bank. Answer in Stripe’s dashboard by {dateTime(answerBy)}. Without an answer the money is lost.</Callout>}
      {replyBy && <Callout tone="info">The bank has a question about this payment. Answer in Stripe’s dashboard by {dateTime(replyBy)}. Without an answer it can become a dispute.</Callout>}
      <div className="grid cols-main align-start">
        <div className="stack">
          <Lines invoice={invoice} />
          <Attempts invoice={invoice} />
        </div>
        <div className="stack">
          <BilledTo invoice={invoice} />
          {disputes.length > 0 && <Disputes invoice={invoice} />}
          <Refunds invoice={invoice} />
        </div>
      </div>
      {dialog}
    </>
  );
}

function DownloadButton({ id }: { id: string }) {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  async function open() {
    // Opened with the click, because browsers block a tab that opens after waiting for an answer.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    setPending(true);
    try {
      const { data } = await api<Schema["OperatorInvoiceFileResponse"]>("GET", `billing/invoices/${id}/file`);
      if (tab) tab.location.replace(data.url);
      else window.location.assign(data.url);
    } catch (error) {
      tab?.close();
      toast("The PDF could not be opened", { tone: "danger", detail: isMissing(error) ? "Stripe has no PDF of this invoice." : failureText(error) });
    } finally {
      setPending(false);
    }
  }
  return (
    <Button icon={Download} pending={pending} pendingLabel="Opening…" onClick={open}>
      Download PDF
    </Button>
  );
}

function Lines({ invoice: { lines, moreLines, currency, subtotalMinor, discountMinor, couponId, couponCode, couponMinor, totalMinor } }: { invoice: Invoice }) {
  const { can } = useSession();
  const amount = (minor: number) => money(minor, currency).replace("-", "−");
  const otherDiscount = discountMinor - couponMinor;
  const rest = totalMinor - subtotalMinor + discountMinor;
  const coupon = couponCode && (couponId && can("coupons.view") ? <Link href={`/coupons/${couponId}`}>{couponCode}</Link> : couponCode);
  const sums = [
    { key: "coupon", name: <>Coupon {coupon}</>, minor: -couponMinor },
    { key: "discount", name: "Other discounts", minor: -otherDiscount },
    { key: "rest", name: "Tax and adjustments", minor: rest },
  ].filter(({ minor }) => minor !== 0);
  return (
    <Panel title="Lines" flush {...(moreLines && { footer: <span className="small muted">Only the first lines are shown. The PDF has all of them.</span> })}>
      <div className="table-wrap">
        <table className="table stack-table">
          <thead>
            <tr>
              <th scope="col">Description</th>
              <th scope="col">Period</th>
              <th scope="col" className="col-num">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map(({ description, from, to, amountMinor }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines have no ID and an issued invoice does not reorder them.
              <tr key={index}>
                <td className="cell-primary">{description}</td>
                <td data-label="Period">{from && to ? `${date(from)} – ${date(to)}` : <span className="muted">—</span>}</td>
                <td data-label="Amount" className="col-num">
                  {amount(amountMinor)}
                </td>
              </tr>
            ))}
            {sums.map(({ key, name, minor }) => (
              <tr key={key}>
                <td className="cell-primary">
                  <span>{name}</span>
                </td>
                <td />
                <td data-label="Amount" className="col-num">
                  {amount(minor)}
                </td>
              </tr>
            ))}
            <tr>
              <td className="cell-primary">
                <strong>Total</strong>
              </td>
              <td />
              <td data-label="Amount" className="col-num">
                <strong>{amount(totalMinor)}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/** How an attempt looks in the timeline; everything not named here brought money. */
const marks: Partial<Record<Payment["status"], { icon: LucideIcon; tone: "danger" | "info" | "warning" }>> = {
  FAILED: { icon: X, tone: "danger" },
  PENDING: { icon: Clock, tone: "info" },
  DISPUTED: { icon: Scale, tone: "warning" },
  DISPUTE_LOST: { icon: Scale, tone: "danger" },
};

const Attempts = ({ invoice: { payments, status } }: { invoice: Invoice }) => (
  <Panel title="Payment attempts" flush={payments.length === 0}>
    {payments.length === 0 ? (
      <State icon={Clock} title="No payment attempts">
        {status === "OPEN" ? "Stripe has not tried to collect this invoice yet." : "This invoice was settled without a charge."}
      </State>
    ) : (
      <Timeline
        items={payments.map((payment) => ({
          key: payment.id,
          ...(marks[payment.status] ?? { icon: Check, tone: "success" as const }),
          title: (
            <span className="row-wrap">
              {money(payment.amountMinor, payment.currency)} <PaymentBadge status={payment.status} />
            </span>
          ),
          meta: `${dateTime(payment.occurredAt)} · ${methodText(payment)}${payment.status === "FAILED" ? ` · ${failureWords(payment.failureCode)}` : ""}`,
        }))}
      />
    )}
  </Panel>
);

function BilledTo({ invoice: { businessId, businessName, ownerEmail, issuedAt, dueAt, paidAt, status, dueMinor, currency, nextAttemptAt } }: { invoice: Invoice }) {
  const { can } = useSession();
  return (
    <Panel title="Billed to">
      <KeyValues
        pairs={[
          ["Business", can("businesses.view") ? <Link key="business" href={`/businesses/${businessId}/subscription`}>{businessName}</Link> : businessName],
          ...(ownerEmail ? ([["Owner", ownerEmail]] as const) : []),
          ["Issued", date(issuedAt)],
          ...(dueAt ? ([["Due", date(dueAt)]] as const) : []),
          ...(paidAt ? ([["Paid", dateTime(paidAt)]] as const) : []),
          ...(status === "OPEN" ? ([["Still to pay", money(dueMinor, currency)], ["Next try", nextAttemptAt ? dateTime(nextAttemptAt) : "None planned"]] as const) : []),
        ]}
      />
    </Panel>
  );
}

const Disputes = ({ invoice: { disputes } }: { invoice: Invoice }) => (
  <Panel title="Disputes" flush>
    <ul className="list">
      {disputes.map(({ id, amountMinor, currency, state, reason, respondBy, openedAt }) => (
        <li key={id}>
          <span className="grow">
            <span className="row-wrap">
              <span className="medium">{money(amountMinor, currency)}</span> <DisputeBadge state={state} />
            </span>
            <span className="xsmall block">{objectionWords(reason)}</span>
            <span className="xsmall muted block">
              Opened {date(openedAt)}
              {respondBy && `, answer by ${date(respondBy)}`}
            </span>
          </span>
        </li>
      ))}
    </ul>
  </Panel>
);

const Refunds = ({ invoice: { refunds } }: { invoice: Invoice }) => (
  <Panel title="Refunds" flush>
    {refunds.length === 0 ? (
      <State icon={Undo2} title="No refunds" />
    ) : (
      <ul className="list">
        {refunds.map(({ id, amountMinor, currency, state, reason, requestedBy, failureCode, occurredAt }) => (
          <li key={id}>
            <span className="grow">
              <span className="row-wrap">
                <span className="medium">{money(amountMinor, currency)}</span> <RefundBadge state={state} />
              </span>
              {state === "FAILED" && <span className="xsmall block">{failureWords(failureCode)}</span>}
              <span className="xsmall muted block">{reason ?? "Made at Stripe"}</span>
              <span className="xsmall muted block">
                {requestedBy && `${requestedBy}, `}
                {date(occurredAt)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    )}
  </Panel>
);
