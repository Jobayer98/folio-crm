import { readBillingSettings } from "@folio/config/env";
import type { OperatorModuleChange, OperatorPlanModule } from "@folio/contracts/operator-console";
import { operatorBusinesses as businesses } from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { modulesHeld, modulesOnSale } from "../billing/public.js";
import { OperatorDatabase, closedModules, flagsOfModule, flagsPerModule, moduleFacts, moduleName, moduleStates, notFound, setModuleAvailability, type Availabilities, type Transaction } from "../platform/public.js";
import { featureHistory } from "./feature-history.js";
import type { OperatorModule, OperatorModuleDetail } from "./features-types.js";
import type { Source } from "./http.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import type { OperatorContext } from "./sign-in.js";

/** How many active businesses can use each module now. */
async function reach(tx: Transaction, available: Availabilities): Promise<Map<OperatorPlanModule, number>> {
  const { enabled } = readBillingSettings(process.env);
  // Businesses differ only in what their plan has, and there are few plans. Without billing no plan applies.
  const held = enabled ? modulesHeld(sql`"b"."id"`) : sql`null::text[]`;
  const { rows } = await tx.execute<{ modules: OperatorPlanModule[] | null; total: number }>(
    sql`select modules, count(*)::int as total from (select ${held} as modules from ${businesses} "b" where "b"."status" = 'ACTIVE') found group by modules`,
  );
  const total = new Map<OperatorPlanModule, number>();
  for (const { modules, total: having } of rows) {
    const closed = closedModules(available, modules);
    for (const { key } of moduleFacts) if (!closed.has(key)) total.set(key, (total.get(key) ?? 0) + having);
  }
  return total;
}

async function all(tx: Transaction): Promise<OperatorModule[]> {
  const states = await moduleStates(tx);
  const available = Object.fromEntries(moduleFacts.map(({ key }) => [key, states[key].availability])) as Availabilities;
  const [having, onSale] = [await reach(tx, available), await modulesOnSale(tx)];
  const flagged = await flagsPerModule(tx);
  return moduleFacts.map(({ requires, ...facts }) => ({
    ...facts,
    requires: [...requires],
    availability: states[facts.key].availability,
    plans: onSale.filter(({ modules }) => modules.includes(facts.key)).map(({ code, name }) => ({ code, name })),
    businesses: having.get(facts.key) ?? 0,
    flags: flagged.get(facts.key) ?? 0,
    changedAt: states[facts.key].updatedAt?.toISOString() ?? null,
    version: states[facts.key].version,
  }));
}

/** The parts of Folio and who can have them (BR-OPS-030). The platform holds the rules; here a change gets its log entry. */
@Injectable()
export class Modules {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  list(): Promise<{ data: OperatorModule[] }> {
    return this.console.run(async (tx) => ({ data: await all(tx) }));
  }

  get(key: OperatorPlanModule): Promise<{ data: OperatorModuleDetail }> {
    return this.console.run(async (tx) => {
      const found = (await all(tx)).find((module) => module.key === key);
      if (!found) throw notFound();
      const flagList = (await flagsOfModule(tx, key)).map(({ id, key: flagKey, name, enabled, productionOn, productionRollout }) => ({ id, key: flagKey, name, enabled, productionOn, productionRollout }));
      return { data: { ...found, flagList, history: await featureHistory(tx, "module", key) } };
    });
  }

  async setAvailability(key: OperatorPlanModule, { version, availability, reason }: OperatorModuleChange, actor: OperatorContext, source: Source) {
    const entry: LogEntry = { actor, source, action: "module.set-availability", resource: { type: "module", id: key, label: moduleName(key) }, reason };
    await this.log.attempt({ ...entry, details: { availability } }, () =>
      this.console.run(async (tx) => {
        const before = await setModuleAvailability(tx, key, version, availability);
        await writeLog(tx, "SUCCESS", { ...entry, before: { availability: before }, after: { availability } });
      }),
    );
    return this.get(key);
  }
}
