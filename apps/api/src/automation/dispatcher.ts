import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { entityOf, type EventTriggerKind, type RuleEntity, type RuleTrigger } from "@folio/contracts/automation";
import { readAutomationLimits } from "@folio/config/env";
import { automationRules, automationRuleVersions, automationRuns } from "@folio/database/schema/automation";
import { and, asc, eq, inArray, isNotNull, ne, notInArray, sql } from "drizzle-orm";
import { Database, Entitlements, EventHandlers, FeatureAccess, JobQueues, Jobs, failureCode, log, type StoredEvent, type Transaction } from "../platform/public.js";
import { isAdministrator, memberActor } from "../tenancy/public.js";
import { RulePausing } from "./pausing.js";
import { eventTriggers, triggerMatches, type EventTrigger } from "./triggers.js";

export const RUN_JOB = "automation.run";
const RECOVERY_BATCH = 500;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Rule = Pick<typeof automationRules.$inferSelect, "id" | "currentVersion">;
interface Cause {
  kind: EventTriggerKind;
  eventId: string;
  depth: number;
  originRunId: string | null;
}

/**
 * Starts runs (BR-AUT-002, BR-AUT-008). Each trigger's event has one handler, which adds a run for every active rule it
 * concerns, once per event, or a refused one that says which limit stopped it. The run itself is done by a job.
 */
