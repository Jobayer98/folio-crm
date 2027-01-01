import {
  operatorListLimit, type OperatorPage, type OperatorPlanArchive, type OperatorPlanContents, type OperatorPlanFields, type OperatorPlanFilter, type OperatorPlanPage, type OperatorPlanPublish, type OperatorPlanSave, type OperatorPlanSubscribersPage,
} from "@folio/contracts/operator-console";
import { operatorBusinesses as businesses, operatorPlans as plans, operatorSubscriptions as subscriptions, operators } from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, asc, desc, eq, getViewSelectedFields, inArray, ne, sql } from "drizzle-orm";
import {
  PlanPrices, archivePlan, checkPlan, createPlan, discardPlanDraft, entitlementFacts, planChanges, planRow, planVersions, publishPlan, publishableDraft, savePlanDraft, type PlanVersion,
} from "../billing/public.js";
import { OperatorDatabase, moduleAvailability, moduleFacts, notFound, settingsIn, textMatch, toCsv, type Transaction } from "../platform/public.js";
import type { Source } from "./http.js";
import { countRows, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import type { OperatorComparedPlan, OperatorPlan, OperatorPlanCatalogue, OperatorPlanHistoryEntry, OperatorPlanSubscriber, OperatorPlanSummary, OperatorPlanVersion } from "./plans-types.js";
import type { OperatorContext } from "./sign-in.js";

/** A subscription that ended or ran out of time buys nothing, so it is not counted. */
const current = ne(subscriptions.state, "LOCKED");
const subscribers = sql<number>`(select count(*)::int from ${subscriptions} where ${subscriptions.planCode} = ${plans.code} and ${current})`;
/** A plan that does not say how long its trial is follows the platform's settings. */
const usualTrial = async (tx: Transaction) => (await settingsIn(tx, "subscriptions")).values.trialDays;

const matching = ({ search, status }: Pick<OperatorPlanFilter, "search" | "status">): SQL | undefined =>
  and(search ? textMatch(search, [sql`${plans.name}`, sql`${plans.code}`]).contains : undefined, status ? inArray(plans.status, status) : undefined);

function order(sort: OperatorPlanFilter["sort"], trial: number): SQL[] {
  const orders = {
    name: sql`lower(${plans.name})`,
    status: sql`array_position(array['ACTIVE', 'DRAFT', 'ARCHIVED'], ${plans.status})`,
    version: sql`${plans.number}`,
    monthly: sql`${plans.monthlyMinor}`,
    yearly: sql`${plans.yearlyMinor}`,
    trial: sql`coalesce(${plans.trialDays}, ${trial}::int)`,
    subscribers,
    updated: sql`${plans.updatedAt}`,
  };
  const by = orders[sort.replace("-", "") as keyof typeof orders];
  return [sort.startsWith("-") ? sql`${by} desc nulls last` : sql`${by} asc nulls last`, sql`${plans.code}`];
}

const read = (tx: Transaction) => tx.select({ plan: { ...getViewSelectedFields(plans) }, subscribers }).from(plans).$dynamic();
type Row = Awaited<ReturnType<typeof read>>[number];

const summary = ({ plan, subscribers }: Row, trial: number): OperatorPlanSummary => ({
  code: plan.code, name: plan.name, status: plan.status, number: plan.number, draftNumber: plan.draftNumber, isDefault: plan.isDefault, sample: plan.sample, currency: plan.currency,
  monthlyMinor: plan.monthlyMinor, yearlyMinor: plan.yearlyMinor, trialDays: plan.trialDays ?? trial, subscribers, updatedAt: plan.updatedAt.toISOString(), version: plan.version,
});

async function namesOf(tx: Transaction, versions: readonly PlanVersion[]): Promise<Map<string, string>> {
  const ids = [...new Set(versions.flatMap(({ publishedBy }) => publishedBy ?? []))];
  return new Map(ids.length === 0 ? [] : (await tx.select({ id: operators.id, name: operators.name }).from(operators).where(inArray(operators.id, ids))).map(({ id, name }) => [id, name]));
}
const shown = (version: PlanVersion, names: Map<string, string>, trial: number): OperatorPlanVersion => ({
  number: version.number, state: version.state, name: version.name, description: version.description, note: version.note, monthlyMinor: version.monthlyMinor, yearlyMinor: version.yearlyMinor,
  trialDays: version.trialDays ?? trial, modules: version.modules, entitlements: version.entitlements, addons: version.addons.map(({ id: _id, ...addon }) => addon), sample: version.sample, updatedAt: version.updatedAt.toISOString(),
  publishedAt: version.publishedAt?.toISOString() ?? null, publishedBy: (version.publishedBy && names.get(version.publishedBy)) ?? null,
});
const changesBetween = (from: PlanVersion | undefined, to: PlanVersion, trial: number) => {
  const named = (version: PlanVersion) => ({ ...version, trialDays: version.trialDays ?? trial });
  return from ? planChanges(named(from), named(to)) : [];
};
const about = (code: string, label: string) => ({ type: "plan" as const, id: code, label });

/** What Folio sells (BR-OPS-019 to 022). Billing holds the rules; here each change gets its log entry in the same transaction. */
@Injectable()
export class Plans {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
    @Inject(PlanPrices) private readonly prices: PlanPrices,
  ) {}

  async list(filter: OperatorPlanPage) {
    const { limit, offset } = pageOf(filter);
    return this.console.run(async (tx) => {
      const where = matching(filter);
      const trial = await usualTrial(tx);
      const counted = await countRows(tx, sql`${plans}`, where);
      const rows = await read(tx).where(where).orderBy(...order(filter.sort, trial)).limit(limit).offset(offset);
      return { data: rows.map((row) => summary(row, trial)), ...counted };
    });
  }

  /** The same rows as CSV, and the record that they were taken out, in one transaction (BR-OPS-010). */
  async export(filter: OperatorPlanFilter, actor: OperatorContext, source: Source) {
    return this.console.run(async (tx) => {
      const trial = await usualTrial(tx);
      const found = (await read(tx).where(matching(filter)).orderBy(...order(filter.sort, trial)).limit(operatorListLimit + 1)).map((row) => summary(row, trial));
      const rows = found.slice(0, operatorListLimit);
      const complete = rows.length === found.length;
      const { sort: _order, ...filters } = filter;
      await writeLog(tx, "SUCCESS", { actor, source, action: "plan.export", details: { rows: rows.length, complete, filters } });
      const price = (minor: number | null, currency: string) => {
        const digits = new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
        return minor === null ? "" : (minor / 10 ** digits).toFixed(digits);
      };
      const head = ["Plan", "Code", "Version", "Status", "Currency", "Price per month", "Price per year", "Trial days", "Subscribers", "Updated (UTC)"];
      const body = rows.map((row) => [
        row.name, row.code, String(row.number), row.status, row.currency, price(row.monthlyMinor, row.currency), price(row.yearlyMinor, row.currency), String(row.trialDays), String(row.subscribers), row.updatedAt,
      ]);
      return { csv: toCsv([head, ...body]), rows: rows.length, complete };
    });
  }

  async counts() {
    const [plansFound, subscribed] = await this.console.run(async (tx) => [
      await tx.select({ onSale: sql<number>`count(*) filter (where ${plans.status} = 'ACTIVE')::int`, drafts: sql<number>`count(${plans.draftNumber})::int` }).from(plans),
      await tx
        .select({ subscriptions: sql<number>`count(*)::int`, olderVersion: sql<number>`count(*) filter (where ${subscriptions.planVersion} < ${plans.number})::int` })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.code, subscriptions.planCode))
        .where(current),
    ]);
    const [offer] = plansFound;
    const [sold] = subscribed;
    if (!offer || !sold) throw notFound();
    return { data: { ...offer, ...sold, payments: this.prices.payments } };
  }

  /** What a plan can be made of. */
  async catalogue(): Promise<{ data: OperatorPlanCatalogue }> {
    const [[standard], available, trial, { values }] = await this.console.run(async (tx) => [await tx.select({ currency: plans.currency }).from(plans).where(eq(plans.isDefault, true)), await moduleAvailability(tx), await usualTrial(tx), await settingsIn(tx, "general")] as const);
    return {
      data: { modules: moduleFacts.map(({ key, name, description, requires }) => ({ key, name, description, requires: [...requires], availability: available[key] })), entitlements: [...entitlementFacts], currency: standard ? (values.billingCurrency ?? standard.currency) : null, trialDays: trial },
    };
  }

  /** What is on offer side by side or, with drafts, what would be if every draft were published. */
  async compare(drafts: boolean): Promise<{ data: OperatorComparedPlan[] }> {
    return this.console.run(async (tx) => {
      const rows = await read(tx).where(inArray(plans.status, drafts ? ["ACTIVE", "DRAFT"] : ["ACTIVE"])).orderBy(...order("monthly", 0));
      const found: Array<{ row: Row; version: PlanVersion }> = [];
      for (const row of rows) {
        const all = await planVersions(tx, row.plan.code);
        const version = (drafts ? all.find(({ state }) => state === "DRAFT") : undefined) ?? all.find(({ state }) => state === "PUBLISHED");
        if (version) found.push({ row, version });
      }
      const names = await namesOf(tx, found.map(({ version }) => version));
      const trial = await usualTrial(tx);
      return { data: found.map(({ row: { plan }, version }) => ({ code: plan.code, isDefault: plan.isDefault, currency: plan.currency, contents: shown(version, names, trial) })) };
    });
  }

  get(code: string): Promise<{ data: OperatorPlan }> {
    return this.console.run(async (tx) => {
      const [row] = await read(tx).where(eq(plans.code, code));
      if (!row) throw notFound();
      const all = await planVersions(tx, code);
      const names = await namesOf(tx, all);
      const trial = await usualTrial(tx);
      const published = all.find(({ state }) => state === "PUBLISHED");
      const draft = all.find(({ state }) => state === "DRAFT");
      return {
        data: {
          ...summary(row, trial),
          ...(published && { published: shown(published, names, trial) }),
          ...(draft && { draft: { contents: shown(draft, names, trial), issues: checkPlan(draft, await moduleAvailability(tx)), changes: changesBetween(published, draft, trial) } }),
        },
      };
    });
  }

  /** The newest first, each with what it changed. */
  async versions(code: string, page: OperatorPage): Promise<{ data: OperatorPlanHistoryEntry[]; total: number; more: boolean }> {
    const { limit, offset } = pageOf(page);
    return this.console.run(async (tx) => {
      await planRow(tx, code);
      const all = await planVersions(tx, code);
      const names = await namesOf(tx, all);
      const trial = await usualTrial(tx);
      const held = await tx.select({ number: subscriptions.planVersion, count: sql<number>`count(*)::int` }).from(subscriptions).where(and(eq(subscriptions.planCode, code), current)).groupBy(subscriptions.planVersion);
      const counted = new Map(held.map(({ number, count }) => [number, count]));
      const entries = all.map((version, index) => ({ ...shown(version, names, trial), changes: changesBetween(all[index + 1], version, trial), subscribers: counted.get(version.number) ?? 0 }));
      return { data: entries.slice(offset, offset + limit), total: Math.min(all.length, operatorListLimit), more: all.length > operatorListLimit };
    });
  }

  async subscribers(code: string, query: OperatorPlanSubscribersPage): Promise<{ data: OperatorPlanSubscriber[]; total: number; more: boolean }> {
    const { limit, offset } = pageOf(query);
    return this.console.run(async (tx) => {
      await planRow(tx, code);
      const where = and(
        eq(subscriptions.planCode, code),
        current,
        query.search ? textMatch(query.search, [sql`${businesses.name}`]).contains : undefined,
        query.number ? inArray(subscriptions.planVersion, query.number.map(Number)) : undefined,
        query.state ? inArray(subscriptions.state, query.state) : undefined,
      );
      const by = query.sort.endsWith("number") ? sql`${subscriptions.planVersion}` : sql`lower(${businesses.name})`;
      const counted = await countRows(tx, sql`${subscriptions} join ${businesses} on ${businesses.id} = ${subscriptions.businessId}`, where);
      const rows = await tx
        .select({ businessId: subscriptions.businessId, name: businesses.name, number: subscriptions.planVersion, state: subscriptions.state, interval: subscriptions.interval, seats: subscriptions.seats })
        .from(subscriptions)
        .innerJoin(businesses, eq(businesses.id, subscriptions.businessId))
        .where(where)
        .orderBy(query.sort.startsWith("-") ? desc(by) : asc(by), sql`lower(${businesses.name})`, asc(subscriptions.businessId))
        .limit(limit)
        .offset(offset);
      return { data: rows as OperatorPlanSubscriber[], ...counted };
    });
  }

  /** What publishing would say about contents that nobody saved yet. */
  async check(contents: OperatorPlanContents) {
    return { data: checkPlan(contents, await this.console.run((tx) => moduleAvailability(tx))) };
  }

  async create(fields: OperatorPlanFields, actor: OperatorContext, source: Source) {
    const entry: LogEntry = { actor, source, action: "plan.create", details: { name: fields.name } };
    const code = await this.log.attempt(entry, () =>
      this.console.run(async (tx) => {
        const code = await createPlan(tx, fields, (await settingsIn(tx, "general")).values.billingCurrency);
        await writeLog(tx, "SUCCESS", { actor, source, action: "plan.create", resource: about(code, fields.name), after: { version: 1 } });
        return code;
      }),
    );
    return this.get(code);
  }

  async saveDraft(code: string, { version, ...fields }: OperatorPlanSave, actor: OperatorContext, source: Source) {
    await this.change(code, { actor, source, action: "plan.save-draft" }, async (tx) => {
      const before = (await planVersions(tx, code))[0];
      const { number, started } = await savePlanDraft(tx, code, version, fields);
      const after = (await planVersions(tx, code))[0];
      return { details: { version: number, started, changes: after ? changesBetween(before, after, await usualTrial(tx)) : [] } };
    });
    return this.get(code);
  }

  async discardDraft(code: string, version: number, actor: OperatorContext, source: Source) {
    const { planDeleted } = await this.change(code, { actor, source, action: "plan.discard-draft" }, async (tx) => {
      const { number, planDeleted } = await discardPlanDraft(tx, code, version);
      return { planDeleted, details: { version: number, planDeleted } };
    });
    return { data: { planDeleted } };
  }

  /** The provider makes the prices between two transactions. The second one looks again, because the draft can change meanwhile. */
  async publish(code: string, { version, confirmName }: OperatorPlanPublish, actor: OperatorContext, source: Source) {
    let prices: Awaited<ReturnType<PlanPrices["create"]>> = null;
    const prepare = async () => {
      const { plan, draft } = await this.console.run((tx) => publishableDraft(tx, code, version, confirmName));
      prices = await this.prices.create(plan, draft);
    };
    await this.change(
      code,
      { actor, source, action: "plan.publish" },
      async (tx) => {
        const { draft, published } = await publishPlan(tx, code, version, confirmName, prices, actor.id);
        return {
          label: draft.name, before: { version: published?.number ?? null }, after: { version: draft.number },
          details: { note: draft.note, changes: changesBetween(published, draft, await usualTrial(tx)), prices: prices ? this.prices.payments : "OFF" },
        };
      },
      prepare,
    );
    return this.get(code);
  }

  async archive(code: string, { version, reason }: OperatorPlanArchive, actor: OperatorContext, source: Source) {
    await this.change(code, { actor, source, action: "plan.archive", reason }, async (tx) => {
      await archivePlan(tx, code, version);
      return { before: { status: "ACTIVE" }, after: { status: "ARCHIVED" } };
    });
    return this.get(code);
  }

  /** Makes a change and its log entry together; what was refused or broke is logged as such. */
  private async change<T extends Pick<LogEntry, "before" | "after" | "details"> & { label?: string }>(
    code: string, facts: Pick<LogEntry, "actor" | "source" | "action" | "reason">, work: (tx: Transaction) => Promise<T>, prepare?: () => Promise<void>,
  ): Promise<T> {
    const { name } = await this.console.run((tx) => planRow(tx, code));
    const entry: LogEntry = { ...facts, resource: about(code, name) };
    return this.log.attempt(entry, async () => {
      await prepare?.();
      return this.console.run(async (tx) => {
        const done = await work(tx);
        const { before, after, details } = done;
        await writeLog(tx, "SUCCESS", { ...facts, resource: about(code, done.label ?? name), before, after, details });
        return done;
      });
    });
  }
}
