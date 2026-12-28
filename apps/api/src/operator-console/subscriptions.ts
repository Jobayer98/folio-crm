import {
  type OperatorPlanChoice, type OperatorSubscriptionAction, type OperatorSubscriptionCancel, type OperatorSubscriptionChange as ChangeInput, type OperatorSubscriptionFilter, type OperatorSubscriptionPage, type OperatorSubscriptionReason,
  type OperatorSubscriptionRequest, type OperatorTrialExtension, operatorListLimit,
} from "@folio/contracts/operator-console";
import {
  operatorBusinessAddons as addons, operatorBusinesses as businesses, operatorCoupons as coupons, operatorInvoices as invoices, operatorPayments as payments, operatorPlans as plans, operatorSubscriptionEvents as events,
  operatorSubscriptionList as subscriptions,
} from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, asc, desc, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { SubscriptionActions, discounted } from "../billing/public.js";
import { OperatorDatabase, endOfDay, notFound, startOfDay, textMatch, toCsv, type Transaction } from "../platform/public.js";
import { Businesses } from "./businesses.js";
import type { Source } from "./http.js";
import { countRows, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import { major } from "./periods.js";
import type { OperatorContext } from "./sign-in.js";
import type { OperatorSubscription, OperatorSubscriptionChange, OperatorSubscriptionEvent, OperatorSubscriptionRenewal, OperatorSubscriptionSummary } from "./subscriptions-types.js";

type Row = typeof subscriptions.$inferSelect;
const EVENTS = 200;
const iso = (time: Date | null) => time?.toISOString() ?? null;

/** What the state allows (BR-OPS-023, BR-OPS-024). Billing checks it again under a lock. */
function actionsOf({ status, ending, pendingKind, businessStatus, plannedPlanCode }: Row): OperatorSubscriptionAction[] {
  if (pendingKind || businessStatus === "ERASING") return [];
  const planned: OperatorSubscriptionAction[] = plannedPlanCode ? ["REMOVE_CHANGE"] : [];
  switch (status) {
    case "TRIALING":
      return ["CHANGE_PLAN", "EXTEND_TRIAL", "CANCEL_NOW"];
    case "ACTIVE":
      return ending ? ["KEEP", "CANCEL_NOW"] : ["CHANGE_PLAN", ...planned, "PAUSE", "CANCEL_AT_END", "CANCEL_NOW"];
    case "PAST_DUE":
      return ["CHANGE_PLAN", ...planned, "CANCEL_NOW"];
    case "PAUSED":
      return ["RESUME", "CHANGE_PLAN", "CANCEL_NOW"];
    case "EXPIRED":
      return ["CHANGE_PLAN", "EXTEND_TRIAL"];
    case "CANCELED":
      return ["CHANGE_PLAN"];
  }
}

const summary = (row: Row): OperatorSubscriptionSummary => ({
  businessId: row.businessId, businessName: row.businessName, businessStatus: row.businessStatus, planCode: row.planCode, planName: row.planName, planVersion: row.planVersion, currency: row.currency, interval: row.interval, seats: row.seats,
  status: row.status, ending: row.ending, readOnly: row.readOnly, mrrMinor: row.mrrMinor, nextKind: row.nextKind, nextAt: iso(row.nextAt), pending: row.pendingKind, actions: actionsOf(row),
});
const event = ({ id, kind, state, details, category, reason, requestedBy, failureCode, occurredAt }: typeof events.$inferSelect): OperatorSubscriptionEvent => ({
  id, kind, state, from: details.from ?? null, to: details.to ?? null, interval: details.interval ?? null, prorationMinor: details.prorationMinor ?? null, currency: details.currency ?? null, days: details.days ?? null, at: details.at ?? null,
  category, reason, by: requestedBy, failureCode, occurredAt: occurredAt.toISOString(),
});

const matching = ({ search, status, plan, interval, from, to }: Omit<OperatorSubscriptionFilter, "sort">): SQL | undefined =>
  and(
    search ? textMatch(search, [sql`${subscriptions.businessName}`]).contains : undefined,
    status ? inArray(subscriptions.status, status) : undefined,
    plan ? inArray(subscriptions.planCode, plan) : undefined,
    interval ? eq(subscriptions.interval, interval) : undefined,
    from ? gte(subscriptions.nextAt, startOfDay(from, "UTC")) : undefined,
    to ? lt(subscriptions.nextAt, endOfDay(to, "UTC")) : undefined,
  );
function order(sort: OperatorSubscriptionFilter["sort"]): SQL[] {
  const direction = sort.startsWith("-") ? sql`desc nulls last` : sql`asc nulls last`;
  const orders = {
    business: [sql`lower(${subscriptions.businessName})`],
    plan: [sql`lower(${subscriptions.planName})`, sql`${subscriptions.planVersion}`],
    interval: [sql`${subscriptions.interval}`],
    status: [sql`array_position(array['TRIALING', 'ACTIVE', 'PAST_DUE', 'PAUSED', 'CANCELED', 'EXPIRED'], ${subscriptions.status})`],
    // Amounts of two currencies cannot be compared, so each currency stays together.
    mrr: [sql`${subscriptions.currency}`, sql`${subscriptions.mrrMinor}`],
    next: [sql`${subscriptions.nextAt}`],
  };
  return [...orders[sort.replace("-", "") as keyof typeof orders].map((by) => sql`${by} ${direction}`), sql`lower(${subscriptions.businessName})`, sql`${subscriptions.businessId}`];
}

/** Subscriptions as Billing has them, and what an operator can do with them (BR-OPS-022 to BR-OPS-024). No ID of Stripe's comes out of here. */
@Injectable()
export class SubscriptionRecords {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
    @Inject(SubscriptionActions) private readonly commands: SubscriptionActions,
    @Inject(Businesses) private readonly businesses: Businesses,
  ) {}

  async list(query: OperatorSubscriptionPage) {
    return this.console.run(async (tx) => {
      const where = matching(query);
      const { limit, offset } = pageOf(query);
      const counted = await countRows(tx, sql`${subscriptions}`, where);
      return { data: (await tx.select().from(subscriptions).where(where).orderBy(...order(query.sort)).limit(limit).offset(offset)).map(summary), ...counted };
    });
  }

  /** The same rows as CSV, and the record that they were taken out, in one transaction (BR-OPS-010). */
  async export({ sort, ...filters }: OperatorSubscriptionFilter, actor: OperatorContext, source: Source) {
    return this.console.run(async (tx) => {
      const found = await tx.select().from(subscriptions).where(matching(filters)).orderBy(...order(sort)).limit(operatorListLimit + 1);
      const rows = found.slice(0, operatorListLimit);
      const complete = rows.length === found.length;
      await writeLog(tx, "SUCCESS", { actor, source, action: "subscription.export", details: { rows: rows.length, complete, filters } });
      const head = ["Business", "Business ID", "Plan", "Version", "Interval", "Seats", "Subscription", "Ending", "MRR", "Currency", "Next date (UTC)", "What happens then", "Business status"];
      const body = rows.map((row) => [
        row.businessName, row.businessId, row.planName, String(row.planVersion), row.interval, String(row.seats), row.status, row.ending ? "yes" : "no", String(major(row.mrrMinor, row.currency) ?? ""), row.currency, iso(row.nextAt) ?? "",
        row.nextKind ?? "", row.businessStatus,
      ]);
      return { csv: toCsv([head, ...body]), rows: rows.length, complete };
    });
  }

  async counts() {
    const of = (condition: SQL) => sql<number>`count(*) filter (where ${condition})::int`;
    const { status, ending } = subscriptions;
    return this.console.run(async (tx) => {
      const [found] = await tx
        .select({
          active: of(sql`${status} = 'ACTIVE'`), ending: of(sql`${ending}`), trialing: of(sql`${status} = 'TRIALING'`), pastDue: of(sql`${status} = 'PAST_DUE'`), paused: of(sql`${status} = 'PAUSED'`),
          canceled: of(sql`${status} = 'CANCELED'`), expired: of(sql`${status} = 'EXPIRED'`),
        })
        .from(subscriptions);
      if (!found) throw notFound();
      const mrr = await tx.select({ currency: subscriptions.currency, mrrMinor: sql<number>`sum(${subscriptions.mrrMinor})::double precision` }).from(subscriptions).groupBy(subscriptions.currency).orderBy(asc(subscriptions.currency));
      const held = await tx.selectDistinct({ code: subscriptions.planCode, name: subscriptions.planName }).from(subscriptions).orderBy(asc(subscriptions.planName), asc(subscriptions.planCode));
      const offers = await tx
        .select({ code: plans.code, name: plans.name, version: plans.number, currency: plans.currency, monthlyMinor: plans.monthlyMinor, yearlyMinor: plans.yearlyMinor })
        .from(plans)
        .where(eq(plans.status, "ACTIVE"))
        .orderBy(asc(plans.name), asc(plans.code));
      return { data: { mrr, ...found, plans: held, offers } };
    });
  }

  async get(id: string, { permissions }: Pick<OperatorContext, "permissions">): Promise<{ data: OperatorSubscription }> {
    return this.console.run(async (tx) => {
      const row = await this.row(tx, id);
      const [business] = await tx.select({ email: businesses.ownerEmail, priceMinor: businesses.priceMinor }).from(businesses).where(eq(businesses.id, id));
      const priceMinor = business?.priceMinor ?? 0;
      const bought = await tx.select({ name: addons.name, quantity: addons.quantity, priceMinor: addons.priceMinor }).from(addons).where(eq(addons.businessId, id)).orderBy(asc(addons.name), asc(addons.id));
      const [found] = row.couponId ? await tx.select({ id: coupons.id, code: coupons.code, percent: coupons.percent, amountMinor: coupons.amountMinor, currency: coupons.currency }).from(coupons).where(eq(coupons.id, row.couponId)) : [];
      const coupon = found ? { ...found, endsAt: iso(row.discountEndsAt) } : null;
      const { plannedPlanCode, plannedPlanName, plannedPlanVersion, plannedInterval, plannedMinor, plannedAt } = row;
      const planned =
        plannedPlanCode && plannedPlanName && plannedPlanVersion && plannedInterval && plannedMinor !== null && plannedAt
          ? { planCode: plannedPlanCode, planName: plannedPlanName, planVersion: plannedPlanVersion, interval: plannedInterval, amountMinor: plannedMinor, at: plannedAt.toISOString() }
          : null;
      const whole = planned?.amountMinor ?? priceMinor * row.seats + bought.reduce((sum, addon) => sum + addon.priceMinor * addon.quantity, 0);
      const history = await tx.select().from(events).where(eq(events.businessId, id)).orderBy(desc(events.occurredAt), asc(events.id)).limit(EVENTS);
      return {
        data: {
          ...summary(row), startedAt: row.startedAt.toISOString(), periodEndsAt: iso(row.periodEndsAt), ownerEmail: permissions.has("businesses.view") ? (business?.email ?? null) : null, priceMinor, addons: bought, coupon, planned,
          renewal: row.nextKind === "RENEWS" && row.nextAt ? await this.renewal(tx, id, row.nextAt, whole, coupon) : null,
          unpaid: await this.unpaid(tx, id), events: history.map(event),
        },
      };
    });
  }

  /** What the next invoice comes to, as far as Folio can tell before the provider writes it. */
  private async renewal(tx: Transaction, id: string, at: Date, whole: number, coupon: { percent: number | null; amountMinor: number | null; endsAt: string | null } | null): Promise<OperatorSubscriptionRenewal> {
    const applies = coupon && (!coupon.endsAt || new Date(coupon.endsAt) > at) ? coupon : null;
    const [upgrades] = await tx
      .select({ minor: sql<number>`coalesce(sum((${events.details} ->> 'prorationMinor')::bigint), 0)::double precision` })
      .from(events)
      .where(
        and(
          eq(events.businessId, id), eq(events.kind, "PLAN_CHANGED"), eq(events.state, "DONE"),
          sql`${events.occurredAt} > coalesce((select max(${invoices.issuedAt}) from ${invoices} where ${invoices.businessId} = ${id}), '-infinity')`,
        ),
      );
    const [paid] = await tx
      .select({ method: payments.method, cardBrand: payments.cardBrand, cardLast4: payments.cardLast4 })
      .from(payments)
      .where(and(eq(payments.businessId, id), isNotNull(payments.method), inArray(payments.status, ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"])))
      .orderBy(desc(payments.occurredAt), asc(payments.id))
      .limit(1);
    return {
      at: at.toISOString(), amountMinor: whole, discountMinor: whole - discounted(whole, applies), differenceMinor: upgrades?.minor ?? 0, method: paid ? (paid.cardBrand ?? paid.method) : null, cardLast4: paid?.cardLast4 ?? null,
    };
  }

  private async unpaid(tx: Transaction, id: string) {
    const open = await tx.select({ id: invoices.id, dueMinor: invoices.dueMinor, currency: invoices.currency }).from(invoices).where(and(eq(invoices.businessId, id), eq(invoices.status, "OPEN"))).orderBy(desc(invoices.issuedAt), asc(invoices.id));
    const [latest] = open;
    if (!latest) return null;
    const same = open.filter(({ currency }) => currency === latest.currency);
    return { invoices: same.length, amountMinor: same.reduce((sum, { dueMinor }) => sum + dueMinor, 0), currency: latest.currency, invoiceId: latest.id };
  }

  async preview(id: string, choice: OperatorPlanChoice): Promise<{ data: OperatorSubscriptionChange }> {
    await this.console.run((tx) => this.row(tx, id));
    const { plan, entitlements, at, prorationAt, ...change } = await this.commands.preview(id, choice);
    const { data: use } = await this.businesses.usage(id);
    const exceeded = use.items.flatMap(({ key, used }) => {
      const limit = entitlements[key] ?? 0;
      return used !== null && used > limit ? [{ key, used, limit }] : [];
    });
    return { data: { ...change, planCode: plan.code, planName: plan.name, planVersion: plan.number, interval: plan.interval, currency: plan.currency, at: iso(at), prorationAt: iso(prorationAt), exceeded } };
  }

  changePlan(id: string, { requestId, reason, prorationAt, ...choice }: ChangeInput, actor: OperatorContext, source: Source) {
    return this.act(id, { actor, source, action: "subscription.change-plan", reason }, requestId, (request, note) => this.commands.changePlan(request, { ...choice, reason, prorationAt: prorationAt ? new Date(prorationAt) : null }, note));
  }

  removePlannedChange(id: string, { requestId }: OperatorSubscriptionRequest, actor: OperatorContext, source: Source) {
    return this.act(id, { actor, source, action: "subscription.remove-planned-change" }, requestId, (request, note) => this.commands.removePlannedChange(request, note));
  }

  extendTrial(id: string, { requestId, days, reason }: OperatorTrialExtension, actor: OperatorContext, source: Source) {
    return this.act(id, { actor, source, action: "subscription.extend-trial", reason }, requestId, (request, note) => this.commands.extendTrial(request, { days, reason }, note));
  }

  pause(id: string, { requestId, reason }: OperatorSubscriptionReason, actor: OperatorContext, source: Source) {
    return this.act(id, { actor, source, action: "subscription.pause", reason }, requestId, (request, note) => this.commands.pause(request, { reason }, note));
  }

  resume(id: string, { requestId, reason }: OperatorSubscriptionReason, actor: OperatorContext, source: Source) {
    return this.act(id, { actor, source, action: "subscription.resume", reason }, requestId, (request, note) => this.commands.resume(request, { reason }, note));
  }

  cancel(id: string, { requestId, when, category, reason }: OperatorSubscriptionCancel, actor: OperatorContext, source: Source) {
    return this.act(id, { actor, source, action: "subscription.cancel", reason }, requestId, (request, note) => this.commands.cancel(request, { when, category, reason }, note));
  }

  keep(id: string, { requestId }: OperatorSubscriptionRequest, actor: OperatorContext, source: Source) {
    return this.act(id, { actor, source, action: "subscription.keep" }, requestId, (request, note) => this.commands.keep(request, note));
  }

  /** Billing makes the change in the business's own context; the log entry commits with the request or not at all. */
  private async act(
    id: string,
    facts: Pick<LogEntry, "actor" | "source" | "action" | "reason"> & { actor: OperatorContext },
    requestId: string,
    work: (request: { workspaceId: string; requestId: string; operatorId: string }, note: (tx: Transaction, facts: Pick<LogEntry, "before" | "after" | "details">) => Promise<void>) => Promise<void>,
  ) {
    const { businessName } = await this.console.run((tx) => this.row(tx, id));
    const entry: LogEntry = { ...facts, businessId: id, resource: { type: "subscription", id, label: businessName } };
    await this.log.attempt(entry, () => work({ workspaceId: id, requestId, operatorId: facts.actor.id }, (tx, more) => writeLog(tx, "SUCCESS", { ...entry, ...more })));
    return this.get(id, facts.actor);
  }

  private async row(tx: Transaction, id: string): Promise<Row> {
    const [row] = await tx.select().from(subscriptions).where(eq(subscriptions.businessId, id));
    if (!row) throw notFound();
    return row;
  }
}
