import {
  operatorListLimit, type OperatorBusinessActivityPage, type OperatorBusinessFilter, type OperatorBusinessMembersPage, type OperatorBusinessPage, type OperatorBusinessReactivate, type OperatorBusinessSuspend, type OperatorPage, type SuspensionCategory,
} from "@folio/contracts/operator-console";
import {
  operatorBusinessAddons as addons, operatorCouponRedemptions as redemptions, operatorCoupons as coupons, operatorSubscriptions as subscriptions,
  operatorAuditLogs as logs, operatorBusinessConnections as connections, operatorBusinessMembers as members, operatorBusinessMeters as meters, operatorBusinesses as businesses, operatorUsers as people, operators,
} from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { raise } from "../billing/public.js";
import { Database, OperatorDatabase, endOfDay, notFound, startOfDay, textMatch, toCsv, type Transaction } from "../platform/public.js";
import { reactivateWorkspace, suspendWorkspace } from "../tenancy/public.js";
import type { OperatorBusiness, OperatorBusinessUsageItem } from "./businesses-types.js";
import type { Source } from "./http.js";
import { countRows, entriesOf, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogActor, type LogEntry } from "./log.js";
import type { OperatorContext } from "./sign-in.js";

const TRIAL_ENDING_DAYS = 7;
const OTHER_WORKSPACES = 100;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const columns = {
  id: businesses.id,
  name: businesses.name,
  status: businesses.status,
  ownerId: businesses.ownerId,
  ownerName: businesses.ownerName,
  ownerEmail: businesses.ownerEmail,
  members: businesses.members,
  planCode: businesses.planCode,
  planName: businesses.planName,
  subscription: businesses.subscriptionState,
  registeredAt: businesses.createdAt,
  lastActivityAt: businesses.lastActivityAt,
  version: businesses.version,
};
type Full = typeof businesses.$inferSelect;
type Row = Pick<Full, "id" | "name" | "status" | "ownerId" | "ownerName" | "ownerEmail" | "members" | "planCode" | "planName" | "lastActivityAt" | "version"> & { subscription: Full["subscriptionState"]; registeredAt: Date };

const summary = ({ ownerId, ownerName, ownerEmail, registeredAt, lastActivityAt, ...row }: Row) => ({
  ...row,
  owner: ownerId && ownerName && ownerEmail ? { id: ownerId, name: ownerName, email: ownerEmail } : null,
  registeredAt: registeredAt.toISOString(),
  lastActivityAt: lastActivityAt?.toISOString() ?? null,
});

const matching = ({ search, plan, status, subscription, from, to }: OperatorBusinessFilter): SQL | undefined =>
  and(
    search ? (uuid.test(search) ? eq(businesses.id, search) : textMatch(search, [sql`${businesses.name}`, sql`${businesses.ownerName}`, sql`${businesses.ownerEmail}`]).contains) : undefined,
    plan ? inArray(businesses.planCode, plan) : undefined,
    status ? inArray(businesses.status, status) : undefined,
    subscription ? inArray(businesses.subscriptionState, subscription) : undefined,
    from ? gte(businesses.createdAt, startOfDay(from, "UTC")) : undefined,
    to ? lt(businesses.createdAt, endOfDay(to, "UTC")) : undefined,
  );
const orders = {
  name: sql`lower(${businesses.name})`,
  owner: sql`lower(${businesses.ownerName})`,
  plan: sql`lower(${businesses.planName})`,
  members: sql`${businesses.members}`,
  status: sql`${businesses.status}`,
  subscription: sql`${businesses.subscriptionState}`,
  registered: sql`${businesses.createdAt}`,
  activity: sql`${businesses.lastActivityAt}`,
};
function order(sort: OperatorBusinessFilter["sort"]): SQL[] {
  const by = orders[sort.replace("-", "") as keyof typeof orders];
  // What a business does not have comes last, whichever way.
  return [sort.startsWith("-") ? sql`${by} desc nulls last` : sql`${by} asc nulls last`, sql`${businesses.id}`];
}

const memberOrders = {
  name: sql`lower(${members.name})`,
  role: sql`array_position(array['OWNER', 'ADMIN', 'MANAGER', 'REP', 'CUSTOM'], ${members.role})`,
  joined: sql`${members.joinedAt}`,
};

