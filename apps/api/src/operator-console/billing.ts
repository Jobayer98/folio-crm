import {
  type OperatorFailedPaymentFilter, type OperatorFailedPaymentPage, type OperatorInvoiceFilter, type OperatorInvoicePage, type OperatorOverviewRange, type OperatorPaymentFilter, type OperatorPaymentPage, type OperatorRefundFilter,
  type OperatorRefundInput, type OperatorRefundPage, operatorListLimit,
} from "@folio/contracts/operator-console";
import { operatorBusinesses as businesses, operatorDisputes as disputes, operatorInvoices as invoices, operatorPayments as payments, operatorRefunds as refunds, operatorRevenueDays as revenue } from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type AnyColumn, type SQL, and, asc, desc, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { MoneyActions, smallestRefund } from "../billing/public.js";
import { OperatorDatabase, endOfDay, notFound, startOfDay, textMatch, toCsv, type Transaction } from "../platform/public.js";
import type { OperatorInvoice, OperatorInvoiceSummary, OperatorPayment, OperatorRefund, OperatorRetry, OperatorRevenue } from "./billing-types.js";
import type { Source } from "./http.js";
import { countRows, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogActor, type LogEntry } from "./log.js";
import { major, monthsUntil, rangeOf } from "./periods.js";
import type { OperatorContext } from "./sign-in.js";

type InvoiceRow = typeof invoices.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;
type RefundRow = typeof refunds.$inferSelect;
const iso = (time: Date | null) => time?.toISOString() ?? null;

const invoiceSummary = (row: InvoiceRow): OperatorInvoiceSummary => ({
  id: row.id, businessId: row.businessId, businessName: row.businessName, number: row.number, status: row.status, currency: row.currency, totalMinor: row.totalMinor, dueMinor: row.dueMinor, attempts: row.attempts,
  nextAttemptAt: iso(row.nextAttemptAt), issuedAt: row.issuedAt.toISOString(), dueAt: iso(row.dueAt), paidAt: iso(row.paidAt), failedAt: iso(row.failedAt), failureCode: row.failureCode, retryAskedAt: iso(row.retryAskedAt),
});
function payment({ occurredAt, ...row }: PaymentRow): OperatorPayment {
  const left = row.status === "SUCCEEDED" || row.status === "PARTIALLY_REFUNDED" ? row.amountMinor - row.refundedMinor : 0;
  return { ...row, refundableMinor: left >= smallestRefund(row.currency) ? left : 0, occurredAt: occurredAt.toISOString() };
}
const refund = ({ occurredAt, ...row }: RefundRow): OperatorRefund => ({ ...row, occurredAt: occurredAt.toISOString() });

/** What does not exist comes last, whichever way. Amounts of one currency stay together, because no two can be compared. */
function ordered(sort: string, by: Record<string, readonly SQL[]>, id: AnyColumn): SQL[] {
  const direction = sort.startsWith("-") ? sql`desc nulls last` : sql`asc nulls last`;
  return [...(by[sort.replace("-", "")] ?? []).map((each) => sql`${each} ${direction}`), sql`${id}`];
}
const within = (column: AnyColumn, { from, to }: { from?: string | undefined; to?: string | undefined }) => and(from ? gte(column, startOfDay(from, "UTC")) : undefined, to ? lt(column, endOfDay(to, "UTC")) : undefined);

const invoiceSearch = (search: string | undefined) => (search ? textMatch(search, [sql`${invoices.businessName}`, sql`${invoices.number}`]).contains : undefined);
const invoiceWhere = ({ search, status, businessId, ...days }: Omit<OperatorInvoiceFilter, "sort">) =>
  and(invoiceSearch(search), status ? inArray(invoices.status, status) : undefined, businessId ? eq(invoices.businessId, businessId) : undefined, within(invoices.issuedAt, days));
