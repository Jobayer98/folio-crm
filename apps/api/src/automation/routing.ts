import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Inject, Injectable } from "@nestjs/common";
import { checkRoutingCondition, type RoutingRuleInput, type SaveRoutingRulesInput } from "@folio/contracts/routing";
import { routingRules, routingSettings } from "@folio/database/schema/automation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { append } from "../audit/public.js";
import { leadConditionTarget, leadFacts } from "../leads/public.js";
import { Database, WorkRefused, apiError, describeFields, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, can, membersWithPermission, resolveActor, teamNames, type ActorContext } from "../tenancy/public.js";
import { OWNS_LEADS, RoutingPolicy, type RoutingChoice } from "./routing-policy.js";

type RuleRow = typeof routingRules.$inferSelect;
type Content = Pick<RuleRow, "name" | "condition" | "strategy" | "memberIds" | "teamId" | "fallbackMembershipId" | "active">;
const ROUTING_ENTITY = "routing-rule";

export const routingInvalid = (problems: Record<string, string>) => {
  const [path = "rules", message = "Check the rules."] = Object.entries(problems)[0] ?? [];
  const rule = /^rules\[(\d+)\]/.exec(path);
  return apiError(400, "ROUTING_INVALID", `${rule ? `Rule ${Number(rule[1]) + 1}: ` : ""}${message}`, problems);
};

/** Carries a test's result out of the unit of work it undoes. */
class Undone extends WorkRefused {
  constructor(readonly result: RoutingChoice & { leadName: string }) {
    super("A routing test is always undone.");
  }
}

