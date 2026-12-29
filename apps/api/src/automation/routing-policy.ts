import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { RoutingOutcome } from "@folio/contracts/routing";
import { routingRules, routingSettings, routingStates } from "@folio/database/schema/automation";
import { and, asc, eq } from "drizzle-orm";
import { AssignmentPolicies, ROUTING_POLICY, leadMeets, openLeadCounts, type RoutedOwner } from "../leads/public.js";
import { FeatureAccess, Participants, type Transaction } from "../platform/public.js";
import { can, memberActor, membersOfTeam, type Permission } from "../tenancy/public.js";

/** What someone needs to be given leads: a member who cannot work on them cannot own them. */
export const OWNS_LEADS: Permission = "leads.update";

export interface RoutingChoice extends RoutedOwner {
  outcome: RoutingOutcome;
}
type RuleRow = typeof routingRules.$inferSelect;

/**
 * The workspace's routing rules as Leads' assignment policy (BR-AUT-012, 013). Rules are read in their order; the first
 * one the lead meets that has someone available decides, then the workspace's fallback. Everything happens in the
 * caller's unit of work: the list cannot change meanwhile, and whoever is chosen cannot be deactivated.
 */
@Injectable()
export class RoutingPolicy implements OnModuleInit {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
  ) {}

  onModuleInit() {
    this.participants.register(AssignmentPolicies, { name: ROUTING_POLICY, impl: { choose: (tx, lead) => this.choose(tx, lead) } });
  }

  /** `preview` only says who is next, without taking the turn. */
  async choose(tx: Transaction, { workspaceId, leadId }: { workspaceId: string; leadId: string }, preview = false): Promise<RoutingChoice> {
    const nobody: RoutingChoice = { ownerMembershipId: null, ruleId: null, outcome: "NOBODY" };
    const [settings] = await tx.select().from(routingSettings).where(eq(routingSettings.workspaceId, workspaceId)).for("share");
    if (!settings || !(await this.access.isOpen(workspaceId, "automation", tx))) return nobody;
    const rules = await tx
      .select()
      .from(routingRules)
      .where(and(eq(routingRules.workspaceId, workspaceId), eq(routingRules.active, true)))
      .orderBy(asc(routingRules.position));
    const met = await leadMeets(tx, workspaceId, leadId, rules.map((rule) => rule.condition));
    for (const [index, rule] of rules.entries()) {
      if (!met[index]) continue;
      const chosen = await this.fromRule(tx, rule, preview);
      if (chosen) return { ownerMembershipId: chosen, ruleId: rule.id, outcome: "RULE" };
      if (await available(tx, workspaceId, rule.fallbackMembershipId)) return { ownerMembershipId: rule.fallbackMembershipId, ruleId: rule.id, outcome: "RULE_FALLBACK" };
    }
    if (await available(tx, workspaceId, settings.fallbackMembershipId)) return { ownerMembershipId: settings.fallbackMembershipId, ruleId: null, outcome: "WORKSPACE_FALLBACK" };
    return nobody;
  }

  /** The rule's next available member, remembered as the last one chosen; null when it has nobody. */
  private async fromRule(tx: Transaction, rule: RuleRow, preview: boolean): Promise<string | null> {
    const { workspaceId } = rule;
    if (rule.strategy === "FIXED") {
      const [only = null] = rule.memberIds;
      return (await available(tx, workspaceId, only)) ? only : null;
    }
    const people = rule.teamId ? await membersOfTeam(tx, workspaceId, rule.teamId) : rule.memberIds;
    if (people.length === 0) return null;
    const state = and(eq(routingStates.workspaceId, workspaceId), eq(routingStates.routingRuleId, rule.id));
    await tx.insert(routingStates).values({ workspaceId, routingRuleId: rule.id }).onConflictDoNothing();
    // The next lead of this rule waits here until this one is committed, then sees its turn, or its lead, as taken.
    const [last] = await tx.select({ membershipId: routingStates.lastMembershipId }).from(routingStates).where(state).for("update");
    let order = turns(people, last?.membershipId ?? null, rule.teamId !== null);
    if (rule.strategy === "FEWEST_OPEN") {
      const open = await openLeadCounts(tx, workspaceId, people);
      // Equal counts keep their turns.
      order = order.sort((a, b) => (open.get(a) ?? 0) - (open.get(b) ?? 0));
    }
    for (const id of order) {
      if (!(await available(tx, workspaceId, id))) continue;
      if (!preview) await tx.update(routingStates).set({ lastMembershipId: id }).where(state);
      return id;
    }
    return null;
  }
}

/** Active, and with a role that can work on leads. Holds the membership until the unit of work ends. */
async function available(tx: Transaction, workspaceId: string, membershipId: string | null): Promise<boolean> {
  if (!membershipId) return false;
  const member = await memberActor(tx, { workspaceId }, membershipId);
  return member !== null && can(member, OWNS_LEADS);
}

/** The people from the one after `last` on. In a sorted list, someone who has left still marks the place. */
export function turns(people: readonly string[], last: string | null, sorted: boolean): string[] {
  if (last === null) return [...people];
  const at = people.indexOf(last);
  const next = at >= 0 ? at + 1 : sorted ? people.findIndex((id) => id > last) : 0;
  return next <= 0 ? [...people] : [...people.slice(next), ...people.slice(0, next)];
}
