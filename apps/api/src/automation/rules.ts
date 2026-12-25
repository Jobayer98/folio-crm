import { HttpException, Inject, Injectable } from "@nestjs/common";
import {
  BY_ROUTING,
  automationLimits,
  checkRuleCondition,
  checkSteps,
  checkTrigger,
  scheduleOf,
  type AutomationRuleStatus,
  type Problems,
  type RuleContent,
  type RuleEntity,
  type RuleStep,
} from "@folio/contracts/automation";
import { automationRules, automationRuleVersions, automationRuns } from "@folio/database/schema/automation";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { assertOption, assertTags, customFieldSet, writeCustomValues } from "../customization/public.js";
import { Database, Entitlements, WorkRefused, apiError, describeFields, failureCode, notFound, type Transaction } from "../platform/public.js";
import {
  MemberDirectory,
  activeMembershipIds,
  assertGrantableCeiling,
  can,
  isAdministrator,
  memberActor,
  permissions,
  resolveActor,
  type ActorContext,
  type Permission,
} from "../tenancy/public.js";
import { fieldPatch } from "./actions.js";
import { entities } from "./entities.js";
import { RULE_ENTITY } from "./pausing.js";
import { dateFieldOf, setSchedule } from "./schedules.js";

type RuleRow = typeof automationRules.$inferSelect;
type VersionRow = typeof automationRuleVersions.$inferSelect;
export interface RuleDraft {
  trigger?: unknown;
  condition?: unknown;
  steps?: unknown;
  ceiling: string[];
}

const now = sql`statement_timestamp()`;
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This rule changed since you loaded it. Reload and try again.");
const disabled = () => apiError(409, "RULE_DISABLED", "This rule is disabled. Copy it to use it again.");
const ruleInvalid = (problems: Problems) => {
  const [path = "trigger", message = "Check the rule."] = Object.entries(problems)[0] ?? [];
  const step = /^steps\[(\d+)\]/.exec(path);
  return apiError(400, "RULE_INVALID", `${step ? `Step ${Number(step[1]) + 1}: ` : ""}${message}`, problems);
};

/**
 * Automation rules (BR-AUT-001, BR-AUT-007): every save is a new version that never changes, by the Owner or Admin who
 * then answers for it. A rule acts within the permissions that version gives it.
 */
