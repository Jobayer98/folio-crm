import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { scheduleOf, type ScheduleTrigger } from "@folio/contracts/automation";
import { automationRules, automationRuleVersions, automationRuns, automationScheduleMarks } from "@folio/database/schema/automation";
import { and, asc, eq, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import { recordsWithTaskDue } from "../engagement/public.js";
import { ConditionInvalid, Database, Entitlements, FeatureAccess, Jobs, MAX_CONDITION_BATCH, conditionSelect, failureCode, log, type ConditionTarget, type QueryField, type Transaction } from "../platform/public.js";
import { isAdministrator, memberActor, workspaceSettings } from "../tenancy/public.js";
import { entities } from "./entities.js";
import { RunExecutor } from "./executor.js";
import { RulePausing } from "./pausing.js";

const EVERY_SECONDS = 15;
/** How long a round does runs before it looks again for rules that have come due. */
const ROUND_MS = 60_000;
/** How long a round reads the records of rules that are due before it does runs. */
const COLLECT_MS = 30_000;
/** Runs taken from one workspace before the next has its turn. */
const TURN = 50;
const MARKS = 500;

const marks = automationScheduleMarks;
type Mark = Pick<typeof marks.$inferSelect, "workspaceId" | "ruleId">;

/**
 * Rules that start by the clock (BR-AUT-003). When one is due, its records are read in pages, each in a unit of work
 * that also adds their runs and moves the mark, so an interrupted day goes on where it stopped and no record gets two
 * runs for the same day. The runs are done here, one after another and in turns between workspaces, and not by the job
 * queue: a rule over many records must not hold up the runs that events start.
 *
 * A rule that came due while no worker was there, or while its workspace was locked, still runs for the latest day it
 * missed, and only for that one.
 */
@Injectable()
export class RuleSchedules implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(RunExecutor) private readonly executor: RunExecutor,
    @Inject(RulePausing) private readonly pausing: RulePausing,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
  ) {}

  onModuleInit() {
    this.jobs.every({ name: "automation.schedules", everySeconds: EVERY_SECONDS, run: () => this.round() });
  }

  async round(): Promise<void> {
    await this.collect();
    await this.perform(Date.now() + ROUND_MS);
  }

  /**
   * Adds the runs of the rules that are due: a page of records per workspace in turn, until all are read or the time is
   * up. A rule that breaks off or is not finished goes on in the next round.
   */
  private async collect(until = Date.now() + COLLECT_MS): Promise<void> {
    const locked = new Set<string>();
    for (;;) {
      const due = await this.database.run({ systemJob: "automation-runs" }, (tx) =>
        tx
          .select({ workspaceId: marks.workspaceId, ruleId: marks.ruleId })
          .from(marks)
          .where(and(sql`${marks.nextAt} <= statement_timestamp()`, locked.size > 0 ? notInArray(marks.workspaceId, [...locked]) : undefined))
          .orderBy(asc(marks.nextAt))
          .limit(MARKS),
      );
      const waiting = await this.entitlements.lockedAmong(due.map((mark) => mark.workspaceId));
      const turns = new Map<string, Mark[]>();
      for (const mark of due) if (!waiting.has(mark.workspaceId)) turns.set(mark.workspaceId, [...(turns.get(mark.workspaceId) ?? []), mark]);
      while (turns.size > 0) {
        for (const [workspaceId, rules] of turns) {
          if (Date.now() >= until) return;
          const [mark] = rules;
          try {
            if (mark && (await this.page(mark))) continue;
          } catch (error) {
            log.warn("A scheduled automation rule was not read.", { workspaceId, errorCode: failureCode(error) });
          }
          rules.shift();
          if (rules.length === 0) turns.delete(workspaceId);
        }
      }
      // A full batch with locked workspaces in it may hide rules that are due behind them.
      if (waiting.size === 0 || due.length < MARKS) return;
      for (const workspaceId of waiting) locked.add(workspaceId);
    }
  }

  /** The next page of records of a rule that is due; true when another may follow. */
  private page({ workspaceId, ruleId }: Mark): Promise<boolean> {
    return this.database.run({ workspaceId }, async (tx) => {
      const chosen = and(eq(marks.workspaceId, workspaceId), eq(marks.ruleId, ruleId));
      // The rule first, as when it is saved or activated.
      const [rule] = await tx.select().from(automationRules).where(and(eq(automationRules.workspaceId, workspaceId), eq(automationRules.id, ruleId))).for("update");
      const [mark] = await tx.select().from(marks).where(and(chosen, sql`${marks.nextAt} <= statement_timestamp()`)).for("update");
      if (!rule || !mark) return false;
      const [version] = await tx
        .select({ trigger: automationRuleVersions.trigger, condition: automationRuleVersions.condition })
        .from(automationRuleVersions)
        .where(and(eq(automationRuleVersions.workspaceId, workspaceId), eq(automationRuleVersions.ruleId, ruleId), eq(automationRuleVersions.version, mark.ruleVersion)));
      const schedule = version ? scheduleOf(version.trigger) : null;
      // Activating a rule sets its mark again.
      if (rule.status !== "ACTIVE" || rule.currentVersion !== mark.ruleVersion || !version || !schedule) {
        await tx.delete(marks).where(chosen);
        return false;
      }
      const author = await memberActor(tx, { workspaceId }, rule.authorMembershipId);
      if (!author || !isAdministrator(author)) {
        await this.pausing.pause(tx, workspaceId, ruleId, "AUTHOR_INACTIVE");
        return false;
      }
      const { timezone, status, suspended } = await workspaceSettings(tx, workspaceId);
      const period = mark.period ?? (await latestDay(tx, schedule.time, timezone));
      let found: { ids: string[]; next?: string } = { ids: [] };
      try {
        // A workspace that is suspended, waits for its erasure or can't use automation lets the day pass; the rule goes on once it is open again.
        const target = await entities[schedule.record].target(tx, author);
        const works = status === "ACTIVE" && !suspended && (await this.access.isOpen(workspaceId, "automation", tx));
        if (works) found = await conditionSelect(tx, await onDay(tx, target, schedule, period), version.condition, mark.cursor ?? undefined, MAX_CONDITION_BATCH);
      } catch (error) {
        if (!(error instanceof ConditionInvalid)) throw error;
        await this.pausing.pause(tx, workspaceId, ruleId, "CONDITION_INVALID", mark.ruleVersion);
        return false;
      }
      // A rule saved again keeps its day: a record that an earlier version of it took does not get a second run.
      const taken = new Set(
        found.ids.length === 0
          ? []
          : (
              await tx
                .select({ recordId: automationRuns.recordId })
                .from(automationRuns)
                .where(and(eq(automationRuns.workspaceId, workspaceId), eq(automationRuns.ruleId, ruleId), eq(automationRuns.schedulePeriod, period), inArray(automationRuns.recordId, found.ids)))
            ).map((run) => run.recordId),
      );
      const fresh = found.ids.filter((id) => !taken.has(id));
      if (fresh.length > 0) {
        await tx
          .insert(automationRuns)
          .values(
            fresh.map((recordId) => ({
              workspaceId,
              ruleId,
              ruleVersion: mark.ruleVersion,
              triggerKind: schedule.kind,
              schedulePeriod: period,
              entity: schedule.record,
              recordId,
              createdAt: sql`statement_timestamp()`,
            })),
          )
          .onConflictDoNothing();
      }
      await tx
        .update(marks)
        .set(found.next ? { period, cursor: found.next } : { period: null, cursor: null, nextAt: instantOf(sql`${period}::date + 1`, schedule.time, timezone) })
        .where(chosen);
      return true;
    });
  }

  /** Does open runs of schedules until none is left or the time is up. A run that breaks off waits for the next round. */
  private async perform(until: number): Promise<void> {
    const tried = new Set<string>();
    const locked = new Set<string>();
    while (Date.now() < until) {
      const open = await this.database.run({ systemJob: "automation-runs" }, async (tx) => {
        const { rows } = await tx.execute<{ id: string; workspace_id: string }>(sql`
          select id, workspace_id from (
            select id, workspace_id, created_at, row_number() over (partition by workspace_id order by created_at, id) as turn
            from ${automationRuns} where status in ('QUEUED', 'RUNNING') and schedule_period is not null
              and not (id = any(${`{${[...tried].join(",")}}`}::uuid[])) and not (workspace_id = any(${`{${[...locked].join(",")}}`}::uuid[]))
          ) waiting where turn <= ${TURN} order by created_at, id limit ${MARKS}`);
        return rows;
      });
      if (open.length === 0) return;
      for (const workspaceId of await this.entitlements.heldAmong(open.map((run) => run.workspace_id), "automation")) locked.add(workspaceId);
      for (const run of open) {
        if (Date.now() >= until) return;
        if (locked.has(run.workspace_id)) continue;
        try {
          await this.executor.execute(run.workspace_id, run.id);
        } catch (error) {
          tried.add(run.id);
          log.warn("A scheduled automation run broke off.", { workspaceId: run.workspace_id, errorCode: failureCode(error) });
        }
      }
    }
  }
}