const failedWhere = ({ search, businessId }: Omit<OperatorFailedPaymentFilter, "sort">) => and(eq(invoices.status, "OPEN"), isNotNull(invoices.failedAt), invoiceSearch(search), businessId ? eq(invoices.businessId, businessId) : undefined);
const invoiceOrder = (sort: string) =>
  ordered(
    sort,
    {
      issued: [sql`${invoices.issuedAt}`], amount: [sql`${invoices.currency}`, sql`${invoices.totalMinor}`], business: [sql`lower(${invoices.businessName})`], number: [sql`${invoices.number}`], status: [sql`${invoices.status}`],
      due: [sql`${invoices.dueAt}`], paid: [sql`${invoices.paidAt}`], failed: [sql`${invoices.failedAt}`], attempts: [sql`${invoices.attempts}`], next: [sql`${invoices.nextAttemptAt}`],
    },
    invoices.id,
  );
const paymentWhere = ({ search, status, businessId, ...days }: Omit<OperatorPaymentFilter, "sort">) =>
  and(
    search ? textMatch(search, [sql`${payments.businessName}`, sql`${payments.invoiceNumber}`]).contains : undefined,
    status ? inArray(payments.status, status) : undefined, businessId ? eq(payments.businessId, businessId) : undefined, within(payments.occurredAt, days),
  );
const paymentOrder = (sort: string) =>
  ordered(
    sort,
    { time: [sql`${payments.occurredAt}`], amount: [sql`${payments.currency}`, sql`${payments.amountMinor}`], business: [sql`lower(${payments.businessName})`], status: [sql`${payments.status}`], invoice: [sql`${payments.invoiceNumber}`] },
    payments.id,
  );
const refundWhere = ({ search, state, businessId, ...days }: Omit<OperatorRefundFilter, "sort">) =>
  and(
    search ? textMatch(search, [sql`${refunds.businessName}`, sql`${refunds.invoiceNumber}`, sql`${refunds.reason}`]).contains : undefined,
    state ? inArray(refunds.state, state) : undefined, businessId ? eq(refunds.businessId, businessId) : undefined, within(refunds.occurredAt, days),
  );
const refundOrder = (sort: string) =>
  ordered(sort, { time: [sql`${refunds.occurredAt}`], amount: [sql`${refunds.currency}`, sql`${refunds.amountMinor}`], business: [sql`lower(${refunds.businessName})`], state: [sql`${refunds.state}`] }, refunds.id);

const amount = (minor: number, currency: string) => String(major(minor, currency) ?? "");
const cardOf = ({ method, cardBrand, cardLast4 }: Pick<PaymentRow, "method" | "cardBrand" | "cardLast4">) => (cardLast4 ? `${cardBrand ?? "card"} ${cardLast4}` : (method ?? ""));
const invoiceCells = (row: InvoiceRow) => [
  row.number ?? "", row.businessName, row.businessId, row.status, amount(row.totalMinor, row.currency), amount(row.dueMinor, row.currency), row.currency, row.issuedAt.toISOString(), iso(row.dueAt) ?? "", iso(row.paidAt) ?? "",
];
const invoiceHead = ["Invoice", "Business", "Business ID", "Status", "Total", "Still to pay", "Currency", "Issued (UTC)", "Due (UTC)", "Paid (UTC)"];

/**
 * Invoices, payments and refunds from Billing's copy of what Stripe reports (BR-OPS-022), and what an operator can do with
 * them (BR-OPS-025). No ID of Stripe's comes out of here.
 */
