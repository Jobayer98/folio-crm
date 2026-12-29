import { readFlagEnvironment } from "@folio/config/env";
import type { ModuleKey } from "@folio/database/schema/platform";
import { Inject, Injectable } from "@nestjs/common";
import { Database, type Transaction } from "./database.js";
import { EntitlementProviders } from "./entitlement-provider.js";
import { failureCode } from "./failure.js";
import { flagsOn } from "./flags.js";
import { log } from "./log.js";
import { type ClosedModules, closedModules, moduleAvailability } from "./modules.js";
import { Participants } from "./participants.js";

/**
 * Whether a business can use a part of Folio (BR-OPS-029): the module's availability, then the flag, then the plan. The
 * member's role comes last and is Tenancy's. Each step can only refuse. Nothing is cached, so a change in the console
 * applies to the next request.
 */
@Injectable()
export class FeatureAccess {
  private readonly environment = readFlagEnvironment(process.env);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  /** The modules the workspace can't use, and why. `tx` carries the workspace's context. */
  async closed(tx: Transaction, workspaceId: string): Promise<ClosedModules> {
    const provider = this.participants.list(EntitlementProviders)[0]?.impl;
    return closedModules(await moduleAvailability(tx), provider ? await provider.modules(tx, workspaceId) : null);
  }

  /** Whether the workspace can use the module. Inside a unit of work pass its `tx`. */
  async isOpen(workspaceId: string, module: ModuleKey, tx?: Transaction): Promise<boolean> {
    if (!tx) return this.database.run({ workspaceId }, (own) => this.isOpen(workspaceId, module, own));
    return !(await this.closed(tx, workspaceId)).has(module);
  }

  /**
   * The keys of the flags that are on for the workspace and whose module it can use. When they cannot be read every
   * flag counts as off, and the caller's unit of work goes on.
   */
  async features(tx: Transaction, workspaceId: string, closed: ClosedModules): Promise<string[]> {
    try {
      // A savepoint: a failed statement would otherwise end the caller's transaction as well.
      const on = await tx.transaction((inner) => flagsOn(inner, workspaceId, this.environment));
      return on.filter(({ module }) => !closed.has(module)).map(({ key }) => key);
    } catch (error) {
      log.error("The feature flags could not be read, so every flag is off.", { workspaceId, errorCode: failureCode(error) });
      return [];
    }
  }

  /** Whether the feature behind a flag is on for the workspace. A key that no flag has is off. */
  async isOn(workspaceId: string, flag: string, tx?: Transaction): Promise<boolean> {
    if (!tx) return this.database.run({ workspaceId }, (own) => this.isOn(workspaceId, flag, own));
    return (await this.features(tx, workspaceId, await this.closed(tx, workspaceId))).includes(flag);
  }
}