/** The businesses on the platform: what they pay for, who is in them and how much they use, never their records (BR-OPS-012, BR-OPS-013). */
@Injectable()
export class Businesses {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(Database) private readonly database: Database,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  async list(filter: OperatorBusinessPage) {
    const { limit, offset } = pageOf(filter);
    return this.console.run(async (tx) => {
      const where = matching(filter);
      const counted = await countRows(tx, sql`${businesses}`, where);
      const rows = await tx.select(columns).from(businesses).where(where).orderBy(...order(filter.sort)).limit(limit).offset(offset);
      return { data: rows.map(summary), ...counted };
    });
  }

  /** The same rows as CSV, and the record that they were taken out, in one transaction (BR-OPS-010). */
  async export(filter: OperatorBusinessFilter, actor: LogActor, source: Source) {
    return this.console.run(async (tx) => {
      const found = await tx.select(columns).from(businesses).where(matching(filter)).orderBy(...order(filter.sort)).limit(operatorListLimit + 1);
      const rows = found.slice(0, operatorListLimit);
      const complete = rows.length === found.length;
      const { sort: _order, ...filters } = filter;
      await writeLog(tx, "SUCCESS", { actor, source, action: "business.export", details: { rows: rows.length, complete, filters } });
      const head = ["Business", "Business ID", "Owner", "Owner email", "Plan", "Members", "Business status", "Subscription", "Registered (UTC)", "Last activity (UTC)"];
      const body = rows.map((row) => [
        row.name, row.id, row.ownerName ?? "", row.ownerEmail ?? "", row.planName ?? "", String(row.members), row.status, row.subscription ?? "", row.registeredAt.toISOString(), row.lastActivityAt?.toISOString() ?? "",
      ]);
      return { csv: toCsv([head, ...body]), rows: rows.length, complete };
    });
  }

  /** Business status and subscription are counted apart: neither says anything about the other (BR-OPS-016). */
  async counts() {
    const of = (condition: SQL) => sql<number>`count(*) filter (where ${condition})::int`;
    const state = (value: string) => sql`${businesses.subscriptionState} = ${value}`;
    const { found, plans } = await this.console.run(async (tx) => {
      const [found] = await tx
        .select({
          all: sql<number>`count(*)::int`,
          active: of(sql`${businesses.status} = 'ACTIVE'`),
          suspended: of(sql`${businesses.status} = 'SUSPENDED'`),
          erasing: of(sql`${businesses.status} = 'ERASING'`),
          trialing: of(state("TRIALING")),
          trialsEndingSoon: of(sql`${state("TRIALING")} and ${businesses.trialEndsAt} <= statement_timestamp() + make_interval(days => ${TRIAL_ENDING_DAYS})`),
          pastDue: of(state("PAST_DUE")),
        })
        .from(businesses);
      const plans = await tx.selectDistinct({ code: businesses.planCode, name: businesses.planName }).from(businesses).orderBy(asc(businesses.planName), asc(businesses.planCode));
      return { found, plans };
    });
    if (!found) throw notFound();
    return { data: { ...found, plans: plans.flatMap(({ code, name }) => (code && name ? [{ code, name }] : [])) } };
  }