@Injectable()
export class BillingRecords {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
    @Inject(MoneyActions) private readonly money: MoneyActions,
  ) {}

  /** Payments less refunds and what disputes took, in calendar months in UTC, for each currency on its own (BR-OPS-028). */
  async revenue(query: OperatorOverviewRange): Promise<{ data: OperatorRevenue }> {
    const now = new Date();
    const { from, to } = rangeOf(query, now);
    const months = monthsUntil(now).map((time) => new Date(time).toISOString().slice(0, 7));
    return this.console.run(async (tx) => {
      const sum = (column: AnyColumn) => sql<number>`coalesce(sum(${column}), 0)::double precision`;
      const inDays = await tx
        .select({ currency: revenue.currency, collectedMinor: sum(revenue.collectedMinor), refundedMinor: sum(revenue.refundedMinor), disputedMinor: sum(revenue.disputedMinor), failed: sql<number>`sum(${revenue.failed})::int`, failedMinor: sum(revenue.failedMinor) })
        .from(revenue)
        .where(sql`${revenue.day} between ${from} and ${to}`)
        .groupBy(revenue.currency);
      const month = sql<string>`to_char(${revenue.day}, 'YYYY-MM')`;
      const perMonth = await tx
        .select({ month, currency: revenue.currency, collectedMinor: sum(revenue.collectedMinor), refundedMinor: sum(revenue.refundedMinor), disputedMinor: sum(revenue.disputedMinor) })
        .from(revenue)
        .where(sql`${revenue.day} >= ${`${months[0]}-01`}`)
        .groupBy(sql`1`, revenue.currency);
      const open = await tx
        .select({ currency: invoices.currency, outstanding: sql<number>`count(*)::int`, outstandingMinor: sum(invoices.dueMinor) })
        .from(invoices)
        .where(eq(invoices.status, "OPEN"))
        .groupBy(invoices.currency);
      const currencies = [...new Set([...inDays, ...perMonth, ...open].map(({ currency }) => currency))].sort();
      const none = { collectedMinor: 0, refundedMinor: 0, disputedMinor: 0, failed: 0, failedMinor: 0 };
      return {
        data: {
          range: { from, to },
          currencies: currencies.map((currency) => {
            const { outstanding, outstandingMinor } = open.find((row) => row.currency === currency) ?? { outstanding: 0, outstandingMinor: 0 };
            return {
              ...none, ...inDays.find((row) => row.currency === currency), currency, outstanding, outstandingMinor,
              months: months.map((name) => {
                const { collectedMinor, refundedMinor, disputedMinor } = perMonth.find((row) => row.month === name && row.currency === currency) ?? none;
                return { month: name, collectedMinor, refundedMinor, disputedMinor, netMinor: collectedMinor - refundedMinor - disputedMinor };
              }),
            };
          }),
        },
      };
    });
  }

  payments(query: OperatorPaymentPage) {
    return this.page(sql`${payments}`, paymentWhere(query), query, async (tx, { limit, offset }) =>
      (await tx.select().from(payments).where(paymentWhere(query)).orderBy(...paymentOrder(query.sort)).limit(limit).offset(offset)).map(payment),
    );
  }

  invoices(query: OperatorInvoicePage) {
    return this.invoicePage(invoiceWhere(query), query);
  }

  /** Open invoices whose payment failed at least once. */
  failed(query: OperatorFailedPaymentPage) {
    return this.invoicePage(failedWhere(query), query);
  }

  refunds(query: OperatorRefundPage) {
    return this.page(sql`${refunds}`, refundWhere(query), query, async (tx, { limit, offset }) =>
      (await tx.select().from(refunds).where(refundWhere(query)).orderBy(...refundOrder(query.sort)).limit(limit).offset(offset)).map(refund),
    );
  }

  exportPayments({ sort, ...filters }: OperatorPaymentFilter, actor: LogActor, source: Source) {
    return this.export(actor, source, "payment.export", filters, ["Time (UTC)", "Business", "Business ID", "Invoice", "Status", "Amount", "Refunded", "Currency", "Method", "Failure"], async (tx, limit) =>
      (await tx.select().from(payments).where(paymentWhere(filters)).orderBy(...paymentOrder(sort)).limit(limit)).map((row) => [
        row.occurredAt.toISOString(), row.businessName, row.businessId, row.invoiceNumber ?? "", row.status, amount(row.amountMinor, row.currency), amount(row.refundedMinor, row.currency), row.currency, cardOf(row), row.failureCode ?? "",
      ]),
    );
  }

  exportInvoices({ sort, ...filters }: OperatorInvoiceFilter, actor: LogActor, source: Source) {
    return this.export(actor, source, "invoice.export", filters, invoiceHead, async (tx, limit) => (await tx.select().from(invoices).where(invoiceWhere(filters)).orderBy(...invoiceOrder(sort)).limit(limit)).map(invoiceCells));
  }

  exportFailed({ sort, ...filters }: OperatorFailedPaymentFilter, actor: LogActor, source: Source) {
    return this.export(actor, source, "payment.export-failed", filters, [...invoiceHead, "Attempts", "Last failure", "Last tried (UTC)", "Next attempt (UTC)"], async (tx, limit) =>
      (await tx.select().from(invoices).where(failedWhere(filters)).orderBy(...invoiceOrder(sort)).limit(limit)).map((row) => [...invoiceCells(row), String(row.attempts), row.failureCode ?? "", iso(row.failedAt) ?? "", iso(row.nextAttemptAt) ?? ""]),
    );
  }

  exportRefunds({ sort, ...filters }: OperatorRefundFilter, actor: LogActor, source: Source) {
    return this.export(actor, source, "refund.export", filters, ["Time (UTC)", "Business", "Business ID", "Invoice", "State", "Amount", "Currency", "Reason", "By", "Failure"], async (tx, limit) =>
      (await tx.select().from(refunds).where(refundWhere(filters)).orderBy(...refundOrder(sort)).limit(limit)).map((row) => [
        row.occurredAt.toISOString(), row.businessName, row.businessId, row.invoiceNumber ?? "", row.state, amount(row.amountMinor, row.currency), row.currency, row.reason ?? "", row.requestedBy ?? "Stripe", row.failureCode ?? "",
      ]),
    );
  }

  async invoice(id: string, { permissions }: Pick<OperatorContext, "permissions">): Promise<{ data: OperatorInvoice }> {
    return this.console.run(async (tx) => {
      const row = await this.invoiceRow(tx, id);
      const [business] = permissions.has("businesses.view") ? await tx.select({ email: businesses.ownerEmail }).from(businesses).where(eq(businesses.id, row.businessId)) : [];
      const attempts = await tx.select().from(payments).where(eq(payments.invoiceId, id)).orderBy(desc(payments.occurredAt), asc(payments.id));
      const returned = await tx.select().from(refunds).where(eq(refunds.invoiceId, id)).orderBy(desc(refunds.occurredAt), asc(refunds.id));
      const objections = await tx.select().from(disputes).where(eq(disputes.invoiceId, id)).orderBy(desc(disputes.openedAt), asc(disputes.id));
      const { subtotalMinor, discountMinor, couponId, couponCode, couponMinor, lines, moreLines } = row;
      return {
        data: { ...invoiceSummary(row), subtotalMinor, discountMinor, couponId, couponCode, couponMinor, lines, moreLines, ownerEmail: business?.email ?? null, payments: attempts.map(payment), refunds: returned.map(refund),
          disputes: objections.map(({ invoiceId: _invoiceId, respondBy, openedAt, ...row }) => ({ ...row, respondBy: iso(respondBy), openedAt: openedAt.toISOString() })) },
      };
    });
  }

  /** The first matches by number. */
  async find(search: string, limit: number) {
    return this.console.run((tx) =>
      tx
        .select({ id: invoices.id, number: invoices.number, businessName: invoices.businessName, status: invoices.status })
        .from(invoices)
        .where(textMatch(search, [sql`${invoices.number}`]).contains)
        .orderBy(desc(invoices.issuedAt), asc(invoices.id))
        .limit(limit),
    );
  }

  async refund(paymentId: string, { requestId, amountMinor, reason }: OperatorRefundInput, actor: OperatorContext, source: Source): Promise<{ data: OperatorRefund }> {
    const [paid] = await this.console.run((tx) => tx.select().from(payments).where(eq(payments.id, paymentId)));
    if (!paid) throw notFound();
    const { businessId, businessName, invoiceNumber, currency } = paid;
    const entry: LogEntry = {
      actor, source, action: "payment.refund", reason, businessId, resource: { type: "payment", id: paymentId, label: invoiceNumber ?? businessName }, details: { refund: requestId, amountMinor, currency },
    };
    await this.log.attempt(entry, () => this.money.refund({ workspaceId: businessId, paymentId, requestId, amountMinor, reason, operatorId: actor.id }, (tx) => writeLog(tx, "SUCCESS", entry)));
    return this.console.run(async (tx) => {
      const [row] = await tx.select().from(refunds).where(eq(refunds.id, requestId));
      if (!row) throw notFound();
      return { data: refund(row) };
    });
  }

  async retry(id: string, actor: OperatorContext, source: Source): Promise<{ data: OperatorRetry }> {
    const { businessId, entry } = await this.about(id, { actor, source, action: "invoice.retry" });
    const outcome = await this.log.attempt(entry, () =>
      this.money.retry(businessId, id, (tx) => writeLog(tx, "SUCCESS", entry), (tx, errorCode) => writeLog(tx, "FAILURE", { ...entry, details: { ...entry.details, errorCode } })),
    );
    return { data: { result: outcome.result, failureCode: outcome.result === "DECLINED" ? outcome.failureCode : null } };
  }

  async email(id: string, actor: OperatorContext, source: Source): Promise<{ data: { sent: number } }> {
    const { businessId, entry } = await this.about(id, { actor, source, action: "invoice.email" });
    return { data: { sent: await this.log.attempt(entry, () => this.money.emailCopy(businessId, id, (tx) => writeLog(tx, "SUCCESS", entry))) } };
  }

  async file(id: string): Promise<{ data: { url: string } }> {
    const { businessId } = await this.console.run((tx) => this.invoiceRow(tx, id));
    return { data: { url: await this.money.file(businessId, id) } };
  }

  private async about(id: string, facts: Pick<LogEntry, "actor" | "source" | "action">): Promise<{ businessId: string; entry: LogEntry }> {
    const { businessId, businessName, number, dueMinor, currency } = await this.console.run((tx) => this.invoiceRow(tx, id));
    return { businessId, entry: { ...facts, businessId, resource: { type: "invoice", id, label: number ?? businessName }, ...(facts.action === "invoice.retry" && { details: { amountMinor: dueMinor, currency } }) } };
  }

  private async invoiceRow(tx: Transaction, id: string): Promise<InvoiceRow> {
    const [row] = await tx.select().from(invoices).where(eq(invoices.id, id));
    if (!row) throw notFound();
    return row;
  }

  private invoicePage(where: SQL | undefined, query: { page: number; limit: number; sort: string }) {
    return this.page(sql`${invoices}`, where, query, async (tx, { limit, offset }) =>
      (await tx.select().from(invoices).where(where).orderBy(...invoiceOrder(query.sort)).limit(limit).offset(offset)).map(invoiceSummary),
    );
  }

  private page<T>(table: SQL, where: SQL | undefined, query: { page: number; limit: number }, read: (tx: Transaction, part: { limit: number; offset: number }) => Promise<T[]>) {
    return this.console.run(async (tx) => {
      const counted = await countRows(tx, table, where);
      return { data: await read(tx, pageOf(query)), ...counted };
    });
  }

  /** The rows as CSV, and the record that they were taken out, in one transaction (BR-OPS-010). */
  private export(actor: LogActor, source: Source, action: LogEntry["action"], filters: Record<string, unknown>, head: string[], read: (tx: Transaction, limit: number) => Promise<string[][]>) {
    return this.console.run(async (tx) => {
      const found = await read(tx, operatorListLimit + 1);
      const rows = found.slice(0, operatorListLimit);
      const complete = rows.length === found.length;
      await writeLog(tx, "SUCCESS", { actor, source, action, details: { rows: rows.length, complete, filters } });
      return { csv: toCsv([head, ...rows]), rows: rows.length, complete };
    });
  }
}
