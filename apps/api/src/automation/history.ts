import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readAutomationRunDays } from "@folio/config/env";
import { ruleEntities, type ListAutomationRunsQuery } from "@folio/contracts/automation";
import { automationRules, automationRuleVersions, automationRuns, automationRunSteps } from "@folio/database/schema/automation";
import { and, asc, desc, eq, gt, inArray, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, Entitlements, Participants, PurgeParticipants, apiError, notFound, type Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { RuleDispatcher } from "./dispatcher.js";
import { entities } from "./entities.js";
import { author } from "./rules.js";

const DEFAULT_LIMIT = 20;
const columns = { run: automationRuns, ruleName: automationRules.name, at: microseconds(automationRuns.createdAt) };
type Row = { run: typeof automationRuns.$inferSelect; ruleName: string };

/** What the rules did: every run with its record, outcome and steps, for as long as runs are kept (BR-AUT-011). */
@Injectable()
export class RunHistory implements OnModuleInit {
  private readonly keptDays = readAutomationRunDays(process.env);

  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Database) private readonly database: Database,
    @Inject(RuleDispatcher) private readonly dispatcher: RuleDispatcher,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  onModuleInit() {
    this.participants.register(PurgeParticipants, { name: "automation.runs", impl: { name: "automation.runs", purgeExpired: (limit) => this.purgeExpired(limit) } });
  }

  /** Runs that finished longer ago than their workspace keeps them; their steps go with them. */
  private async purgeExpired(limit: number): Promise<number> {
    let deleted = 0;
    let after: string | null = null;
    while (deleted < limit) {
      // The purge's own policy shows only runs older than the shortest time any workspace may have.
      const [next]: Array<{ workspaceId: string }> = await this.database.run({ systemJob: "purge-expired" }, (tx) =>
        tx
          .select({ workspaceId: automationRuns.workspaceId })
          .from(automationRuns)
          .where(after === null ? undefined : gt(automationRuns.workspaceId, after))
          .orderBy(asc(automationRuns.workspaceId))
          .limit(1),
      );
      if (!next) break;
      const { workspaceId } = next;
      const days = await this.database.run({ workspaceId }, async (tx) => (await this.entitlements.limit(tx, workspaceId, "automation_history_days")) ?? this.keptDays);
      deleted += await this.database.run({ systemJob: "purge-expired" }, async (tx) => {
        const expired = tx
          .select({ id: automationRuns.id })
          .from(automationRuns)
          .where(and(eq(automationRuns.workspaceId, workspaceId), sql`${automationRuns.finishedAt} < now() - make_interval(days => ${days}::int)`))
          .limit(limit - deleted);
        return (await tx.delete(automationRuns).where(inArray(automationRuns.id, expired))).rowCount ?? 0;
      });
      after = workspaceId;
    }
    return deleted;
  }

  /** Newest first. A record's name is there only when the reader can see the record. */
  async list(actor: ActorContext, query: ListAutomationRunsQuery) {
    const { ruleId, recordId, status } = query;
    const limit = query.limit ?? DEFAULT_LIMIT;
    const filter = JSON.stringify([ruleId ?? null, recordId ?? null, status ?? null]);
    const after = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter) : null;
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = await this.rows(
        tx,
        actor.workspaceId,
        and(
          ruleId ? eq(automationRuns.ruleId, ruleId) : undefined,
          recordId ? eq(automationRuns.recordId, recordId) : undefined,
          status ? eq(automationRuns.status, status) : undefined,
          after ? sql`(${automationRuns.createdAt}, ${automationRuns.id}) < (${after.at}::timestamptz, ${after.id}::uuid)` : undefined,
        ),
        limit + 1,
      );
      const page = rows.slice(0, limit);
      const last = rows.length > limit ? page.at(-1) : undefined;
      return { data: await this.views(tx, actor, page), nextCursor: last ? encodeCursor(actor.workspaceId, filter, { at: last.at, id: last.run.id }) : null };
    });
  }

  /** One run with every step of its version, also those that were not reached. */
  async get(actor: ActorContext, runId: string) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [row] = await this.rows(tx, actor.workspaceId, eq(automationRuns.id, runId), 1);
      if (!row) throw notFound();
      const { run } = row;
      const [version] = await tx
        .select({ steps: automationRuleVersions.steps })
        .from(automationRuleVersions)
        .where(and(eq(automationRuleVersions.workspaceId, run.workspaceId), eq(automationRuleVersions.ruleId, run.ruleId), eq(automationRuleVersions.version, run.ruleVersion)));
      const recorded = await tx
        .select()
        .from(automationRunSteps)
        .where(and(eq(automationRunSteps.workspaceId, run.workspaceId), eq(automationRunSteps.runId, run.id)))
        .orderBy(asc(automationRunSteps.stepIndex));
      const steps = (version?.steps ?? []).map((step, index) => {
        const done = recorded.find((one) => one.stepIndex === index);
        return { index, action: step.action, status: done?.status ?? "NOT_RUN", code: done?.code ?? null, targetId: done?.targetId ?? null, at: done?.at.toISOString() ?? null };
      });
      return { ...(await this.views(tx, actor, [row]))[0], steps };
    });
  }

  /** Continues a failed run with the step that failed; what was done is not done again. */
  async retry(actor: ActorContext, runId: string) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await author(tx, actor);
      const chosen = and(eq(automationRuns.workspaceId, caller.workspaceId), eq(automationRuns.id, runId));
      const [run] = await tx.select().from(automationRuns).where(chosen).for("update");
      if (!run) throw notFound();
      if (run.status !== "FAILED") throw apiError(409, "RUN_NOT_FAILED", "Only a failed run can be tried again.");
      const [rule] = await tx
        .select({ status: automationRules.status })
        .from(automationRules)
        .where(and(eq(automationRules.workspaceId, run.workspaceId), eq(automationRules.id, run.ruleId)));
      if (rule?.status !== "ACTIVE") throw apiError(409, "RULE_NOT_ACTIVE", "Activate the rule before you try its run again.");
      await tx.update(automationRuns).set({ status: "QUEUED", attempts: 0, finishedAt: null }).where(chosen);
      await append(
        tx,
        { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId },
        { action: "automation-run.retried", entityType: "automation-run", entityId: run.id, changes: { ruleId: run.ruleId } },
      );
      this.dispatcher.queueAfterCommit(run.workspaceId, run.id);
    });
    return this.get(actor, runId);
  }

  private rows(tx: Transaction, workspaceId: string, where: SQL | undefined, limit: number) {
    return tx
      .select(columns)
      .from(automationRuns)
      .innerJoin(automationRules, and(eq(automationRules.workspaceId, automationRuns.workspaceId), eq(automationRules.id, automationRuns.ruleId)))
      .where(and(eq(automationRuns.workspaceId, workspaceId), where))
      .orderBy(desc(automationRuns.createdAt), desc(automationRuns.id))
      .limit(limit);
  }

  private async views(tx: Transaction, actor: ActorContext, rows: readonly Row[]) {
    const names = new Map<string, string>();
    for (const entity of ruleEntities) {
      const ids = [...new Set(rows.flatMap(({ run }) => (run.entity === entity ? [run.recordId] : [])))];
      if (ids.length > 0) for (const [id, name] of await entities[entity].names(tx, actor, ids)) names.set(id, name);
    }
    return rows.map(({ run, ruleName }) => ({
      id: run.id,
      ruleId: run.ruleId,
      ruleName,
      ruleVersion: run.ruleVersion,
      triggerKind: run.triggerKind,
      schedulePeriod: run.schedulePeriod,
      entity: run.entity,
      recordId: run.recordId,
      recordName: names.get(run.recordId) ?? null,
      status: run.status,
      refusalCode: run.refusalCode,
      depth: run.depth,
      originRunId: run.originRunId,
      createdAt: run.createdAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
    }));
  }
}
