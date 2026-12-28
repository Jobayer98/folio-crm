"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { Ban, CircleCheck, CircleSlash, CircleX, Clock, Hourglass, Undo2 } from "lucide-react";
import { useCallback } from "react";
import { Badge, type Tone } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { digitsOf } from "../../lib/amount";
import { sentence } from "../../lib/format";

export type Payment = Schema["OperatorPayment"];
export type InvoiceSummary = Schema["OperatorInvoiceSummary"];
export type Invoice = Schema["OperatorInvoice"];
export type Refund = Schema["OperatorRefund"];

export const paymentStatuses = {
  SUCCEEDED: { label: "Succeeded", tone: "success", icon: CircleCheck },
  PENDING: { label: "Pending", tone: "info", icon: Clock },
  FAILED: { label: "Failed", tone: "danger", icon: CircleX },
  PARTIALLY_REFUNDED: { label: "Partly refunded", tone: "neutral", icon: Undo2 },
  REFUNDED: { label: "Refunded", tone: "neutral", icon: Undo2 },
} as const;
export const invoiceStatuses = {
  OPEN: { label: "Open", tone: "warning", icon: Clock },
  PAID: { label: "Paid", tone: "success", icon: CircleCheck },
  VOID: { label: "Void", tone: "neutral", icon: CircleSlash },
  UNCOLLECTIBLE: { label: "Uncollectible", tone: "danger", icon: Ban },
} as const;
export const refundStates = {
  UNKNOWN: { label: "Waiting for Stripe", tone: "warning", icon: Hourglass },
  PENDING: { label: "On its way", tone: "info", icon: Clock },
  SUCCEEDED: { label: "Refunded", tone: "success", icon: CircleCheck },
  FAILED: { label: "Failed", tone: "danger", icon: CircleX },
  CANCELED: { label: "Canceled", tone: "neutral", icon: CircleSlash },
} as const;
const badge = ({ label, tone, icon }: { label: string; tone: Tone; icon: LucideIcon }) => (
  <Badge tone={tone} icon={icon}>
    {label}
  </Badge>
);
export const PaymentBadge = ({ status }: { status: Payment["status"] }) => badge(paymentStatuses[status]);
export const InvoiceBadge = ({ status }: { status: InvoiceSummary["status"] }) => badge(invoiceStatuses[status]);
export const RefundBadge = ({ state }: { state: Refund["state"] }) => badge(refundStates[state]);

const reasons: Record<string, string> = {
  insufficient_funds: "Not enough funds",
  expired_card: "The card has expired",
  card_declined: "Declined by the bank",
  generic_decline: "Declined by the bank",
  do_not_honor: "Declined by the bank",
  incorrect_cvc: "Wrong security code",
  authentication_required: "The bank wants the customer to confirm",
  lost_or_stolen_card: "The card was reported lost or stolen",
  expired_or_canceled_card: "The card has expired or was canceled",
  charge_for_pending_refund_disputed: "The customer disputed the payment",
  NOT_SENT: "It never reached Stripe",
};
/** Why a payment or a refund failed; what this page does not know is shown as Stripe names it. */
export const failureWords = (code: string | null) => (code ? (reasons[code] ?? sentence(code)) : "No reason given");

const brands: Record<string, string> = { amex: "American Express", mastercard: "Mastercard", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay" };
export function methodText({ method, cardBrand, cardLast4 }: Pick<Payment, "method" | "cardBrand" | "cardLast4">): string {
  if (cardLast4) return `${cardBrand ? (brands[cardBrand] ?? sentence(cardBrand)) : "Card"} ending ${cardLast4}`;
  return method ? sentence(method) : "Unknown method";
}
export const invoiceName = (number: string | null) => number ?? "No number";
/** 0.50 in the currency's smallest unit; the server has the last word (BR-OPS-025). */
export const smallestRefund = (currency: string) => Math.ceil(10 ** digitsOf(currency) / 2);

const SETTLING_MS = 5_000;
/** While Stripe has not said how a refund or a retry ended, the page asks again by itself. */
export const isSettling = ({ retryAskedAt, refunds }: Pick<Invoice, "retryAskedAt" | "refunds">) => retryAskedAt !== null || refunds.some(({ state }) => state === "UNKNOWN");
export const useInvoice = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ["invoice", id],
    queryFn: ({ signal }) => api<Schema["OperatorInvoiceResponse"]>("GET", `billing/invoices/${encodeURIComponent(id)}`, { signal }),
    select: ({ data }) => data,
    enabled,
    refetchInterval: ({ state }) => (state.data && isSettling(state.data.data) ? SETTLING_MS : false),
  });

/** Brings everything about money up to date after a change. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["table", "invoice", "billing-revenue", "business-invoices", "overview"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}