  async get(id: string): Promise<{ data: OperatorBusiness }> {
    return this.console.run(async (tx) => {
      const row = await this.row(tx, id);
      const [by] = row.suspendedBy ? await tx.select({ name: operators.name }).from(operators).where(eq(operators.id, row.suspendedBy)) : [];
      const { suspendedAt, suspensionCategory, suspensionNote, planCode, planName, planVersion, planInterval, priceMinor, priceCurrency, subscriptionState, seats } = row;
      const [cost] = await tx.select({ recurringMinor: subscriptions.recurringMinor }).from(subscriptions).where(eq(subscriptions.businessId, id));
      const bought = await this.addons(tx, id);
      const [coupon] = await tx
        .select({
          id: coupons.id, code: coupons.code, percent: coupons.percent, amountMinor: coupons.amountMinor, currency: coupons.currency, duration: coupons.duration, months: coupons.months,
          redeemedAt: redemptions.redeemedAt, running: redemptions.running, endsAt: redemptions.endsAt,
        })
        .from(redemptions)
        .innerJoin(coupons, eq(coupons.id, redemptions.couponId))
        .where(eq(redemptions.businessId, id))
        .orderBy(desc(redemptions.running), desc(redemptions.redeemedAt))
        .limit(1);
      return {
        data: {
          ...summary({
            id: row.id, name: row.name, status: row.status, ownerId: row.ownerId, ownerName: row.ownerName, ownerEmail: row.ownerEmail, members: row.members,
            planCode, planName, subscription: subscriptionState, registeredAt: row.createdAt, lastActivityAt: row.lastActivityAt, version: row.version,
          }),
          erasureDueAt: row.erasureDueAt?.toISOString() ?? null,
          suspension: suspendedAt && suspensionCategory && suspensionNote ? { suspendedAt: suspendedAt.toISOString(), category: suspensionCategory as SuspensionCategory, note: suspensionNote, by: by?.name ?? null } : null,
          billing:
            planCode && planName && planVersion && planInterval && priceMinor !== null && priceCurrency && subscriptionState && seats !== null
              ? {
                  planCode, planName, planVersion, state: subscriptionState, interval: planInterval, priceMinor, currency: priceCurrency, seats,
                  trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
                  periodEndsAt: row.periodEndsAt?.toISOString() ?? null,
                  graceEndsAt: row.graceEndsAt?.toISOString() ?? null,
                  recurringMinor: cost?.recurringMinor ?? 0,
                  addons: bought,
                  coupon: coupon ? { ...coupon, redeemedAt: coupon.redeemedAt.toISOString(), endsAt: coupon.endsAt?.toISOString() ?? null } : null,
                }
              : null,
        },
      };
    });
  }

  /** A business is one workspace (BR-OPS-013). It comes first, then the others its Owners own: each is a business of its own. */
  async workspaces(id: string) {
    return this.console.run(async (tx) => {
      const own = await this.row(tx, id);
      const others = await tx
        .select()
        .from(businesses)
        .where(
          sql`${businesses.id} <> ${id} and ${businesses.id} in (
            select other.business_id from operator_business_members own join operator_business_members other on other.user_id = own.user_id
            where own.business_id = ${id} and own.role = 'OWNER' and own.status = 'ACTIVE' and other.role = 'OWNER' and other.status = 'ACTIVE')`,
        )
        .orderBy(sql`lower(${businesses.name})`, asc(businesses.id))
        .limit(OTHER_WORKSPACES);
      return {
        data: [own, ...others].map(({ id, name, status, createdAt, members, countedDay, contacts, companies, leads, deals }) => ({
          id, name, status, createdAt: createdAt.toISOString(), members, countedDay, contacts, companies, leads, deals,
        })),
      };
    });
  }

  async members(id: string, query: OperatorBusinessMembersPage) {
    const { limit, offset } = pageOf(query);
    return this.console.run(async (tx) => {
      await this.row(tx, id);
      const where = and(
        eq(members.businessId, id),
        query.search ? textMatch(query.search, [sql`${members.name}`, sql`${members.email}`]).contains : undefined,
        query.role ? inArray(members.role, query.role) : undefined,
        query.status ? inArray(members.status, query.status) : undefined,
      );
      const by = memberOrders[query.sort.replace("-", "") as keyof typeof memberOrders];
      const counted = await countRows(tx, sql`${members}`, where);
      const rows = await tx
        .select({
          id: members.id, userId: members.userId, name: members.name, email: members.email, verified: members.verified, userStatus: people.status, lastActiveAt: people.lastActiveAt,
          role: members.role, status: members.status, joinedAt: members.joinedAt,
        })
        .from(members)
        .innerJoin(people, eq(people.id, members.userId))
        .where(where)
        .orderBy(query.sort.startsWith("-") ? desc(by) : asc(by), sql`lower(${members.name})`, asc(members.id))
        .limit(limit)
        .offset(offset);
      return { data: rows.map((row) => ({ ...row, lastActiveAt: row.lastActiveAt?.toISOString() ?? null, joinedAt: row.joinedAt.toISOString() })), ...counted };
    });
  }

  private addons(tx: Transaction, id: string) {
    const { name, entitlement, amount, quantity, priceMinor } = addons;
    return tx.select({ name, entitlement, amount, quantity, priceMinor }).from(addons).where(eq(addons.businessId, id)).orderBy(asc(name), asc(addons.id));
  }

