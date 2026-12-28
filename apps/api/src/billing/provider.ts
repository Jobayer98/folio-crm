import type { CouponTerms } from "./coupons.js";
import type { ProviderSubscription } from "./subscriptions.js";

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

/** The provider did not answer, or not in a way that can be used. Trying again later may work. */
export class BillingProviderUnavailable extends Error {}

/** The provider answered no to this one request. The code is the provider's own. */
export class BillingProviderRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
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
  /** Removes the customer, which ends every subscription at once. Repeating it is no failure. */
  abstract forgetCustomer(workspaceId: string, customerId: string): Promise<void>;
  /** The news in a webhook request, or null when its signature does not prove the sender. */
  abstract read(raw: Buffer, signature: string | undefined): ProviderNews | null;
}
