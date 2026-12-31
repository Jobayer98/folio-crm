import { billingCoupons, billingDisputes as disputes, billingInvoices as invoices, billingPayments as payments, billingRefunds as refunds, subscriptions } from "@folio/database/schema/billing";
import { type SQL, and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";
import type { ProviderMoney } from "./provider.js";

/** After this long without a trace at the provider, a request surely never arrived there. */
const LOST_AFTER = sql.raw("interval '10 minutes'");

/** What a reading has to ask about, and when it began by the database's clock. */
export interface Reading {
  customerId: string;
  startedAt: string;
  /** The provider's IDs of the payments with a refund that is not settled. */
  payments: string[];
}

/** Something was heard about the workspace's money: it is read again. */
export const moneyIsDue = (tx: Transaction, workspaceId: string) =>
  tx.update(subscriptions).set({ moneyDueAt: sql`clock_timestamp()` }).where(eq(subscriptions.workspaceId, workspaceId));

/** What is due since the last reading began, what was not read for a day, and every request whose result is unknown. */
export const readingDue: SQL = sql`(${subscriptions.moneyReadAt} is null or ${subscriptions.moneyDueAt} > ${subscriptions.moneyReadAt} or ${subscriptions.moneyReadAt} < statement_timestamp() - interval '1 day'
  or exists (select 1 from ${refunds} where ${refunds.workspaceId} = ${subscriptions.workspaceId} and ${refunds.state} = 'SENDING')
  or exists (select 1 from ${invoices} where ${invoices.workspaceId} = ${subscriptions.workspaceId} and ${invoices.retryId} is not null))`;

export async function beginReading(tx: Transaction, workspaceId: string): Promise<Reading | null> {
  const [row] = await tx.select({ customerId: subscriptions.providerCustomerId, startedAt: sql<string>`clock_timestamp()::text` }).from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId));
  if (!row?.customerId) return null;
  const open = await tx
    .selectDistinct({ id: payments.providerChargeId })
    .from(refunds)
    .innerJoin(payments, eq(payments.id, refunds.paymentId))
    .where(and(eq(refunds.workspaceId, workspaceId), inArray(refunds.state, ["SENDING", "PENDING"])));
  return { customerId: row.customerId, startedAt: row.startedAt, payments: open.map(({ id }) => id) };
}

const incoming = (column: { name: string }) => sql.raw(`excluded."${column.name}"`);

/**
 * Writes what the provider has now over the copy, one row per ID of the provider's, however often it is read. An answer that
 * is older than the last one is dropped. Returns whether it was used.
 */
