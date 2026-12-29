import { readBillingSettings, readFlagEnvironment } from "@folio/config/env";
import { operatorListLimit, type OperatorFlagEnvironment, type OperatorFlagFields, type OperatorFlagPage, type OperatorFlagPreview, type OperatorFlagVerdict } from "@folio/contracts/operator-console";
import { operatorBusinesses as businesses } from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, eq, inArray, sql } from "drizzle-orm";
import { modulesHeld } from "../billing/public.js";
import {
  OperatorDatabase, apiError, applyFlagChange, createFlag, findFlag, findFlags, flagAfter, flagOn, flagPlace, flagTarget, flagTargets, lockFlag, moduleAvailability, moduleName, notFound, rulesOf, withRequired, type FlagChange, type FlagOrder, type FlagRow, type ListedFlag, type Transaction,
} from "../platform/public.js";
import { featureHistory } from "./feature-history.js";
import type { OperatorFlag, OperatorFlagCheck, OperatorFlagDetail, OperatorFlagEffect, OperatorFlagPreviewResult } from "./features-types.js";
import type { Source } from "./http.js";
import { pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import type { OperatorContext } from "./sign-in.js";

const environments = ["production", "staging"] as const;
const summary = ({ flag, targets: listed }: ListedFlag): OperatorFlag => ({
  id: flag.id, key: flag.key, name: flag.name, module: flag.module, moduleName: moduleName(flag.module), description: flag.description, enabled: flag.enabled,
  production: { enabled: flag.productionOn, rollout: flag.productionRollout }, staging: { enabled: flag.stagingOn, rollout: flag.stagingRollout },
  targets: listed, createdAt: flag.createdAt.toISOString(), updatedAt: flag.updatedAt.toISOString(), version: flag.version,
});

/** Whether the module's availability and the business's plan allow the flag's module, as `FeatureAccess` decides it. */
async function allowed(tx: Transaction, module: FlagRow["module"], businessId: SQL): Promise<{ hidden: boolean; inPlan: SQL<boolean> }> {
  const needed = withRequired(module);
  const available = await moduleAvailability(tx);
  const hidden = needed.some((key) => available[key] === "PLANNED");
  const keys = sql`array[${sql.join(needed.map((key) => sql`${key}`), sql`, `)}]::text[]`;
  return { hidden, inPlan: readBillingSettings(process.env).enabled ? sql<boolean>`(${modulesHeld(businessId)} @> ${keys})` : sql<boolean>`true` };
}

/**
 * How many active businesses have the feature before and after a change, in each environment; without a change both are
 * the same. The condition is the one that decides in the CRM, so the numbers are what happens.
 */
async function effect(tx: Transaction, flag: FlagRow, change?: FlagChange): Promise<OperatorFlagPreviewResult> {
  const { hidden, inPlan } = await allowed(tx, flag.module, sql`"b"."id"`);
  const place = flagPlace(flag.key, sql`"b"."id"`);
  const next = change ? flagAfter(flag, change) : flag;
  const held = sql`"b"."included"`;
  const about = change?.kind === "ADD_TARGET" || change?.kind === "REMOVE_TARGET" ? change : null;
  const later = about ? sql`case when "b"."id" = ${about.businessId}::uuid then ${about.kind === "ADD_TARGET" ? about.included : null}::boolean else "b"."included" end` : held;
  const columns = environments.map((environment) => {
    const [before, after] = [flagOn(rulesOf(flag, environment), held, place), flagOn(rulesOf(next, environment), later, place)];
    const as = (name: string) => sql.identifier(`${environment}_${name}`);
    return sql`${before} as ${as("before")}, ${after} as ${as("after")}`;
  });
  const totals = environments.map((environment) => {
    const [before, after] = [sql.identifier(`${environment}_before`), sql.identifier(`${environment}_after`)];
    const total = (which: SQL, name: string) => sql`(count(*) filter (where able and ${which}))::int as ${sql.identifier(`${environment}_${name}`)}`;
    return sql.join([total(sql`${before}`, "before"), total(sql`${after}`, "after"), total(sql`${after} and not ${before}`, "gain"), total(sql`${before} and not ${after}`, "lose")], sql`, `);
  });
  const { rows } = await tx.execute<Record<string, number>>(sql`
    select count(*)::int as active, (count(*) filter (where able))::int as eligible, ${sql.join(totals, sql`, `)}
    from (
      select ${hidden ? sql`false` : inPlan} as able, ${sql.join(columns, sql`, `)}
      from (select "all"."id", ${flagTarget(flag.id, sql`"all"."id"`)} as "included" from ${businesses} "all" where "all"."status" = 'ACTIVE') "b"
    ) found`);
  const found = rows[0] ?? {};
  const of = (environment: OperatorFlagEnvironment): OperatorFlagEffect => {
    const number = (name: string) => found[`${environment}_${name}`] ?? 0;
    return { before: number("before"), after: number("after"), gain: number("gain"), lose: number("lose") };
  };
  return { production: of("production"), staging: of("staging"), eligible: found.eligible ?? 0, active: found.active ?? 0 };
}

async function one(tx: Transaction, id: string): Promise<ListedFlag> {
  const row = await findFlag(tx, id);
  if (!row) throw notFound();
  return row;
}

/** What the change was about, for the log. */
function facts(flag: FlagRow, change: FlagChange): Pick<LogEntry, "action" | "before" | "after" | "businessId"> {
  switch (change.kind) {
    case "GLOBAL":
      return { action: "flag.set-global", before: { enabled: flag.enabled }, after: { enabled: change.enabled } };
    case "ENVIRONMENT":
      return { action: "flag.set-environment", before: { environment: change.environment, enabled: rulesOf(flag, change.environment).on }, after: { environment: change.environment, enabled: change.enabled } };
    case "ROLLOUT":
      return { action: "flag.set-rollout", before: { environment: change.environment, rollout: rulesOf(flag, change.environment).rollout }, after: { environment: change.environment, rollout: change.rollout } };
    case "ADD_TARGET":
      return { action: "flag.add-target", businessId: change.businessId, after: { included: change.included } };
    case "REMOVE_TARGET":
      return { action: "flag.remove-target", businessId: change.businessId };
  }
}

/** Features released step by step (BR-OPS-031). The platform holds the rules; here each change gets its log entry in the same transaction. */
@Injectable()
export class Flags {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  async list(filter: OperatorFlagPage) {
    const { limit, offset } = pageOf(filter);
    return this.console.run(async (tx) => {
      const { sort } = filter;
      const { rows, matching } = await findFlags(tx, filter, { by: sort.replace("-", "") as FlagOrder, descending: sort.startsWith("-"), limit, offset, countTo: operatorListLimit + 1 });
      return { data: rows.map(summary), total: Math.min(matching, operatorListLimit), more: matching > operatorListLimit };
    });
  }

  get(id: string): Promise<{ data: OperatorFlagDetail }> {
    return this.console.run(async (tx) => {
      const row = await one(tx, id);
      const { production, staging, eligible, active } = await effect(tx, row.flag);
      const rules = await flagTargets(tx, id);
      const names = new Map(rules.length === 0 ? [] : (await tx.select({ id: businesses.id, name: businesses.name }).from(businesses).where(inArray(businesses.id, rules.map(({ businessId }) => businessId)))).map((business) => [business.id, business.name]));
      const targetList = rules
        .map(({ businessId, included, createdAt }) => ({ businessId, name: names.get(businessId) ?? "", included, createdAt: createdAt.toISOString() }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.businessId.localeCompare(b.businessId));
      const data = {
        ...summary(row),
        moduleAvailability: (await moduleAvailability(tx))[row.flag.module],
        environment: readFlagEnvironment(process.env),
        reach: { production: production.after, staging: staging.after, eligible, active },
        targetList,
        history: await featureHistory(tx, "flag", id),
      };
      return { data };
    });
  }

  async create(fields: OperatorFlagFields, actor: OperatorContext, source: Source) {
    const entry: LogEntry = { actor, source, action: "flag.create" };
    const { id } = await this.log.attempt({ ...entry, details: { key: fields.key } }, () =>
      this.console.run(async (tx) => {
        const flag = await createFlag(tx, fields);
        await writeLog(tx, "SUCCESS", { ...entry, resource: { type: "flag", id: flag.id, label: flag.name }, after: { ...fields } });
        return flag;
      }),
    );
    return this.get(id);
  }

  /** What a change would do, without making it. */
  preview(id: string, change: OperatorFlagPreview): Promise<{ data: OperatorFlagPreviewResult }> {
    return this.console.run(async (tx) => ({ data: await effect(tx, (await one(tx, id)).flag, change) }));
  }

  async change(id: string, version: number, change: FlagChange, reason: string, actor: OperatorContext, source: Source) {
    const { flag: seen } = await this.console.run((tx) => one(tx, id));
    const about = { actor, source, reason, resource: { type: "flag" as const, id, label: seen.name } };
    await this.log.attempt({ ...about, ...facts(seen, change) }, () =>
      this.console.run(async (tx) => {
        const flag = await lockFlag(tx, id, version);
        if (change.kind === "ADD_TARGET") {
          const [business] = await tx.select({ status: businesses.status }).from(businesses).where(eq(businesses.id, change.businessId));
          if (!business || business.status === "ERASING") throw apiError(409, "BUSINESS_NOT_FOUND", "This business is gone or about to be erased.", { businessId: "Choose another business." });
        }
        await applyFlagChange(tx, flag, change);
        await writeLog(tx, "SUCCESS", { ...about, ...facts(flag, change) });
      }),
    );
    return this.get(id);
  }

  /** Why a business has the feature, or does not: the first step of the decision that settles it. */
  check(id: string, businessId: string, environment: OperatorFlagEnvironment): Promise<{ data: OperatorFlagCheck }> {
    return this.console.run(async (tx) => {
      const { flag } = await one(tx, id);
      const { hidden, inPlan } = await allowed(tx, flag.module, sql`${businesses.id}`);
      const [found] = await tx
        .select({ name: businesses.name, status: businesses.status, included: flagTarget(id, businesses.id), place: flagPlace(flag.key, businesses.id), inPlan })
        .from(businesses)
        .where(eq(businesses.id, businessId));
      if (!found) throw notFound();
      const { enabled, on, rollout } = rulesOf(flag, environment);
      const verdict = ((): OperatorFlagVerdict => {
        if (found.status !== "ACTIVE") return "BUSINESS_CLOSED";
        if (hidden) return "MODULE_HIDDEN";
        if (!enabled) return "STOPPED";
        if (!on) return "ENVIRONMENT_OFF";
        if (found.included === false) return "EXCLUDED";
        if (found.included === null && found.place >= rollout) return "OUTSIDE_ROLLOUT";
        if (!found.inPlan) return "NOT_IN_PLAN";
        return found.included ? "INCLUDED" : "IN_ROLLOUT";
      })();
      return { data: { businessId, name: found.name, environment, on: verdict === "INCLUDED" || verdict === "IN_ROLLOUT", verdict, place: found.place } };
    });
  }
}