/**
 * Sets when the rule's version is due next, or takes the mark away when it waits for events. A time that has already
 * passed today counts from tomorrow, so activating or saving a rule never starts it at once.
 */
export async function setSchedule(tx: Transaction, workspaceId: string, ruleId: string, ruleVersion: number, trigger: Record<string, unknown> & { kind: string }): Promise<void> {
  const schedule = scheduleOf(trigger);
  if (!schedule) {
    await tx.delete(marks).where(and(eq(marks.workspaceId, workspaceId), eq(marks.ruleId, ruleId)));
    return;
  }
  const { timezone } = await workspaceSettings(tx, workspaceId);
  const last = await latestDay(tx, schedule.time, timezone);
  const next = { ruleVersion, nextAt: instantOf(sql`${last}::date + 1`, schedule.time, timezone), period: null, cursor: null };
  await tx.insert(marks).values({ workspaceId, ruleId, ...next }).onConflictDoUpdate({ target: [marks.workspaceId, marks.ruleId], set: next });
}

/** The time of day on that date in the time zone; one that a clock change skips is taken an hour later. */
const instantOf = (day: SQL, time: string, timeZone: string) => sql`((${day}) + ${time}::time) at time zone ${timeZone}::text`;

/** The last date on which the time of day has passed in the time zone: today or yesterday. */
async function latestDay(tx: Transaction, time: string, timeZone: string): Promise<string> {
  const today = sql`(statement_timestamp() at time zone ${timeZone}::text)::date`;
  const { rows } = await tx.execute<{ day: string }>(
    sql`select to_char(case when ${instantOf(today, time, timeZone)} <= statement_timestamp() then ${today} else ${today} - 1 end, 'YYYY-MM-DD') as day`,
  );
  const [row] = rows;
  if (!row) throw new Error("Select returned no row.");
  return row.day;
}

