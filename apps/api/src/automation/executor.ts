import { HttpException, Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { RuleStep } from "@folio/contracts/automation";
import { automationRules, automationRuleVersions, automationRuns, automationRunSteps, type RunStatus } from "@folio/database/schema/automation";
import { and, asc, eq, sql } from "drizzle-orm";
import { ConditionInvalid, Database, Entitlements, Jobs, WorkRefused, conditionMatches, failureCode, type Transaction } from "../platform/public.js";
import { RuleActions, permissionFor } from "./actions.js";
import { RUN_JOB } from "./dispatcher.js";
import { entities } from "./entities.js";
import { RulePausing } from "./pausing.js";
import { RulePrincipals } from "./principals.js";

type RunRow = typeof automationRuns.$inferSelect;
/** How often a run is taken up again after an error that was not its own, such as a lost database connection. */
const MAX_ATTEMPTS = 5;
/** How often a step starts over because its record changed while it worked. */
const MAX_CONFLICTS = 3;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const now = sql`statement_timestamp()`;

/**
 * Does a run (BR-AUT-006): reads the condition once, against the record as it is, then does the steps in order, each in
 * a unit of work that also records it. A run that is taken up again skips what is recorded, so a step's effect and its
 * record are either both there or both missing.
 */
@Injectable()
export class RunExecutor implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(RulePrincipals) private readonly principals: RulePrincipals,
    @Inject(RuleActions) private readonly actions: RuleActions,
    @Inject(RulePausing) private readonly pausing: RulePausing,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  onModuleInit() {
    this.jobs.handle({
      name: RUN_JOB,
      run: async (data) => {
        const { workspaceId, runId } = (data ?? {}) as { workspaceId?: unknown; runId?: unknown };
        if (typeof workspaceId !== "string" || typeof runId !== "string" || !uuid.test(workspaceId) || !uuid.test(runId)) return;
        await this.execute(workspaceId, runId);
      },
      cancel: async (tx, data) => {
        const { workspaceId, runId } = data as { workspaceId: string; runId: string };
        const run = await lock(tx, workspaceId, runId);
        if (run && (run.status === "QUEUED" || run.status === "RUNNING")) await this.recordFailure(tx, run, "RUN_CANCELLED");
      },
    });
  }

  /** In a locked workspace the run stops before its next step and stays open until it is taken up again. */
  async execute(workspaceId: string, runId: string): Promise<void> {
    if (!(await this.open(workspaceId, runId))) return;
    if (!(await this.begin(workspaceId, runId))) return;
    while (await this.next(workspaceId, runId));
  }

  /** Counts the attempt in a unit of work of its own, so that a run which keeps breaking off ends. */
  private open(workspaceId: string, runId: string): Promise<boolean> {
    return this.database.run({ workspaceId }, async (tx) => {
      if (await this.entitlements.isHeld(workspaceId, tx, "automation")) return false;
      const run = await lock(tx, workspaceId, runId);
      if (!run || (run.status !== "QUEUED" && run.status !== "RUNNING")) return false;
      if (run.attempts >= MAX_ATTEMPTS) {
        await this.recordFailure(tx, run, "GAVE_UP");
        return false;
      }
      await set(tx, run, { attempts: run.attempts + 1 });
      return true;
    });
  }

  /** Decides whether the run goes ahead; a run that already did is not asked again. */
  private begin(workspaceId: string, runId: string): Promise<boolean> {
    return this.database.run({ workspaceId }, async (tx) => {
      const run = await lock(tx, workspaceId, runId);
      if (!run || (run.status !== "QUEUED" && run.status !== "RUNNING")) return false;
      if (run.startedAt) {
        if (run.status === "QUEUED") await set(tx, run, { status: "RUNNING" });
        return true;
      }
      const [rule] = await tx
        .select({ status: automationRules.status, condition: automationRuleVersions.condition })
        .from(automationRules)
        .innerJoin(
          automationRuleVersions,
          and(eq(automationRuleVersions.workspaceId, automationRules.workspaceId), eq(automationRuleVersions.ruleId, automationRules.id), eq(automationRuleVersions.version, run.ruleVersion)),
        )
        .where(and(eq(automationRules.workspaceId, workspaceId), eq(automationRules.id, run.ruleId)));
      if (rule?.status !== "ACTIVE") return this.end(tx, run, "REFUSED", "RULE_PAUSED");
      const access = entities[run.entity];
      try {
        const principal = await this.principals.actFor(tx, run, access.read);
        // Without a condition the record must still be there and not archived, which the owner's own rules check.
        const matches = await conditionMatches(tx, await access.target(tx, principal), run.recordId, rule.condition);
        if (!matches) return this.end(tx, run, "SKIPPED");
      } catch (error) {
        if (error instanceof ConditionInvalid) {
          await this.pausing.pause(tx, workspaceId, run.ruleId, "CONDITION_INVALID", run.ruleVersion);
          return this.end(tx, run, "SKIPPED_INVALID");
        }
        const code = ownCode(error);
        if (code === null) throw error;
        if (code === "AUTHOR_INACTIVE") await this.pausing.pause(tx, workspaceId, run.ruleId, code, run.ruleVersion);
        return this.end(tx, run, "REFUSED", code);
      }
      await set(tx, run, { status: "RUNNING", startedAt: now });
      return true;
    });
  }

  /** Does the first step that is not recorded; true when another one follows. */
  private async next(workspaceId: string, runId: string): Promise<boolean> {
    for (let conflicts = 0; ; ) {
      try {
        return await this.database.run({ workspaceId }, (tx) => this.step(tx, workspaceId, runId));
      } catch (error) {
        const code = ownCode(error);
        if (code === null) throw error;
        conflicts += 1;
        if (code === "VERSION_CONFLICT" && conflicts < MAX_CONFLICTS) continue;
        // The step's own unit of work is rolled back; the failure is recorded in another.
        await this.database.run({ workspaceId }, async (tx) => {
          const run = await lock(tx, workspaceId, runId);
          if (run?.status !== "RUNNING") return;
          const [rule] = await tx.select({ status: automationRules.status }).from(automationRules).where(and(eq(automationRules.workspaceId, workspaceId), eq(automationRules.id, run.ruleId)));
          await this.recordFailure(tx, run, code === "AUTHOR_INACTIVE" && rule?.status === "DISABLED" ? "RULE_DISABLED" : code);
          if (code === "AUTHOR_INACTIVE") await this.pausing.pause(tx, workspaceId, run.ruleId, code, run.ruleVersion);
        });
        return false;
      }
    }
  }

  private async step(tx: Transaction, workspaceId: string, runId: string): Promise<boolean> {
    const run = await lock(tx, workspaceId, runId);
    if (run?.status !== "RUNNING") return false;
    if (await this.entitlements.isHeld(workspaceId, tx, "automation")) {
      // Waiting for a payment is not a failed attempt.
      await set(tx, run, { attempts: 0 });
      return false;
    }
    const { steps, index, author } = await this.position(tx, run);
    const step = steps[index];
    if (!step) return this.end(tx, run, "SUCCEEDED");
    const principal = await this.principals.actFor(tx, run, permissionFor(step, run.entity));
    const result = await this.actions.perform(tx, step, { principal, authorMembershipId: author, entity: run.entity, recordId: run.recordId });
    await record(tx, run, index, { id: result.id, action: step.action, status: result.changed ? "SUCCEEDED" : "NO_CHANGE", code: null, targetId: result.targetId ?? null });
    return index + 1 < steps.length ? true : this.end(tx, run, "SUCCEEDED");
  }

  /** The version's steps and the first one that is not done. */
  private async position(tx: Transaction, run: RunRow) {
    const [version] = await tx
      .select({ steps: automationRuleVersions.steps, author: automationRuleVersions.createdByMembershipId })
      .from(automationRuleVersions)
      .where(and(eq(automationRuleVersions.workspaceId, run.workspaceId), eq(automationRuleVersions.ruleId, run.ruleId), eq(automationRuleVersions.version, run.ruleVersion)));
    if (!version) throw new Error("A run without its rule version.");
    const recorded = await tx
      .select({ stepIndex: automationRunSteps.stepIndex, status: automationRunSteps.status })
      .from(automationRunSteps)
      .where(and(eq(automationRunSteps.workspaceId, run.workspaceId), eq(automationRunSteps.runId, run.id)))
      .orderBy(asc(automationRunSteps.stepIndex));
    const done = new Set(recorded.filter((one) => one.status !== "FAILED").map((one) => one.stepIndex));
    const steps = version.steps as unknown as RuleStep[];
    const index = steps.findIndex((_, position) => !done.has(position));
    return { steps, index: index < 0 ? steps.length : index, author: version.author };
  }

  private async recordFailure(tx: Transaction, run: RunRow, code: string) {
    const { steps, index } = await this.position(tx, run);
    const step = steps[index];
    if (step) await record(tx, run, index, { action: step.action, status: "FAILED", code, targetId: null });
    await this.end(tx, run, step ? "FAILED" : "SUCCEEDED");
  }

  private async end(tx: Transaction, run: RunRow, status: RunStatus, refusalCode: string | null = null): Promise<false> {
    await set(tx, run, { status, refusalCode, finishedAt: now });
    return false;
  }
}

