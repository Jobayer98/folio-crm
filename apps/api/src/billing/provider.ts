import type { DisputeState, InvoiceLine, InvoiceStatus, PaymentStatus, RefundState } from "@folio/database/schema/billing";
import type { CouponTerms } from "./coupons.js";
import type { ProviderItem, ProviderSubscription } from "./subscriptions.js";

export interface ProviderInvoice {
  number: string | null;
  issuedAt: Date;
  totalMinor: number;
  currency: string;
  status: "OPEN" | "PAID" | "UNCOLLECTIBLE" | "VOID";
  pdfUrl: string | null;
}

/** A verified report that something changed. It says for whom, and nothing is believed about what. */
export interface ProviderNews {
  id: string;
  type: string;
  /** Null when the report concerns no customer's subscription. */
  customerId: string | null;
  /** The payment it is about, where the provider names no customer. */
  paymentId: string | null;
}

export interface CheckoutRequest {
  workspaceId: string;
  customerId: string;
  priceId: string;
  seats: number;
  /** One of each. */
  addonPriceIds: readonly string[];
  /** The discount on it, and how long the page can be used. */
  coupon: { terms: CouponTerms; minutes: number } | null;
  doneUrl: string;
  backUrl: string;
}

/** One price for one interval: of a seat in a published version, or of one of its add-ons. */
export interface PriceRequest {
  /** The version or the add-on. */
  itemId: string;
  /** What it is called on invoices, under a name of its own at the provider. */
  productId: string;
  productName: string;
  interval: "MONTH" | "YEAR";
  amountMinor: number;
  currency: string;
}

/** An invoice, a payment or a refund as the provider has it now. IDs are the provider's own. */
export interface ProviderInvoiceCopy {
  id: string;
  number: string | null;
  status: InvoiceStatus;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  dueMinor: number;
  coupon: { id: string; amountMinor: number } | null;
  lines: InvoiceLine[];
  moreLines: boolean;
  attempts: number;
  nextAttemptAt: Date | null;
  issuedAt: Date;
  dueAt: Date | null;
  paidAt: Date | null;
}
export interface ProviderPaymentCopy {
  id: string;
  invoiceId: string | null;
  status: PaymentStatus;
  currency: string;
  amountMinor: number;
  method: string | null;
  cardBrand: string | null;
  cardLast4: string | null;
  failureCode: string | null;
  occurredAt: Date;
}
export interface ProviderRefundCopy {
  id: string;
  paymentId: string;
  /** The ID under which Folio asked for it; null when it was made at the provider. */
  requestId: string | null;
  state: Exclude<RefundState, "SENDING">;
  amountMinor: number;
  failureCode: string | null;
  occurredAt: Date;
}
export interface ProviderDisputeCopy {
  id: string;
  paymentId: string;
  state: DisputeState;
  currency: string;
  amountMinor: number;
  reason: string | null;
  respondBy: Date | null;
  openedAt: Date;
}
export interface ProviderMoney {
  invoices: ProviderInvoiceCopy[];
  payments: ProviderPaymentCopy[];
  refunds: ProviderRefundCopy[];
  disputes: ProviderDisputeCopy[];
}
/** `OPEN`: the provider took the request and has no result yet. */
export type PayResult = { result: "PAID" | "OPEN" } | { result: "DECLINED"; failureCode: string };

/** What a subscription is made of, before and after a change. The plan comes first in both. */
export interface ItemsChange {
  subscriptionId: string;
  from: ProviderSubscription["items"];
  to: readonly ProviderItem[];
}
export interface StartRequest {
  customerId: string;
  items: readonly ProviderItem[];
  paymentMethodId: string;
}

/** The provider did not answer, or not in a way that can be used. Trying again later may work. */
export class BillingProviderUnavailable extends Error {
  constructor(
    message: string,
    /** The request surely changed nothing: it was never sent, or turned away unread. */
    readonly untouched = false,
  ) {
    super(message);
  }
}

/** The provider answered no to this one request. The code is the provider's own. */
export class BillingProviderRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** Why the bank said no. */
    readonly declineCode: string | null = null,
  ) {
    super(`The payment provider answered ${status} ${code}.`);
  }
}

/**
 * The company that takes the money (BR-BIL-008). Every method that calls it runs outside a unit of work. IDs are the
 * provider's own.
 */