  /** What the plan and its add-ons allow beside what is used: seats and monthly meters as they are now, the rest from the last count. */
  async usage(id: string) {
    return this.console.run(async (tx) => {
      const row = await this.row(tx, id);
      const month = await tx.select({ key: meters.key, used: meters.used }).from(meters).where(and(eq(meters.businessId, id), eq(meters.period, new Date().toISOString().slice(0, 7))));
      const bought = await this.addons(tx, id);
      const metered = (key: string) => month.find((meter) => meter.key === key)?.used ?? 0;
      const limitOf = (key: string) => {
        if (!row.entitlements) return null;
        const limit = row.entitlements[key] ?? 0;
        const extra = bought.reduce((sum, { entitlement, amount, quantity }) => (entitlement === key ? sum + amount * quantity : sum), 0);
        return raise(key === "seats" && row.seats !== null ? Math.min(limit, row.seats) : limit, extra);
      };
      const used: Record<OperatorBusinessUsageItem["key"], number | null> = {
        seats: row.members,
        storage_bytes: row.storageBytes,
        campaign_emails_month: metered("campaign_emails_month"),
        whatsapp_conversations_month: metered("whatsapp_conversations_month"),
        ai_credits_month: metered("ai_credits_month"),
        sites: null,
        automation_rules: row.automationRules,
        automation_runs_hour: null,
        automation_history_days: null,
        api_keys: row.apiKeys,
      };
      const items = (Object.keys(used) as Array<keyof typeof used>).map((key) => ({ key, used: used[key], limit: limitOf(key) }));
      return { data: { countedDay: row.countedDay, planName: row.planName, items } };
    });
  }

  async connections(id: string, query: OperatorPage) {
    const { limit, offset } = pageOf(query);
    return this.console.run(async (tx) => {
      await this.row(tx, id);
      const where = eq(connections.businessId, id);
      const counted = await countRows(tx, sql`${connections}`, where);
      const rows = await tx.select().from(connections).where(where).orderBy(desc(connections.createdAt), asc(connections.id)).limit(limit).offset(offset);
      return {
        data: rows.map((row) => ({
          id: row.id, provider: row.provider, scope: row.scope, status: row.status, connectedBy: { id: row.connectedById, name: row.connectedBy }, createdAt: row.createdAt.toISOString(),
          lastSuccessAt: row.lastSuccessAt?.toISOString() ?? null, lastErrorAt: row.lastErrorAt?.toISOString() ?? null, lastErrorCode: row.lastErrorCode,
        })),
        ...counted,
      };
    });
  }

  async activity(id: string, query: OperatorBusinessActivityPage) {
    return this.console.run(async (tx) => {
      await this.row(tx, id);
      return entriesOf(tx, and(eq(logs.businessId, id), query.action ? inArray(logs.action, query.action) : undefined), query);
    });
  }

  suspend(id: string, { version, category, reason, confirmName }: OperatorBusinessSuspend, actor: OperatorContext, source: Source) {
    return this.change(id, { actor, source, action: "business.suspend", reason, before: { status: "ACTIVE" }, after: { status: "SUSPENDED", category } }, (tx) =>
      suspendWorkspace(tx, { workspaceId: id, version, category, note: reason, confirmName, administratorId: actor.id }),
    );
  }

  reactivate(id: string, { version, reason }: OperatorBusinessReactivate, actor: OperatorContext, source: Source) {
    return this.change(id, { actor, source, action: "business.reactivate", reason, before: { status: "SUSPENDED" }, after: { status: "ACTIVE" } }, (tx) => reactivateWorkspace(tx, { workspaceId: id, version }));
  }

  /** Tenancy makes the change, in the business's own context; the log entry commits with it or not at all. */
  private async change(id: string, facts: Omit<LogEntry, "resource" | "businessId">, work: (tx: Transaction) => Promise<{ name: string }>) {
    const { name } = await this.console.run((tx) => this.row(tx, id));
    const entry: LogEntry = { ...facts, resource: { type: "business", id, label: name }, businessId: id };
    // A refused attempt changed nothing, so its entry names no state.
    const { before: _before, after: _after, ...attempted } = entry;
    await this.log.attempt(attempted, () =>
      this.database.run({ workspaceId: id }, async (tx) => {
        await work(tx);
        await writeLog(tx, "SUCCESS", entry);
      }),
    );
    return this.get(id);
  }

  private async row(tx: Transaction, id: string): Promise<Full> {
    const [row] = await tx.select().from(businesses).where(eq(businesses.id, id));
    if (!row) throw notFound();
    return row;
  }
}
