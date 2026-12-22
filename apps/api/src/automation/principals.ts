import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { automationRules, automationRuleVersions, automationRuns } from "@folio/database/schema/automation";
import { and, eq } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";
import { PrincipalResolvers, can, delegablePermissions, isAdministrator, memberActor, type DelegatedPrincipal, type Permission } from "../tenancy/public.js";

const RULE_RESOLVER = "automation.rule";

export interface ActingRun {
  workspaceId: string;
  id: string;
  ruleId: string;
  depth: number;
  originRunId: string | null;
}

/**
 * A rule as the principal its runs act with (BR-AUT-007): what its version's author gave it, as far as that author
 * still holds it. Gone when the author is no longer an active Owner or Admin, or the rule was disabled.
 */
@Injectable()
export class RulePrincipals implements OnModuleInit {
  constructor(@Inject(PrincipalResolvers) private readonly resolvers: PrincipalResolvers) {}

  onModuleInit() {
    this.resolvers.register({ name: RULE_RESOLVER, kind: "AUTOMATION", reconfirm: (tx, principal) => this.load(tx, principal) });
  }

  /** The run's principal, read in this unit of work. 403 `PRINCIPAL_REVOKED`, or `FORBIDDEN` without `permission`. */
  actFor(tx: Transaction, run: ActingRun, permission: Permission): Promise<DelegatedPrincipal> {
    return this.resolvers.reconfirm(
      tx,
      {
        kind: "AUTOMATION",
        workspaceId: run.workspaceId,
        id: run.ruleId,
        runId: run.id,
        depth: run.depth,
        ...(run.originRunId ? { originRunId: run.originRunId } : {}),
        ceiling: new Set(),
        visibility: "NONE",
        label: "",
      },
      RULE_RESOLVER,
      permission,
    );
  }

  private async load(tx: Transaction, principal: DelegatedPrincipal): Promise<DelegatedPrincipal | null> {
    if (!principal.runId) return null;
    const [row] = await tx
      .select({ name: automationRules.name, status: automationRules.status, ceiling: automationRuleVersions.ceiling, visibilityAll: automationRuleVersions.visibilityAll, author: automationRuleVersions.createdByMembershipId })
      .from(automationRuns)
      .innerJoin(automationRules, and(eq(automationRules.workspaceId, automationRuns.workspaceId), eq(automationRules.id, automationRuns.ruleId)))
      .innerJoin(
        automationRuleVersions,
        and(eq(automationRuleVersions.workspaceId, automationRuns.workspaceId), eq(automationRuleVersions.ruleId, automationRuns.ruleId), eq(automationRuleVersions.version, automationRuns.ruleVersion)),
      )
      .where(and(eq(automationRuns.workspaceId, principal.workspaceId), eq(automationRuns.id, principal.runId), eq(automationRuns.ruleId, principal.id)));
    if (!row || row.status === "DISABLED") return null;
    const author = await memberActor(tx, principal, row.author);
    if (!author || !isAdministrator(author)) return null;
    const ceiling = row.ceiling.filter((one): one is Permission => delegablePermissions.has(one as Permission) && can(author, one as Permission));
    return { ...principal, ceiling: new Set(ceiling), visibility: row.visibilityAll ? "WORKSPACE" : "NONE", label: row.name };
  }
}