export async function keepMoney(tx: Transaction, workspaceId: string, found: ProviderMoney, { startedAt, payments: asked }: Reading): Promise<boolean> {
  // The lock puts readings in order. Without a row the workspace was erased meanwhile, and nothing may be added again.
  const [row] = await tx
    .select({ newest: sql<boolean>`${subscriptions.moneyReadAt} is null or ${subscriptions.moneyReadAt} < ${startedAt}::timestamptz` })
    .from(subscriptions)
    .where(eq(subscriptions.workspaceId, workspaceId))
    .for("update");
  if (!row?.newest) return false;
  await tx.update(subscriptions).set({ moneyReadAt: sql`${startedAt}::timestamptz` }).where(eq(subscriptions.workspaceId, workspaceId));

  const named = [...new Set(found.invoices.flatMap(({ coupon }) => coupon?.id ?? []))];
  const coupons = new Set(named.length === 0 ? [] : (await tx.select({ id: billingCoupons.id }).from(billingCoupons).where(inArray(billingCoupons.id, named))).map(({ id }) => id));
  for (const { id, coupon, ...invoice } of found.invoices) {
    const known = coupon && coupons.has(coupon.id) ? coupon : null;
    const values = { ...invoice, couponId: known?.id ?? null, couponMinor: known?.amountMinor ?? 0 };
    await tx
      .insert(invoices)
      .values({ workspaceId, providerInvoiceId: id, ...values })
      // A coupon that was known once stays, also after the provider has forgotten the discount.
      .onConflictDoUpdate({ target: invoices.providerInvoiceId, set: { ...values, ...(known ? {} : { couponId: sql`${invoices.couponId}`, couponMinor: sql`${invoices.couponMinor}` }) } });
  }
  const idOfInvoice = new Map((await tx.select({ id: invoices.id, name: invoices.providerInvoiceId }).from(invoices).where(eq(invoices.workspaceId, workspaceId))).map(({ id, name }) => [name, id]));

  for (const { id, invoiceId, ...payment } of found.payments) {
    const values = { ...payment, invoiceId: (invoiceId && idOfInvoice.get(invoiceId)) || null };
    await tx
      .insert(payments)
      .values({ workspaceId, providerChargeId: id, ...values })
      .onConflictDoUpdate({ target: payments.providerChargeId, set: { ...values, invoiceId: sql`coalesce(${incoming(payments.invoiceId)}, ${payments.invoiceId})` } });
  }
  const idOfPayment = new Map((await tx.select({ id: payments.id, name: payments.providerChargeId }).from(payments).where(eq(payments.workspaceId, workspaceId))).map(({ id, name }) => [name, id]));

  for (const refund of found.refunds) {
    const paymentId = idOfPayment.get(refund.paymentId);
    if (paymentId) await keepRefund(tx, workspaceId, paymentId, refund);
  }
  for (const { id, paymentId: name, ...dispute } of found.disputes) {
    const paymentId = idOfPayment.get(name);
    if (paymentId) await tx.insert(disputes).values({ workspaceId, paymentId, providerDisputeId: id, ...dispute }).onConflictDoUpdate({ target: disputes.providerDisputeId, set: dispute });
  }
  const unanswered = asked.flatMap((name) => idOfPayment.get(name) ?? []);
  if (unanswered.length > 0) {
    await tx
      .update(refunds)
      .set({ state: "FAILED", failureCode: "NOT_SENT" })
      .where(and(eq(refunds.workspaceId, workspaceId), eq(refunds.state, "SENDING"), inArray(refunds.paymentId, unanswered), sql`${refunds.occurredAt} < ${startedAt}::timestamptz - ${LOST_AFTER}`));
  }
  // A new attempt is known once the invoice is settled or the attempt is among the payments; else it never arrived. The
  // provider notes whole seconds.
  await tx
    .update(invoices)
    .set({ retryId: null, retryAskedAt: null })
    .where(
      and(
        eq(invoices.workspaceId, workspaceId),
        isNotNull(invoices.retryId),
        sql`(${invoices.status} <> 'OPEN' or ${invoices.retryAskedAt} < ${startedAt}::timestamptz - ${LOST_AFTER} or exists (
          select 1 from ${payments} where ${payments.workspaceId} = ${invoices.workspaceId} and ${payments.invoiceId} = ${invoices.id} and ${payments.status} <> 'PENDING' and ${payments.occurredAt} >= date_trunc('second', ${invoices.retryAskedAt})))`,
      ),
    );
  return true;
}

/** One refund as the provider has it: the answer to one of Folio's own requests, or one that was made there. */
export async function keepRefund(tx: Transaction, workspaceId: string, paymentId: string, { id, requestId, state, amountMinor, failureCode, occurredAt }: ProviderMoney["refunds"][number]): Promise<void> {
  const values = { providerRefundId: id, state, amountMinor, failureCode, occurredAt };
  if (requestId) {
    const { rowCount } = await tx.update(refunds).set(values).where(and(eq(refunds.id, requestId), eq(refunds.workspaceId, workspaceId), eq(refunds.paymentId, paymentId)));
    if (rowCount) return;
  }
  await tx.insert(refunds).values({ workspaceId, paymentId, ...values }).onConflictDoUpdate({ target: refunds.providerRefundId, set: values });
}
