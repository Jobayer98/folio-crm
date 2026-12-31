import { Inject, Injectable } from "@nestjs/common";
import { billingDisputes as disputes, billingInvoices as invoices, billingPayments as payments, billingRefunds as refunds, type RefundState } from "@folio/database/schema/billing";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Database, apiError, failureCode, log, notFound, type Transaction } from "../platform/public.js";
import { keepRefund, moneyIsDue } from "./money.js";
import { sendInvoiceCopy } from "./notices.js";
import { Payments } from "./payments.js";
import { BillingProvider, BillingProviderRefused, BillingProviderUnavailable, type PayResult } from "./provider.js";

export interface RefundRequest {
  workspaceId: string;
  paymentId: string;
  /** Chosen by the caller. The same one gives the money back once, however often it is sent. */
  requestId: string;
  amountMinor: number;
  reason: string;
  operatorId: string;
}
export type RetryOutcome = { result: "PAID" | "UNKNOWN" } | Extract<PayResult, { result: "DECLINED" }>;
/** Written in the same transaction as what it is about. */
type Note = (tx: Transaction) => Promise<void>;

/** A repeat within this time is the same request to the provider. Later its result is looked up and nothing is sent. */
const REPEATABLE = sql.raw("interval '10 minutes'");

const unreachable = () => apiError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Stripe can't be reached, and nothing was changed. Try again in a minute.");
const disputed = () => apiError(409, "PAYMENT_DISPUTED", "The customer disputed this payment, and the bank has taken the money back. Nothing can be refunded unless the dispute is won.");
const tooLarge = () => apiError(409, "REFUND_TOO_LARGE", "This is more than what is left of the payment.");