export abstract class BillingProvider {
  /** Whether this server has the provider's keys. Without them nothing can be bought. */
  abstract readonly ready: boolean;
  /** Real money. False in the provider's test mode. */
  abstract readonly live: boolean;
  /** A new customer. The same workspace replacing the same earlier customer (or none) gets the same one back. */
  abstract createCustomer(workspaceId: string, replacing: string | null): Promise<string>;
  /** False when it was deleted there, or belongs to the provider's other mode. */
  abstract knowsCustomer(workspaceId: string, customerId: string): Promise<boolean>;
  /** The subscription that counts now: a running one, else the last one that ended, else null. */
  abstract subscription(workspaceId: string, customerId: string): Promise<ProviderSubscription | null>;
  /** Ends the customer's unfinished checkouts, so that no two can be paid. */
  abstract closeCheckouts(workspaceId: string, customerId: string): Promise<void>;
  /** The address of a page where the customer pays. */
  abstract startCheckout(request: CheckoutRequest): Promise<string>;
  /** The address of a page where the customer changes plan, seats and card, or cancels. */
  abstract openPortal(workspaceId: string, customerId: string, backUrl: string): Promise<string>;
  /** The provider's ID of this price. The same request gives the same price, however often and however late it is repeated. */
  abstract price(request: PriceRequest): Promise<string>;
  /** The latest invoices, newest first, without drafts. */
  abstract invoices(workspaceId: string, customerId: string, limit: number): Promise<ProviderInvoice[]>;
  /** Everything a customer was asked for, paid, got back and disputed, without drafts. Refunds of `payments` are read in any case. */
  abstract money(workspaceId: string, customerId: string, payments: readonly string[]): Promise<ProviderMoney>;
  /** Gives back a part of a payment. The same request ID gives it back once, for at least a day. */
  abstract refund(workspaceId: string, request: { id: string; paymentId: string; amountMinor: number }): Promise<ProviderRefundCopy>;
  /** Charges the saved payment method for an open invoice. The same request ID charges once, for at least a day. */
  abstract pay(workspaceId: string, invoiceId: string, requestId: string): Promise<PayResult>;
  /** The address of the invoice as a file, which works for some days. Null when there is none. */
  abstract invoiceFile(workspaceId: string, invoiceId: string): Promise<string | null>;
  /** What a change of the items at `at` would add to the next invoice, or null when that cannot be told. */
  abstract previewChange(workspaceId: string, change: ItemsChange, at: Date): Promise<number | null>;
  // Each of the following changes a subscription once for a request ID, however often it is sent within a day.
  /** Changes the items now. `at`: from when the difference is counted; null: there is none. */
  abstract changeItems(workspaceId: string, change: ItemsChange, at: Date | null, requestId: string): Promise<void>;
  /** Changes the items at the end of the running period, without a difference. */
  abstract planChange(workspaceId: string, change: ItemsChange, interval: "MONTH" | "YEAR", requestId: string): Promise<void>;
  /** Forgets what was planned. The subscription goes on as it is. */
  abstract releaseSchedule(workspaceId: string, scheduleId: string): Promise<void>;
  /** No invoice and no new period until it is resumed. Nothing is credited for the rest of the period. */
  abstract pause(workspaceId: string, subscriptionId: string, requestId: string): Promise<void>;
  /**
   * Begins a new period now. After the paid period its invoice is collected at once, and false means that it was not paid:
   * the subscription stays paused. Within the paid period only the added days are charged, on the next invoice.
   */
  abstract resume(workspaceId: string, subscriptionId: string, requestId: string): Promise<boolean>;
  /** Ends it now without a refund, or when the paid period is over. Ending one that has ended is no failure. */
  abstract cancel(workspaceId: string, subscriptionId: string, when: "NOW" | "PERIOD_END", requestId: string): Promise<void>;
  /** Takes back a cancellation that waits for the end of the period. */
  abstract keep(workspaceId: string, subscriptionId: string, requestId: string): Promise<void>;
  /** The payment method that the customer's invoices use when a subscription has none of its own. */
  abstract paymentMethod(workspaceId: string, customerId: string): Promise<string | null>;
  /** A new subscription, paid at once. If the payment fails there is none. */
  abstract start(workspaceId: string, request: StartRequest, requestId: string): Promise<void>;
  /** Removes the customer, which ends every subscription at once. Repeating it is no failure. */
  abstract forgetCustomer(workspaceId: string, customerId: string): Promise<void>;
  /** The news in a webhook request, or null when its signature does not prove the sender. */
  abstract read(raw: Buffer, signature: string | undefined): ProviderNews | null;
}