@Injectable()
export class AutomationRules {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  /** Rules by name; disabled ones only when asked for. */
  async list(actor: ActorContext, status?: AutomationRuleStatus) {
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      this.load(tx, actor.workspaceId, status ? eq(automationRules.status, status) : ne(automationRules.status, "DISABLED")),
    );
    return this.views(actor, rows);
  }

  async get(actor: ActorContext, ruleId: string) {
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) => this.load(tx, actor.workspaceId, eq(automationRules.id, ruleId)));
    const [view] = await this.views(actor, rows);
    if (!view) throw notFound();
    return view;
  }

  /** A draft. 409 `RULE_LIMIT` when the workspace has as many rules as it may; disabled ones do not count. */
  async create(actor: ActorContext, name: string, draft: RuleDraft) {
    const id = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await author(tx, actor);
      const content = await checked(tx, caller, draft);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`automation:rules:${caller.workspaceId}`}, 0))`);
      const [counted] = await tx
        .select({ rules: sql<number>`count(*)::int` })
        .from(automationRules)
        .where(and(eq(automationRules.workspaceId, caller.workspaceId), ne(automationRules.status, "DISABLED")));
      if ((counted?.rules ?? 0) >= automationLimits.rules) {
        throw apiError(409, "RULE_LIMIT", `A workspace can have ${automationLimits.rules} rules. Disable one you no longer need.`);
      }
      const [rule] = await tx
        .insert(automationRules)
        .values({ workspaceId: caller.workspaceId, name, triggerKind: content.trigger.kind, authorMembershipId: caller.membershipId })
        .returning();
      if (!rule) throw new Error("Insert returned no row.");
      await this.addVersion(tx, caller, rule.id, 1, content);
      await audit(tx, caller, rule, "automation-rule.created", { name, version: 1, trigger: content.trigger.kind, steps: content.steps.length, ceiling: content.ceiling });
      return rule.id;
    });
    return this.get(actor, id);
  }

  /** The next version, by the caller, who becomes the rule's author. An active rule goes on with it. */
  async save(actor: ActorContext, ruleId: string, expectedVersion: number, name: string | undefined, draft: RuleDraft) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await author(tx, actor);
      const rule = await lock(tx, caller.workspaceId, ruleId, expectedVersion);
      if (rule.status === "DISABLED") throw disabled();
      const content = await checked(tx, caller, draft);
      const version = rule.currentVersion + 1;
      await this.addVersion(tx, caller, rule.id, version, content);
      await update(tx, rule, { name: name ?? rule.name, currentVersion: version, triggerKind: content.trigger.kind, authorMembershipId: caller.membershipId });
      if (rule.status === "ACTIVE") await setSchedule(tx, rule.workspaceId, rule.id, version, content.trigger);
      await audit(tx, caller, rule, "automation-rule.saved", {
        ...(name !== undefined && name !== rule.name ? { name: { old: rule.name, new: name } } : {}),
        version,
        trigger: content.trigger.kind,
        steps: content.steps.length,
        ceiling: content.ceiling,
      });
      if (rule.authorMembershipId !== caller.membershipId) {
        await audit(tx, caller, rule, "automation-rule.author-changed", { authorMembershipId: { old: rule.authorMembershipId, new: caller.membershipId } });
      }
    });
    return this.get(actor, ruleId);
  }

  /**
   * Starts a rule after checking it again: a field, an option or its author may be gone since it was saved. 402 when the
   * plan has no room for another active rule.
   */
  async activate(actor: ActorContext, ruleId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await author(tx, actor);
      const rule = await lock(tx, caller.workspaceId, ruleId, expectedVersion);
      if (rule.status === "DISABLED") throw disabled();
      if (rule.status === "ACTIVE") return;
      const [version] = await tx
        .select()
        .from(automationRuleVersions)
        .where(and(eq(automationRuleVersions.workspaceId, rule.workspaceId), eq(automationRuleVersions.ruleId, rule.id), eq(automationRuleVersions.version, rule.currentVersion)));
      const owner = await memberActor(tx, caller, rule.authorMembershipId);
      if (!version || !owner || !isAdministrator(owner)) {
        throw apiError(409, "AUTHOR_INACTIVE", "This rule's author is no longer an Owner or Admin. Save the rule to take it over, then activate it.");
      }
      const { trigger } = await checked(tx, owner, version);
      await this.entitlements.check(tx, rule.workspaceId, "automation_rules", () => activeRuleCount(tx, rule.workspaceId));
      await setSchedule(tx, rule.workspaceId, rule.id, rule.currentVersion, trigger);
      await update(tx, rule, { status: "ACTIVE", pauseReason: null });
      await audit(tx, caller, rule, "automation-rule.activated", { name: rule.name, version: rule.currentVersion });
    });
    return this.get(actor, ruleId);
  }

  async pause(actor: ActorContext, ruleId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await author(tx, actor);
      const rule = await lock(tx, caller.workspaceId, ruleId, expectedVersion);
      if (rule.status !== "ACTIVE") throw apiError(409, "RULE_NOT_ACTIVE", "Only an active rule can be paused.");
      await update(tx, rule, { status: "PAUSED", pauseReason: "MEMBER" });
      await audit(tx, caller, rule, "automation-rule.paused", { name: rule.name, reason: "MEMBER" });
    });
    return this.get(actor, ruleId);
  }

  /** Ends a rule for good. It stays readable with its runs; a run that is under way stops at its next step. */
  async disable(actor: ActorContext, ruleId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await author(tx, actor);
      const rule = await lock(tx, caller.workspaceId, ruleId, expectedVersion);
      if (rule.status === "DISABLED") return;
      await update(tx, rule, { status: "DISABLED", pauseReason: null });
      await audit(tx, caller, rule, "automation-rule.disabled", { name: rule.name });
    });
    return this.get(actor, ruleId);
  }

  private async addVersion(tx: Transaction, caller: ActorContext, ruleId: string, version: number, content: RuleContent & { ceiling: Permission[] }) {
    await tx.insert(automationRuleVersions).values({
      workspaceId: caller.workspaceId,
      ruleId,
      version,
      trigger: content.trigger,
      condition: content.condition as Record<string, unknown> | null,
      steps: content.steps,
      ceiling: content.ceiling,
      // Only Owners and Admins write rules, and they see the whole workspace.
      visibilityAll: isAdministrator(caller),
      createdByMembershipId: caller.membershipId,
    });
  }

  private load(tx: Transaction, workspaceId: string, where: ReturnType<typeof eq>) {
    const lastDay = and(
      eq(automationRuns.workspaceId, automationRules.workspaceId),
      eq(automationRuns.ruleId, automationRules.id),
      sql`${automationRuns.createdAt} > now() - interval '24 hours'`,
    );
    return tx
      .select({
        rule: automationRules,
        content: automationRuleVersions,
        runs: sql<number>`(select count(*)::int from ${automationRuns} where ${lastDay})`,
        failures: sql<number>`(select count(*)::int from ${automationRuns} where ${lastDay} and ${automationRuns.status} = 'FAILED')`,
      })
      .from(automationRules)
      .innerJoin(
        automationRuleVersions,
        and(
          eq(automationRuleVersions.workspaceId, automationRules.workspaceId),
          eq(automationRuleVersions.ruleId, automationRules.id),
          eq(automationRuleVersions.version, automationRules.currentVersion),
        ),
      )
      .where(and(eq(automationRules.workspaceId, workspaceId), where))
      .orderBy(asc(sql`lower(${automationRules.name})`), asc(automationRules.id));
  }

  private async views(actor: ActorContext, rows: ReadonlyArray<{ rule: RuleRow; content: VersionRow; runs: number; failures: number }>) {
    const authors = await this.members.describeMembers(actor, rows.map((row) => row.rule.authorMembershipId));
    return rows.map(({ rule, content, runs, failures }) => ({
      id: rule.id,
      name: rule.name,
      status: rule.status,
      pauseReason: rule.pauseReason,
      currentVersion: rule.currentVersion,
      trigger: content.trigger,
      condition: content.condition,
      steps: content.steps,
      ceiling: content.ceiling,
      authorMembershipId: rule.authorMembershipId,
      authorName: authors.get(rule.authorMembershipId)?.name ?? "Unknown member",
      runsLastDay: runs,
      failuresLastDay: failures,
      createdAt: rule.createdAt.toISOString(),
      updatedAt: rule.updatedAt.toISOString(),
      version: rule.version,
    }));
  }
}

/** The caller as they are now: an Owner or Admin who may manage rules. */
export async function author(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
  const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  if (!can(caller, "automation.manage") || !isAdministrator(caller)) throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
  return caller;
}

async function lock(tx: Transaction, workspaceId: string, ruleId: string, expectedVersion: number): Promise<RuleRow> {
  const [rule] = await tx.select().from(automationRules).where(and(eq(automationRules.workspaceId, workspaceId), eq(automationRules.id, ruleId))).for("update");
  if (!rule) throw notFound();
  if (rule.version !== expectedVersion) throw versionConflict();
  return rule;
}

const update = (tx: Transaction, rule: RuleRow, change: Partial<RuleRow>) =>
  tx
    .update(automationRules)
    .set({ ...change, version: rule.version + 1, updatedAt: now })
    .where(and(eq(automationRules.workspaceId, rule.workspaceId), eq(automationRules.id, rule.id)));

const audit = (tx: Transaction, caller: ActorContext, rule: RuleRow, action: string, changes: Record<string, unknown>) =>
  append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, { action, entityType: RULE_ENTITY, entityId: rule.id, changes });

/**
 * The draft as it will be stored, or 400 `RULE_INVALID` naming every wrong path (BR-AUT-002 to BR-AUT-005). `caller` is
 * the author: the permissions given are among theirs. A step may ask for more than the rule was given; it then fails
 * when it runs.
 */
export async function checked(tx: Transaction, caller: ActorContext, draft: RuleDraft): Promise<RuleContent & { ceiling: Permission[] }> {
  const started = checkTrigger(draft.trigger);
  if ("problems" in started) throw ruleInvalid(started.problems);
  const { trigger, entity } = started;
  const access = entities[entity];
  const steps = checkSteps(draft.steps, entity);
  const { fields } = await access.target(tx, caller);
  const condition = checkRuleCondition(draft.condition, describeFields(fields));
  const schedule = scheduleOf(trigger);
  const problems: Problems = {
    ...(schedule && !dateFieldOf(schedule, fields) ? { "trigger.field": "Choose a date of the record." } : {}),
    ...("problems" in condition ? condition.problems : {}),
    ...("problems" in steps ? steps.problems : await missing(tx, caller.workspaceId, entity, steps.steps)),
  };
  const ceiling = [...new Set(draft.ceiling)].sort();
  if (ceiling.some((one) => !permissions.includes(one as Permission))) problems.ceiling = "Choose permissions from the list.";
  else if (!ceiling.includes(access.read)) problems.ceiling = `The rule must be allowed to see the records it works on (${access.read}).`;
  if (Object.keys(problems).length > 0 || "problems" in condition || "problems" in steps) throw ruleInvalid(problems);
  assertGrantableCeiling(caller, ceiling as Permission[], "WORKSPACE");
  return { trigger, condition: condition.condition, steps: steps.steps, ceiling: ceiling as Permission[] };
}

/** What the steps name that is not there to be used: members, tags, fields and their values. */
async function missing(tx: Transaction, workspaceId: string, entity: RuleEntity, steps: readonly RuleStep[]): Promise<Problems> {
  const problems: Problems = {};
  const named = steps.flatMap((step, index): Array<[string, string]> => {
    if (step.action === "assign-owner") return step.membershipId === BY_ROUTING ? [] : [[`steps[${index}].membershipId`, step.membershipId]];
    if (step.action === "create-task" && step.assignee.type === "member") return [[`steps[${index}].assignee`, step.assignee.membershipId]];
    if (step.action === "notify" && step.recipients.type === "members") return step.recipients.members.map((id) => [`steps[${index}].recipients`, id]);
    return [];
  });
  const active = await activeMembershipIds(tx, workspaceId, [...new Set(named.map(([, id]) => id))]);
  for (const [path, id] of named) if (!active.has(id)) problems[path] = "Choose an active member of this workspace.";
  for (const [index, step] of steps.entries()) {
    // Taking off a tag that was archived since is still useful.
    if (step.action === "add-tag") {
      const refused = await refusalOf(() => assertTags(tx, workspaceId, [step.tagId]));
      if (refused) problems[`steps[${index}].tagId`] = refused.message;
    }
    if (step.action === "set-field") {
      const refused = await refusalOf(async () => {
        const { customFields, lifecycleStage } = fieldPatch(step.field, step.value);
        if (customFields) await writeCustomValues(tx, workspaceId, await customFieldSet(tx, workspaceId, entity), customFields, { mode: "update", stored: {}, enforceRequired: false });
        else await assertOption(tx, workspaceId, "LIFECYCLE_STAGE", lifecycleStage, "value");
      });
      if (refused) problems[`steps[${index}].${/^CUSTOM_FIELD_/.test(refused.code) ? "field" : "value"}`] = refused.message;
    }
  }
  return problems;
}

/** Why an owner's check refuses a value, in its own words, or null when it accepts it. */
async function refusalOf(check: () => Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try {
    await check();
    return null;
  } catch (error) {
    if (error instanceof WorkRefused) return { code: failureCode(error), message: "Choose a value for this field." };
    if (!(error instanceof HttpException) || error.getStatus() !== 400) throw error;
    const { code, message, details } = (error.getResponse() as { error: { code: string; message: string; details?: Record<string, string> } }).error;
    return { code, message: Object.values(details ?? {})[0] ?? message };
  }
}

/** How many rules of the workspace are active. */
export const activeRuleCount = (tx: Transaction, workspaceId: string): Promise<number> =>
  tx.$count(automationRules, and(eq(automationRules.workspaceId, workspaceId), eq(automationRules.status, "ACTIVE")));