/** The trigger's date as a test for one day, or null when the record has no such date. A daily trigger has none to miss. */
export function dateFieldOf(schedule: ScheduleTrigger, fields: readonly QueryField[]): "every" | "taskDue" | QueryField | null {
  if (schedule.kind === "daily") return "every";
  if (schedule.field === "taskDue") return "taskDue";
  return fields.find((field) => field.key === schedule.field && field.type === "date") ?? null;
}

/** The target narrowed to the records whose date is the trigger's number of days from this one. */
async function onDay(tx: Transaction, target: ConditionTarget, schedule: ScheduleTrigger, period: string): Promise<ConditionTarget> {
  const field = dateFieldOf(schedule, target.fields);
  if (field === null) throw new ConditionInvalid("trigger.field", "Choose a date of the record.");
  if (schedule.kind === "daily" || field === "every") return target;
  const { rows } = await tx.execute<{ day: string }>(sql`select to_char(${period}::date + ${schedule.when === "BEFORE" ? schedule.days : -schedule.days}::int, 'YYYY-MM-DD') as day`);
  const day = rows[0]?.day ?? period;
  const met = field === "taskDue" ? sql`${target.id} in ${recordsWithTaskDue(tx, target.workspaceId, entities[schedule.record].type, day, target.timeZone)}` : sql`${field.column} = ${day}::date`;
  return { ...target, mandatory: sql`(${target.mandatory}) and ${met}` };
}