/** The workspace's lead routing rules (BR-AUT-012): one ordered list, saved whole. */
@Injectable()
export class RoutingRules {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(RoutingPolicy) private readonly policy: RoutingPolicy,
  ) {}

  async get(actor: ActorContext) {
    const { settings, rules, teams, able, fields } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [settings] = await tx.select().from(routingSettings).where(eq(routingSettings.workspaceId, actor.workspaceId));
      const rules = await this.load(tx, actor.workspaceId);
      return {
        settings,
        rules,
        teams: await teamNames(tx, actor.workspaceId, rules.flatMap((rule) => (rule.teamId ? [rule.teamId] : []))),
        able: new Set(await membersWithPermission(tx, actor.workspaceId, OWNS_LEADS)),
        fields: describeFields((await leadConditionTarget(tx, actor)).fields),
      };
    });
    const fallback = settings?.fallbackMembershipId ?? null;
    const named = [...rules.flatMap((rule) => [...rule.memberIds, ...(rule.fallbackMembershipId ? [rule.fallbackMembershipId] : [])]), ...(fallback ? [fallback] : [])];
    const names = await this.members.describeMembers(actor, named);
    const person = (id: string) => ({ membershipId: id, name: names.get(id)?.name ?? "Unknown member", available: able.has(id) });
    return {
      version: settings?.version ?? 1,
      fallback: fallback ? person(fallback) : null,
      rules: rules.map((rule) => {
        const checked = checkRoutingCondition(rule.condition, fields);
        return {
          id: rule.id,
          name: rule.name,
          condition: rule.condition,
          // Such a rule matches no lead until it is corrected.
          conditionProblem: "problem" in checked ? checked.problem : null,
          strategy: rule.strategy,
          members: rule.memberIds.map(person),
          team: rule.teamId ? { teamId: rule.teamId, name: teams.get(rule.teamId) ?? null } : null,
          fallback: rule.fallbackMembershipId ? person(rule.fallbackMembershipId) : null,
          active: rule.active,
        };
      }),
    };
  }

  /** Replaces the list. A rule keeps its ID, and so whose turn is next; one that is left out is deleted. */
  async save(actor: ActorContext, input: SaveRoutingRulesInput) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await router(tx, actor);
      const { workspaceId } = caller;
      await tx.insert(routingSettings).values({ workspaceId }).onConflictDoNothing();
      // Leads that are being routed finish by the old list first.
      const [settings] = await tx.select().from(routingSettings).where(eq(routingSettings.workspaceId, workspaceId)).for("update");
      if (!settings || settings.version !== input.expectedVersion) {
        throw apiError(409, "VERSION_CONFLICT", "The routing rules changed since you loaded them. Reload and try again.");
      }
      const stored = await this.load(tx, workspaceId);
      const before = new Map(stored.map((rule) => [rule.id, rule]));
      const next = await this.checked(tx, caller, input, before, settings.fallbackMembershipId);

      const entries: Array<{ action: string; entityId: string; changes: Record<string, unknown> }> = [];
      const kept = new Set(next.map((rule) => rule.id));
      const gone = stored.filter((rule) => !kept.has(rule.id));
      if (gone.length) {
        await tx.delete(routingRules).where(and(eq(routingRules.workspaceId, workspaceId), inArray(routingRules.id, gone.map((rule) => rule.id))));
        for (const rule of gone) entries.push({ action: "routing-rule.deleted", entityId: rule.id, changes: { name: rule.name } });
      }
      for (const [index, { id, content }] of next.entries()) {
        const position = index + 1;
        const old = before.get(id);
        if (!old) {
          await tx.insert(routingRules).values({ id, workspaceId, position, ...content, createdByMembershipId: caller.membershipId });
          const { condition, ...facts } = content;
          entries.push({ action: "routing-rule.created", entityId: id, changes: { ...facts, conditional: condition !== null, position } });
          continue;
        }
        const changes = difference(old, content);
        if (Object.keys(changes).length === 0 && old.position === position) continue;
        await tx
          .update(routingRules)
          .set({ ...content, position, updatedAt: new Date() })
          .where(and(eq(routingRules.workspaceId, workspaceId), eq(routingRules.id, id)));
        if (Object.keys(changes).length) entries.push({ action: "routing-rule.updated", entityId: id, changes: { name: content.name, ...changes } });
      }
      const order = (ids: string[]) => ids.filter((id) => kept.has(id) && before.has(id)).join();
      if (order(stored.map((rule) => rule.id)) !== order(next.map((rule) => rule.id))) {
        entries.push({ action: "routing-rule.reordered", entityId: workspaceId, changes: { order: next.map((rule) => rule.content.name) } });
      }
      if (settings.fallbackMembershipId !== input.fallbackMembershipId) {
        entries.push({ action: "routing-rule.fallback-changed", entityId: workspaceId, changes: { fallbackMembershipId: { old: settings.fallbackMembershipId, new: input.fallbackMembershipId } } });
      }
      if (entries.length === 0) return;
      await tx
        .update(routingSettings)
        .set({ fallbackMembershipId: input.fallbackMembershipId, version: settings.version + 1, updatedAt: new Date() })
        .where(eq(routingSettings.workspaceId, workspaceId));
      for (const entry of entries) {
        await append(tx, { type: "MEMBER", workspaceId, membershipId: caller.membershipId }, { entityType: ROUTING_ENTITY, ...entry });
      }
    });
    return this.get(actor);
  }

  /** Who the saved rules would give this lead to now. The choice is really made, and undone: nobody loses a turn. */
  async test(actor: ActorContext, leadId: string) {
    const tried = await this.attempt(actor, leadId);
    const names = await this.members.describeMembers(actor, tried.ownerMembershipId ? [tried.ownerMembershipId] : []);
    return {
      leadName: tried.leadName,
      outcome: tried.outcome,
      ruleId: tried.ruleId,
      membershipId: tried.ownerMembershipId,
      memberName: tried.ownerMembershipId ? (names.get(tried.ownerMembershipId)?.name ?? "Unknown member") : null,
    };
  }

  private async attempt(actor: ActorContext, leadId: string) {
    try {
      return await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
        const caller = await router(tx, actor);
        const lead = await leadFacts(tx, caller, leadId);
        if (!lead) throw notFound();
        throw new Undone({ ...(await this.policy.choose(tx, { workspaceId: caller.workspaceId, leadId })), leadName: lead.name });
      });
    } catch (error) {
      if (error instanceof Undone) return error.result;
      throw error;
    }
  }

  private load(tx: Transaction, workspaceId: string) {
    return tx.select().from(routingRules).where(eq(routingRules.workspaceId, workspaceId)).orderBy(asc(routingRules.position));
  }

  /**
   * The list as it will be stored, or 400 `ROUTING_INVALID` naming every wrong path. What a rule already had is kept even
   * if it stopped working since: otherwise two rules that name the same former member could never be corrected.
   */
  private async checked(tx: Transaction, caller: ActorContext, input: SaveRoutingRulesInput, stored: ReadonlyMap<string, RuleRow>, fallback: string | null): Promise<Array<{ id: string; content: Content }>> {
    const problems: Record<string, string> = {};
    const fields = describeFields((await leadConditionTarget(tx, caller)).fields);
    const able = new Set(await membersWithPermission(tx, caller.workspaceId, OWNS_LEADS));
    const teams = await teamNames(tx, caller.workspaceId, input.rules.flatMap((rule) => (rule.teamId ? [rule.teamId] : [])));
    const unavailable = "Choose active members who can work on leads.";
    const seen = new Set<string>();
    const next = input.rules.map((rule: RoutingRuleInput, index) => {
      const at = `rules[${index}]`;
      const old = rule.id ? stored.get(rule.id) : undefined;
      if (rule.id && (!stored.has(rule.id) || seen.has(rule.id))) problems[`${at}.id`] = "Reload the page and try again.";
      if (rule.id) seen.add(rule.id);
      if (rule.memberIds.some((id) => !able.has(id) && !old?.memberIds.includes(id))) problems[`${at}.memberIds`] = unavailable;
      if (rule.teamId && !teams.has(rule.teamId) && rule.teamId !== old?.teamId) problems[`${at}.teamId`] = "Choose a team of this workspace.";
      if (rule.fallbackMembershipId && !able.has(rule.fallbackMembershipId) && rule.fallbackMembershipId !== old?.fallbackMembershipId) problems[`${at}.fallbackMembershipId`] = unavailable;
      const checked = checkRoutingCondition(rule.condition, fields);
      const unchanged = old !== undefined && isDeepStrictEqual(old.condition, rule.condition);
      if ("problem" in checked && !unchanged) problems[`${at}.condition`] = checked.problem;
      const { name, strategy, memberIds, teamId, fallbackMembershipId, active } = rule;
      const condition = "problem" in checked ? (old?.condition ?? null) : (checked.condition as Record<string, unknown> | null);
      return { id: rule.id ?? randomUUID(), content: { name, condition, strategy, memberIds, teamId, fallbackMembershipId, active } };
    });
    if (input.fallbackMembershipId && !able.has(input.fallbackMembershipId) && input.fallbackMembershipId !== fallback) problems.fallbackMembershipId = unavailable;
    if (Object.keys(problems).length) throw routingInvalid(problems);
    return next;
  }
}

/** The caller as they are now, if they may set routing. */
async function router(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
  const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  if (!can(caller, "routing.manage")) throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
  return caller;
}

/** What changed in a rule, for the audit log; a condition may hold personal data, so only that it changed. */
function difference(old: RuleRow, next: Content): Record<string, unknown> {
  const changes: Record<string, unknown> = {};
  for (const key of ["name", "strategy", "memberIds", "teamId", "fallbackMembershipId", "active"] as const) {
    if (JSON.stringify(old[key]) !== JSON.stringify(next[key])) changes[key] = { old: old[key], new: next[key] };
  }
  if (stable(old.condition) !== stable(next.condition)) changes.condition = { changed: true };
  return changes;
}

/** JSON with sorted keys: the database does not keep the order they were sent in. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, one: unknown) =>
    one && typeof one === "object" && !Array.isArray(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one,
  );
