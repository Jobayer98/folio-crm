import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { automationRules, automationRuleVersions, automationRuns, automationRunSteps, automationScheduleMarks, routingRules, routingSettings, routingStates } from "@folio/database/schema/automation";
import { and, eq, inArray, sql } from "drizzle-orm";
import { ErasurePurgers, NotificationSubjects, Participants, type DescribedSubject, type Transaction } from "../platform/public.js";
import { can, type ActorContext } from "../tenancy/public.js";
import { STEP_SUBJECT } from "./actions.js";
import { entities } from "./entities.js";
import { RULE_ENTITY } from "./pausing.js";

export const AUTOMATION_ERASURE = "automation.workspace";

/** What Automation registers with other contexts: the words of its notifications, and its part of an erasure. */
@Injectable()
export class AutomationParticipants implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(NotificationSubjects, {
      name: "automation.step",
      impl: { type: STEP_SUBJECT, describe: (tx: Transaction, reader: ActorContext, ids: readonly string[]) => this.steps(tx, reader, ids) },
    });
    this.participants.register(NotificationSubjects, {
      name: "automation.rule",
      impl: { type: RULE_ENTITY, describe: (tx: Transaction, reader: ActorContext, ids: readonly string[]) => this.rules(tx, reader, ids) },
    });
    this.participants.register(ErasurePurgers, {
      name: AUTOMATION_ERASURE,
      impl: { name: AUTOMATION_ERASURE, purge: (tx, workspaceId, limit) => this.erase(tx, workspaceId, limit) },
    });
  }

  /** A `notify` step's message with its record's name, for readers who can see the record. */
  private async steps(tx: Transaction, reader: ActorContext, ids: readonly string[]): Promise<DescribedSubject[]> {
    const rows = await tx
      .select({ id: automationRunSteps.id, index: automationRunSteps.stepIndex, steps: automationRuleVersions.steps, entity: automationRuns.entity, recordId: automationRuns.recordId })
      .from(automationRunSteps)
      .innerJoin(automationRuns, and(eq(automationRuns.workspaceId, automationRunSteps.workspaceId), eq(automationRuns.id, automationRunSteps.runId)))
      .innerJoin(
        automationRuleVersions,
        and(
          eq(automationRuleVersions.workspaceId, automationRuns.workspaceId),
          eq(automationRuleVersions.ruleId, automationRuns.ruleId),
          eq(automationRuleVersions.version, automationRuns.ruleVersion),
        ),
      )
      .where(and(eq(automationRunSteps.workspaceId, reader.workspaceId), inArray(automationRunSteps.id, [...ids])));
    const found: DescribedSubject[] = [];
    for (const entity of new Set(rows.map((row) => row.entity))) {
      const own = rows.filter((row) => row.entity === entity);
      const names = await entities[entity].names(tx, reader, own.map((row) => row.recordId));
      for (const row of own) {
        const name = names.get(row.recordId);
        const message = row.steps[row.index]?.message;
        if (name === undefined || typeof message !== "string") continue;
        found.push({ id: row.id, title: Array.from(`${message} · ${name}`).slice(0, 300).join(""), href: `/${entities[entity].path}/${row.recordId}` });
      }
    }
    return found;
  }

  private async rules(tx: Transaction, reader: ActorContext, ids: readonly string[]): Promise<DescribedSubject[]> {
    if (!can(reader, "automation.read")) return [];
    const rows = await tx
      .select({ id: automationRules.id, title: automationRules.name })
      .from(automationRules)
      .where(and(eq(automationRules.workspaceId, reader.workspaceId), inArray(automationRules.id, [...ids])));
    return rows.map((row) => ({ ...row, href: "/settings/automation" }));
  }

  /** A child table is emptied before the one it refers to. */
  private async erase(tx: Transaction, workspaceId: string, limit: number) {
    let removed = 0;
    for (const table of [automationRunSteps, automationRuns, automationScheduleMarks, automationRuleVersions, automationRules, routingStates, routingRules, routingSettings]) {
      if (removed >= limit) break;
      const deleted = await tx.execute(
        sql`delete from ${table} where ctid = any(array(select ctid from ${table} where workspace_id = ${workspaceId} limit ${limit - removed}))`,
      );
      removed += deleted.rowCount ?? 0;
    }
    return removed;
  }
}
