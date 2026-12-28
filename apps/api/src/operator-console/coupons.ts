import { type OperatorCouponEnabled, type OperatorCouponFields, type OperatorCouponFilter, type OperatorCouponPage, type OperatorCouponRedemptionsPage, type OperatorCouponUpdate, operatorListLimit } from "@folio/contracts/operator-console";
import { operatorCouponRedemptions as redemptions, operatorCoupons as coupons, operatorInvoices as invoices, operatorPlans as plans, operatorSubscriptions as subscriptions } from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, asc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { type CouponRow, couponRow, createCoupon, setCouponEnabled, updateCoupon } from "../billing/public.js";
import { OperatorDatabase, notFound, textMatch, toCsv, type Transaction } from "../platform/public.js";
import type { OperatorCoupon, OperatorCouponPlan } from "./coupons-types.js";
import type { Source } from "./http.js";
import { countRows, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import type { OperatorContext } from "./sign-in.js";

type Row = typeof coupons.$inferSelect;
const matching = ({ search, status, kind }: Pick<OperatorCouponFilter, "search" | "status" | "kind">): SQL | undefined =>
  and(
    search ? textMatch(search, [sql`${coupons.code}`, sql`${coupons.name}`]).contains : undefined,
    status ? inArray(coupons.status, status) : undefined,
    kind ? inArray(coupons.kind, kind) : undefined,
  );

function order(sort: OperatorCouponFilter["sort"]): SQL[] {
  const direction = sort.startsWith("-") ? sql`desc` : sql`asc`;
  const orders = {
    code: [sql`${coupons.code}`],
    // Percentages and amounts cannot be compared, so each kind stays together.
    discount: [sql`${coupons.kind}`, sql`coalesce(${coupons.percent}, ${coupons.amountMinor})`],
    until: [sql`${coupons.validUntil}`],
    used: [sql`${coupons.used}`],
    status: [sql`array_position(array['ACTIVE', 'SCHEDULED', 'EXHAUSTED', 'EXPIRED', 'DISABLED'], ${coupons.status})`],
    created: [sql`${coupons.createdAt}`],
  };
  return [...orders[sort.replace("-", "") as keyof typeof orders].map((by) => sql`${by} ${direction}`), sql`${coupons.code}`];
}

async function shown(tx: Transaction, rows: readonly Row[]): Promise<OperatorCoupon[]> {
  const codes = [...new Set(rows.flatMap(({ planCodes }) => planCodes))];
  const named: OperatorCouponPlan[] = codes.length === 0 ? [] : await tx.select({ code: plans.code, name: plans.name }).from(plans).where(inArray(plans.code, codes)).orderBy(asc(plans.name), asc(plans.code));
  const ids = rows.map(({ id }) => id);
  const savings =
    ids.length === 0
      ? []
      : await tx
          .select({ couponId: invoices.couponId, currency: invoices.currency, amountMinor: sql<number>`sum(${invoices.couponMinor})::double precision` })
          .from(invoices)
          .where(and(inArray(invoices.couponId, ids), eq(invoices.status, "PAID"), gt(invoices.couponMinor, 0)))
          .groupBy(invoices.couponId, invoices.currency)
          .orderBy(asc(invoices.currency));
  return rows.map(({ enabled: _enabled, createdBy: _createdBy, planCodes, createdAt, updatedAt, ...row }) => ({
    ...row, saved: savings.filter(({ couponId }) => couponId === row.id).map(({ currency, amountMinor }) => ({ currency, amountMinor })), plans: named.filter(({ code }) => planCodes.includes(code)), createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(),
  }));
}

const about = ({ id, code }: Pick<CouponRow, "id" | "code">) => ({ type: "coupon" as const, id, label: code });
const terms = ["code", "name", "kind", "percent", "amountMinor", "duration", "months", "validFrom", "validUntil", "maxUses"] as const;
type Terms = Pick<CouponRow, (typeof terms)[number]> & { planCodes: readonly string[] };
/** For the log: only what is different. */
function difference(from: Terms, to: Terms) {
  const [before, after]: [Record<string, unknown>, Record<string, unknown>] = [{}, {}];
  for (const field of [...terms, "planCodes"] as const) {
    const [a, b] = field === "planCodes" ? [[...from.planCodes].sort(), [...to.planCodes].sort()] : [from[field], to[field]];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    before[field] = a;
    after[field] = b;
  }
  return { before, after };
}

/** Discounts for a code (BR-OPS-026). Billing holds the rules; here each change gets its log entry in the same transaction. */
@Injectable()
export class Coupons {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  async list(filter: OperatorCouponPage) {
    const { limit, offset } = pageOf(filter);
    return this.console.run(async (tx) => {
      const where = matching(filter);
      const counted = await countRows(tx, sql`${coupons}`, where);
      const rows = await tx.select().from(coupons).where(where).orderBy(...order(filter.sort)).limit(limit).offset(offset);
      return { data: await shown(tx, rows), ...counted };
    });
  }

  /** The same rows as CSV, and the record that they were taken out, in one transaction (BR-OPS-010). */
  async export(filter: OperatorCouponFilter, actor: OperatorContext, source: Source) {
    return this.console.run(async (tx) => {
      const found = await tx.select().from(coupons).where(matching(filter)).orderBy(...order(filter.sort)).limit(operatorListLimit + 1);
      const rows = await shown(tx, found.slice(0, operatorListLimit));
      const complete = rows.length === found.length;
      const { sort: _order, ...filters } = filter;
      await writeLog(tx, "SUCCESS", { actor, source, action: "coupon.export", details: { rows: rows.length, complete, filters } });
      const amount = (minor: number, currency: string) => {
        const digits = new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
        return (minor / 10 ** digits).toFixed(digits);
      };
      const head = ["Code", "Internal name", "Status", "Percent off", "Amount off", "Currency", "Applies to", "Months", "Valid from", "Valid until", "Used", "Limit", "Plans"];
      const body = rows.map((row) => [
        row.code, row.name, row.status, String(row.percent ?? ""), row.amountMinor !== null && row.currency ? amount(row.amountMinor, row.currency) : "", row.currency ?? "", row.duration, String(row.months ?? ""),
        row.validFrom, row.validUntil, String(row.used), String(row.maxUses ?? ""), row.plans.map(({ name }) => name).join(", "),
      ]);
      return { csv: toCsv([head, ...body]), rows: rows.length, complete };
    });
  }

  async counts() {
    return this.console.run(async (tx) => {
      const [found] = await tx
        .select({
          active: sql<number>`count(*) filter (where ${coupons.status} = 'ACTIVE')::int`,
          scheduled: sql<number>`count(*) filter (where ${coupons.status} = 'SCHEDULED')::int`,
          used: sql<number>`coalesce(sum(${coupons.used}), 0)::int`,
        })
        .from(coupons);
      const [running] = await tx.select({ discounted: sql<number>`count(${subscriptions.couponId})::int` }).from(subscriptions).where(ne(subscriptions.state, "LOCKED"));
      const onSale = await tx.select({ code: plans.code, name: plans.name, currency: plans.currency, isDefault: plans.isDefault }).from(plans).where(eq(plans.status, "ACTIVE")).orderBy(asc(plans.name), asc(plans.code));
      if (!found || !running) throw notFound();
      return { data: { ...found, ...running, plans: onSale.map(({ code, name }) => ({ code, name })), currency: onSale.find(({ isDefault }) => isDefault)?.currency ?? null } };
    });
  }

  get(id: string): Promise<{ data: OperatorCoupon }> {
    return this.console.run(async (tx) => {
      const [data] = await shown(tx, await tx.select().from(coupons).where(eq(coupons.id, id)));
      if (!data) throw notFound();
      return { data };
    });
  }

  /** The businesses that use it or did, without those that were erased. */
  async redemptions(id: string, query: OperatorCouponRedemptionsPage) {
    const { limit, offset } = pageOf(query);
    return this.console.run(async (tx) => {
      await couponRow(tx, id);
      const where = and(eq(redemptions.couponId, id), query.search ? textMatch(query.search, [sql`${redemptions.name}`]).contains : undefined);
      const counted = await countRows(tx, sql`${redemptions}`, where);
      const by = query.sort.endsWith("name") ? sql`lower(${redemptions.name})` : sql`${redemptions.redeemedAt}`;
      const rows = await tx
        .select({ businessId: redemptions.businessId, name: redemptions.name, planName: redemptions.planName, redeemedAt: redemptions.redeemedAt, running: redemptions.running })
        .from(redemptions)
        .where(where)
        .orderBy(sql`${by} ${query.sort.startsWith("-") ? sql`desc` : sql`asc`}`, asc(redemptions.businessId))
        .limit(limit)
        .offset(offset);
      return { data: rows.map((row) => ({ ...row, redeemedAt: row.redeemedAt.toISOString() })), ...counted };
    });
  }

  async create(fields: OperatorCouponFields, actor: OperatorContext, source: Source) {
    const facts = { actor, source, action: "coupon.create" as const };
    const { id } = await this.log.attempt({ ...facts, details: { code: fields.code } }, () =>
      this.console.run(async (tx) => {
        const row = await createCoupon(tx, fields, actor.id);
        await writeLog(tx, "SUCCESS", { ...facts, resource: about(row), after: { ...fields } });
        return row;
      }),
    );
    return this.get(id);
  }

  async update(id: string, { version, ...fields }: OperatorCouponUpdate, actor: OperatorContext, source: Source) {
    await this.change(id, { actor, source, action: "coupon.update" }, async (tx) => {
      const { before, plansBefore } = await updateCoupon(tx, id, version, fields);
      return { resource: about({ id, code: fields.code }), ...difference({ ...before, planCodes: plansBefore }, fields) };
    });
    return this.get(id);
  }

  async setEnabled(id: string, { version, enabled }: OperatorCouponEnabled, actor: OperatorContext, source: Source) {
    await this.change(id, { actor, source, action: enabled ? "coupon.enable" : "coupon.disable" }, async (tx) => {
      await setCouponEnabled(tx, id, version, enabled);
      return { before: { enabled: !enabled }, after: { enabled } };
    });
    return this.get(id);
  }

  /** Makes a change and its log entry together; what was refused or broke is logged as such. */
  private async change(id: string, facts: Pick<LogEntry, "actor" | "source" | "action">, work: (tx: Transaction) => Promise<Pick<LogEntry, "before" | "after" | "resource">>): Promise<void> {
    const entry: LogEntry = { ...facts, resource: about(await this.console.run((tx) => couponRow(tx, id))) };
    await this.log.attempt(entry, () => this.console.run(async (tx) => writeLog(tx, "SUCCESS", { ...entry, ...(await work(tx)) })));
  }
}

