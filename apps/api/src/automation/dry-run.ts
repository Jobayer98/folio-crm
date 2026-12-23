import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { entityOf, type DryRunOutcome } from "@folio/contracts/automation";
import { automationRules, automationRuleVersions, automationRuns } from "@folio/database/schema/automation";
import { sql } from "drizzle-orm";
import { Database, WorkRefused, conditionMatches, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, type ActorContext } from "../tenancy/public.js";
import { RuleActions, permissionFor, type StepPlan } from "./actions.js";
import { entities } from "./entities.js";
import { ownCode } from "./executor.js";
import { RulePrincipals } from "./principals.js";
import { author, checked, type RuleDraft } from "./rules.js";

interface TriedStep extends StepPlan {
  index: number;
  action: string;
  outcome: DryRunOutcome;
  code: string | null;
}
interface Tried {
  matches: boolean;
  recordName: string;
  steps: TriedStep[];
}

/** Carries the result out of the unit of work it undoes. */
class Undone extends WorkRefused {
  constructor(readonly result: Tried) {
    super("A dry run is always undone.");
  }
}

const NOTHING: StepPlan = { members: [], dueAt: null, subject: null, text: null };

/**
 * Tries a rule on one record (BR-AUT-010). The steps are really done, by the same code and with the same rights as in a
 * run, in a unit of work that is always rolled back: what a step would run into is found and not guessed. Nothing is
 * written, and work that waits for a commit, such as queueing an event, never happens.
 */
@Injectable()
export class RuleDryRun {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(RulePrincipals) private readonly principals: RulePrincipals,
    @Inject(RuleActions) private readonly actions: RuleActions,
  ) {}

  /** The steps are tried also when the record does not match. 404 for a record the caller cannot see. */
  async run(actor: ActorContext, recordId: string, name: string | undefined, draft: RuleDraft) {
    const tried = await this.attempt(actor, recordId, name ?? "New rule", draft);
    const names = await this.members.describeMembers(actor, tried.steps.flatMap((step) => step.members));
    return {
      matches: tried.matches,
      recordName: tried.recordName,
      steps: tried.steps.map(({ members, ...step }) => ({
        index: step.index,
        action: step.action,
        outcome: step.outcome,
        code: step.code,
        people: members.map((id) => names.get(id)?.name ?? "Unknown member"),
        dueAt: step.dueAt,
        subject: step.subject,
        text: step.text,
      })),
    };
  }

  private async attempt(actor: ActorContext, recordId: string, name: string, draft: RuleDraft): Promise<Tried> {
    try {
      return await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
        throw new Undone(await this.tryOn(tx, actor, recordId, name, draft));
      });
    } catch (error) {
      if (error instanceof Undone) return error.result;
      throw error;
    }
  }

  private async tryOn(tx: Transaction, actor: ActorContext, recordId: string, name: string, draft: RuleDraft): Promise<Tried> {
    const caller = await author(tx, actor);
    const content = await checked(tx, caller, draft);
    const entity = entityOf(content.trigger);
    const access = entities[entity];
    const facts = await access.facts(tx, caller, recordId);
    if (!facts) throw notFound();
    const matches = await conditionMatches(tx, await access.target(tx, caller), recordId, content.condition);

    // The rule and its run as a real one would find them; the principal is read from these rows at every step.
    const { workspaceId, membershipId } = caller;
    const run = { workspaceId, id: randomUUID(), ruleId: randomUUID(), depth: 0, originRunId: null };
    await tx.insert(automationRules).values({ id: run.ruleId, workspaceId, name, triggerKind: content.trigger.kind, authorMembershipId: membershipId });
    await tx.insert(automationRuleVersions).values({
      workspaceId,
      ruleId: run.ruleId,
      version: 1,
      trigger: content.trigger,
      condition: content.condition as Record<string, unknown> | null,
      steps: content.steps,
      ceiling: content.ceiling,
      visibilityAll: true,
      createdByMembershipId: membershipId,
    });
    await tx.insert(automationRuns).values({ id: run.id, workspaceId, ruleId: run.ruleId, ruleVersion: 1, triggerKind: content.trigger.kind, eventId: randomUUID(), entity, recordId });

    const steps: TriedStep[] = [];
    let stopped = false;
    for (const [index, step] of content.steps.entries()) {
      if (stopped) {
        steps.push({ index, action: step.action, outcome: "NOT_REACHED", code: null, ...NOTHING });
        continue;
      }
      let plan = NOTHING;
      await tx.execute(sql`savepoint dry_run_step`);
      try {
        const principal = await this.principals.actFor(tx, run, permissionFor(step, entity));
        const context = { principal, authorMembershipId: membershipId, entity, recordId };
        plan = await this.actions.plan(tx, step, context, { preview: true });
        const { changed } = await this.actions.perform(tx, step, context);
        steps.push({ index, action: step.action, outcome: changed ? "WOULD_DO" : "NO_CHANGE", code: null, ...plan });
      } catch (error) {
        const code = ownCode(error);
        if (code === null) throw error;
        await tx.execute(sql`rollback to savepoint dry_run_step`);
        steps.push({ index, action: step.action, outcome: "WOULD_FAIL", code, ...plan });
        stopped = true;
      }
    }
    return { matches, recordName: facts.name, steps };
  }
}