@Injectable()
export class RuleDispatcher implements OnModuleInit {
  private readonly limits = readAutomationLimits(process.env);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(RulePausing) private readonly pausing: RulePausing,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
  ) {}

  onModuleInit() {
    for (const [kind, trigger] of Object.entries(eventTriggers) as Array<[EventTriggerKind, EventTrigger]>) {
      this.handlers.register({ name: `automation.${kind.replace(".", "-")}`, ...trigger.event, handle: (tx, event) => this.dispatch(tx, kind, trigger, event) });
    }
    this.jobs.every({ name: "automation.recovery", everySeconds: 60, run: () => this.recover() });
  }

  private async dispatch(tx: Transaction, kind: EventTriggerKind, trigger: EventTrigger, event: StoredEvent) {
    const { workspaceId } = event;
    if (!workspaceId) return;
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    // An import or a bulk reassignment moves many records at once and starts no rules.
    if (payload.jobId) return;
    const active = and(eq(automationRules.workspaceId, workspaceId), eq(automationRules.triggerKind, kind), eq(automationRules.status, "ACTIVE"));
    if ((await tx.select({ id: automationRules.id }).from(automationRules).where(active).limit(1)).length === 0) return;
    // What happens while the workspace can't use automation starts nothing, then or later.
    if (!(await this.access.isOpen(workspaceId, "automation", tx))) return;
    // One dispatch at a time in a workspace, so that the limits count every run that was admitted.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`automation:runs:${workspaceId}`}, 0))`);
    const rules = await tx.select().from(automationRules).where(active).orderBy(asc(automationRules.id)).for("update");
    if (rules.length === 0) return;
    const versions = await tx
      .select({ ruleId: automationRuleVersions.ruleId, trigger: automationRuleVersions.trigger })
      .from(automationRuleVersions)
      .innerJoin(
        automationRules,
        and(eq(automationRules.workspaceId, automationRuleVersions.workspaceId), eq(automationRules.id, automationRuleVersions.ruleId), eq(automationRules.currentVersion, automationRuleVersions.version)),
      )
      .where(active);
    const settings = trigger.settings?.(payload) ?? {};
    const cause: Cause = { kind, eventId: event.id, depth: event.causationDepth, originRunId: event.originRunId };
    for (const rule of rules) {
      const content = versions.find((one) => one.ruleId === rule.id)?.trigger as RuleTrigger | undefined;
      if (!content || !triggerMatches(content, settings)) continue;
      const entity = entityOf(content);
      const recordId = await trigger.record(tx, workspaceId, payload, entity);
      if (typeof recordId !== "string" || !uuid.test(recordId)) continue;
      const author = await memberActor(tx, { workspaceId }, rule.authorMembershipId);
      if (!author || !isAdministrator(author)) {
        await this.pausing.pause(tx, workspaceId, rule.id, "AUTHOR_INACTIVE");
        continue;
      }
      await this.start(tx, workspaceId, rule, entity, recordId.toLowerCase(), cause);
    }
  }

  private async start(tx: Transaction, workspaceId: string, rule: Rule, entity: RuleEntity, recordId: string, cause: Cause) {
    const refusal = await this.refusal(tx, workspaceId, rule, recordId, cause.depth);
    const [run] = await tx
      .insert(automationRuns)
      .values({
        workspaceId,
        ruleId: rule.id,
        ruleVersion: rule.currentVersion,
        triggerKind: cause.kind,
        eventId: cause.eventId,
        entity,
        recordId,
        depth: cause.depth,
        originRunId: cause.originRunId,
        createdAt: sql`statement_timestamp()`,
        ...(refusal ? { status: "REFUSED" as const, refusalCode: refusal, finishedAt: sql`statement_timestamp()` } : {}),
      })
      .onConflictDoNothing()
      .returning({ id: automationRuns.id });
    if (refusal === "RATE_EXCEEDED") await this.pausing.pause(tx, workspaceId, rule.id, "RATE_EXCEEDED");
    if (run && !refusal) this.queueAfterCommit(workspaceId, run.id);
  }

  /**
   * BR-AUT-008: the limit that keeps this run from starting, if any. Only runs that events started count: a schedule
   * takes each record once a day and can't loop.
   */
  private async refusal(tx: Transaction, workspaceId: string, rule: Rule, recordId: string, depth: number): Promise<string | null> {
    if (depth >= this.limits.depth) return "DEPTH_LIMIT";
    const inWorkspace = eq(automationRuns.workspaceId, workspaceId);
    const [recent] = await tx
      .select({ id: automationRuns.id })
      .from(automationRuns)
      .where(
        and(
          inWorkspace,
          eq(automationRuns.recordId, recordId),
          eq(automationRuns.ruleId, rule.id),
          notInArray(automationRuns.status, ["SKIPPED", "SKIPPED_INVALID", "REFUSED"]),
          sql`${automationRuns.createdAt} > statement_timestamp() - make_interval(secs => ${this.limits.cooldownSeconds})`,
        ),
      )
      .limit(1);
    if (recent) return "COOLDOWN";
    const [used] = await tx
      .select({ workspace: sql<number>`count(*)::int`, rule: sql<number>`(count(*) filter (where ${automationRuns.ruleId} = ${rule.id}))::int` })
      .from(automationRuns)
      .where(and(inWorkspace, isNotNull(automationRuns.eventId), ne(automationRuns.status, "REFUSED"), sql`${automationRuns.createdAt} > statement_timestamp() - interval '1 hour'`));
    // The rule's own share comes first, so that a rule that floods the workspace is the one that pauses.
    if ((used?.rule ?? 0) >= this.limits.ruleRunsPerHour) return "RATE_EXCEEDED";
    const allowed = (await this.entitlements.limit(tx, workspaceId, "automation_runs_hour")) ?? this.limits.workspaceRunsPerHour;
    return (used?.workspace ?? 0) >= allowed ? "BUDGET_EXCEEDED" : null;
  }

  /** Queues the run's job once this unit of work is committed. A run whose job is lost is found by `recover`. */
  queueAfterCommit(workspaceId: string, runId: string) {
    this.database.afterCommit(async () => {
      try {
        await this.queue(workspaceId, runId);
      } catch (error) {
        log.warn("An automation run was not queued.", { workspaceId, errorCode: failureCode(error) });
      }
    });
  }

  private queue(workspaceId: string, runId: string) {
    return this.queues.restore({ name: RUN_JOB, jobId: `automation-run-${runId}`, runAt: new Date(), data: { workspaceId, runId } });
  }

  /**
   * Queues runs that are still open after a minute and have no job. Runs of a schedule are done without one, and those
   * of a locked workspace wait; they are passed over so that they don't take the others' places.
   */
  async recover(): Promise<void> {
    const locked = new Set<string>();
    for (;;) {
      const open = await this.database.run({ systemJob: "automation-runs" }, (tx) =>
        tx
          .select({ id: automationRuns.id, workspaceId: automationRuns.workspaceId })
          .from(automationRuns)
          .where(
            and(
              isNotNull(automationRuns.eventId),
              inArray(automationRuns.status, ["QUEUED", "RUNNING"]),
              sql`${automationRuns.createdAt} < now() - interval '1 minute'`,
              locked.size > 0 ? notInArray(automationRuns.workspaceId, [...locked]) : undefined,
            ),
          )
          .orderBy(asc(automationRuns.createdAt))
          .limit(RECOVERY_BATCH),
      );
      const waiting = await this.entitlements.heldAmong(open.map((run) => run.workspaceId), "automation");
      for (const run of open) if (!waiting.has(run.workspaceId)) await this.queue(run.workspaceId, run.id);
      if (waiting.size === 0 || open.length < RECOVERY_BATCH) return;
      for (const workspaceId of waiting) locked.add(workspaceId);
    }
  }
}