const digitsOf = (currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
/** 0.50 in the currency's smallest unit; at least one unit where there is no smaller one (BR-OPS-025). */
export const smallestRefund = (currency: string) => Math.ceil(10 ** digitsOf(currency) / 2);

/**
 * What an operator can do with a business's money (BR-OPS-022, BR-OPS-025). Each request is written down before the provider
 * hears of it, and is settled by the provider's answer: at once, or by a later reading when no answer came.
 */
@Injectable()
export class MoneyActions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Payments) private readonly reader: Payments,
    @Inject(BillingProvider) private readonly provider: BillingProvider,
  ) {}

  /** Returns how the refund stands; `SENDING` means that the provider did not answer. */
  async refund(request: RefundRequest, note: Note): Promise<RefundState> {
    const { workspaceId, paymentId, requestId, amountMinor } = request;
    const { state, send, chargeId } = await this.database.run({ workspaceId }, (tx) => this.reserve(tx, request, note));
    if (!send) return state;
    try {
      const refund = await this.provider.refund(workspaceId, { id: requestId, paymentId: chargeId, amountMinor });
      await this.database.run({ workspaceId }, (tx) => keepRefund(tx, workspaceId, paymentId, { ...refund, requestId }));
      return refund.state;
    } catch (error) {
      if (error instanceof BillingProviderUnavailable && !error.untouched) return "SENDING";
      if (!(error instanceof BillingProviderUnavailable) && !(error instanceof BillingProviderRefused)) throw error;
      const code = error instanceof BillingProviderRefused ? error.code : "NOT_SENT";
      await this.database.run({ workspaceId }, async (tx) => {
        await tx.update(refunds).set({ state: "FAILED", failureCode: code.slice(0, 100) }).where(and(eq(refunds.id, requestId), eq(refunds.workspaceId, workspaceId), eq(refunds.state, "SENDING")));
        await moneyIsDue(tx, workspaceId);
      });
      if (error instanceof BillingProviderUnavailable) throw unreachable();
      if (code === "charge_already_refunded") throw tooLarge();
      if (code === "charge_disputed") throw disputed();
      throw apiError(409, "REFUND_REFUSED", "Stripe refused this refund, and nothing was given back.", { code });
    }
  }

  /** Takes the amount from the payment under its lock, so that two refunds at once cannot pass it. */
  private async reserve(tx: Transaction, { workspaceId, paymentId, requestId, amountMinor, reason, operatorId }: RefundRequest, note: Note): Promise<{ state: RefundState; send: boolean; chargeId: string }> {
    const [payment] = await tx.select().from(payments).where(and(eq(payments.workspaceId, workspaceId), eq(payments.id, paymentId))).for("update");
    if (!payment) throw notFound();
    const chargeId = payment.providerChargeId;
    const earlier = await tx
      .select({ id: refunds.id, state: refunds.state, amountMinor: refunds.amountMinor, recent: sql<boolean>`${refunds.occurredAt} > statement_timestamp() - ${REPEATABLE}` })
      .from(refunds)
      .where(and(eq(refunds.workspaceId, workspaceId), eq(refunds.paymentId, paymentId)));
    const same = earlier.find(({ id }) => id === requestId);
    if (same) {
      if (same.amountMinor !== amountMinor) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { requestId: "Another refund has this ID." });
      return { state: same.state, send: same.state === "SENDING" && same.recent, chargeId };
    }
    if (payment.status !== "SUCCEEDED") throw apiError(409, "PAYMENT_NOT_REFUNDABLE", "Only a payment that succeeded can be refunded.");
    const [taken] = await tx
      .select({ id: disputes.id })
      .from(disputes)
      .where(and(eq(disputes.workspaceId, workspaceId), eq(disputes.paymentId, paymentId), inArray(disputes.state, ["OPEN", "LOST"])))
      .limit(1);
    if (taken) throw disputed();
    if (earlier.some(({ state }) => state === "SENDING")) throw apiError(409, "REFUND_IN_PROGRESS", "The result of an earlier refund of this payment is not known yet. Wait until it is.");
    const left = earlier.reduce((sum, { state, amountMinor: taken }) => (state === "PENDING" || state === "SUCCEEDED" ? sum - taken : sum), payment.amountMinor);
    if (amountMinor < smallestRefund(payment.currency)) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { amountMinor: "Refund at least 0.50." });
    if (amountMinor > left) throw tooLarge();
    await tx.insert(refunds).values({ id: requestId, workspaceId, paymentId, state: "SENDING", amountMinor, reason, requestedBy: operatorId });
    await note(tx);
    return { state: "SENDING", send: true, chargeId };
  }

  /**
   * Charges the saved payment method for an open invoice again. While the result of an attempt is unknown, asking again
   * repeats that attempt. An invoice can be paid once, so even a very late repeat charges nobody twice.
   */
  async retry(workspaceId: string, invoiceId: string, note: Note, declined: (tx: Transaction, failureCode: string) => Promise<void>): Promise<RetryOutcome> {
    const chosen = and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, invoiceId));
    const { name, attempt } = await this.database.run({ workspaceId }, async (tx) => {
      const [invoice] = await tx.select().from(invoices).where(chosen).for("update");
      if (!invoice) throw notFound();
      if (invoice.status !== "OPEN") throw notOpen();
      if (invoice.retryId) return { name: invoice.providerInvoiceId, attempt: invoice.retryId };
      const [asked] = await tx.update(invoices).set({ retryId: sql`gen_random_uuid()`, retryAskedAt: sql`statement_timestamp()` }).where(chosen).returning({ retryId: invoices.retryId });
      await note(tx);
      return { name: invoice.providerInvoiceId, attempt: String(asked?.retryId) };
    });
    const settle = (change: Partial<typeof invoices.$inferInsert>, also?: Note) =>
      this.database.run({ workspaceId }, async (tx) => {
        await tx.update(invoices).set({ retryId: null, retryAskedAt: null, ...change }).where(and(chosen, eq(invoices.retryId, attempt)));
        await moneyIsDue(tx, workspaceId);
        await also?.(tx);
      });
    let answer: PayResult;
    try {
      answer = await this.provider.pay(workspaceId, name, attempt);
    } catch (error) {
      if (error instanceof BillingProviderUnavailable && !error.untouched) return { result: "UNKNOWN" };
      if (error instanceof BillingProviderUnavailable) {
        await settle({});
        throw unreachable();
      }
      if (!(error instanceof BillingProviderRefused)) throw error;
      await settle({});
      await this.readAgain(workspaceId);
      const [now] = await this.database.run({ workspaceId }, (tx) => tx.select({ status: invoices.status }).from(invoices).where(chosen));
      if (now?.status !== "OPEN") throw notOpen();
      throw apiError(409, "RETRY_REFUSED", "Stripe could not try to collect this invoice. The business may have no saved payment method.", { code: error.code });
    }
    if (answer.result === "OPEN") return { result: "UNKNOWN" };
    if (answer.result === "DECLINED") {
      const { failureCode: why } = answer;
      await settle({}, (tx) => declined(tx, why));
    } else {
      await settle({ status: "PAID", dueMinor: 0, nextAttemptAt: null, paidAt: new Date() });
    }
    await this.readAgain(workspaceId);
    return answer.result === "DECLINED" ? answer : { result: "PAID" };
  }

  /** Emails every Owner about the invoice. Returns how many. */
  async emailCopy(workspaceId: string, invoiceId: string, note: Note): Promise<number> {
    return this.database.run({ workspaceId }, async (tx) => {
      const [invoice] = await tx.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, invoiceId)));
      if (!invoice) throw notFound();
      const sent = await sendInvoiceCopy(tx, workspaceId, invoiceId);
      await note(tx);
      return sent;
    });
  }

  /** A fresh address of the invoice's file at the provider. */
  async file(workspaceId: string, invoiceId: string): Promise<string> {
    const [invoice] = await this.database.run({ workspaceId }, (tx) => tx.select({ name: invoices.providerInvoiceId }).from(invoices).where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, invoiceId))));
    if (!invoice) throw notFound();
    let url: string | null;
    try {
      url = await this.provider.invoiceFile(workspaceId, invoice.name);
    } catch (error) {
      if (error instanceof BillingProviderRefused || error instanceof BillingProviderUnavailable) throw unreachable();
      throw error;
    }
    if (!url) throw notFound();
    return url;
  }

  /** The result is known already; when this fails, the job reads it later. */
  private async readAgain(workspaceId: string): Promise<void> {
    try {
      await this.reader.readMoney(workspaceId);
    } catch (error) {
      log.warn("The invoices will be read from the payment provider later.", { workspaceId, errorCode: failureCode(error) });
    }
  }
}

const notOpen = () => apiError(409, "INVOICE_NOT_OPEN", "Only an unpaid invoice can be collected. This one is paid or was canceled.");