async function lock(tx: Transaction, workspaceId: string, runId: string): Promise<RunRow | undefined> {
  const [run] = await tx.select().from(automationRuns).where(and(eq(automationRuns.workspaceId, workspaceId), eq(automationRuns.id, runId))).for("update");
  return run;
}

type RunChange = Parameters<ReturnType<Transaction["update"]>["set"]>[0];
const set = (tx: Transaction, run: RunRow, change: RunChange) =>
  tx.update(automationRuns).set(change).where(and(eq(automationRuns.workspaceId, run.workspaceId), eq(automationRuns.id, run.id)));

/** A step that failed before and is done again keeps its place. */
async function record(tx: Transaction, run: RunRow, stepIndex: number, step: Pick<typeof automationRunSteps.$inferInsert, "id" | "action" | "status" | "code" | "targetId">) {
  await tx
    .insert(automationRunSteps)
    .values({ workspaceId: run.workspaceId, runId: run.id, stepIndex, ...step, at: now })
    .onConflictDoUpdate({ target: [automationRunSteps.workspaceId, automationRunSteps.runId, automationRunSteps.stepIndex], set: { ...step, at: now } });
}

/**
 * The code of a refusal that belongs to the run, such as a missing permission or an archived record; null for anything
 * else, which the job repeats.
 */
export function ownCode(error: unknown): string | null {
  if (!(error instanceof WorkRefused) && !(error instanceof HttpException && error.getStatus() < 500)) return null;
  const code = failureCode(error);
  if (code === "FORBIDDEN") return "NOT_PERMITTED";
  if (code === "PRINCIPAL_REVOKED") return "AUTHOR_INACTIVE";
  if (code === "NOT_FOUND") return "RECORD_MISSING";
  return code;
}
