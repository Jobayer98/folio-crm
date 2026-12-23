import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Automation-owned tables (MOD-AUT). Row-level security and the reduced grants on versions live in the migration.
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const ruleStatuses = ["DRAFT", "ACTIVE", "PAUSED", "DISABLED"] as const;
export type RuleStatus = (typeof ruleStatuses)[number];
/** Why a rule is paused: a member paused it, or it paused itself (BR-AUT-004, 007, 008). */
export const pauseReasons = ["MEMBER", "CONDITION_INVALID", "AUTHOR_INACTIVE", "RATE_EXCEEDED"] as const;
export type PauseReason = (typeof pauseReasons)[number];

/** A rule: its state, its author and which version runs. The content lives in the versions. */
export const automationRules = pgTable(
  "automation_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    status: text("status").$type<RuleStatus>().notNull().default("DRAFT"),
    pauseReason: text("pause_reason").$type<PauseReason>(),
    currentVersion: integer("current_version").notNull().default(1),
    // The current version's trigger, so an event finds its rules by index.
    triggerKind: text("trigger_kind").notNull(),
    authorMembershipId: uuid("author_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("automation_rules_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "automation_rules_author_fk",
      columns: [t.workspaceId, t.authorMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("automation_rules_name", sql`char_length(${t.name}) between 1 and 80 and ${t.name} !~ '[[:cntrl:]]'`),
    check("automation_rules_status", sql`${t.status} in ('DRAFT', 'ACTIVE', 'PAUSED', 'DISABLED')`),
    check("automation_rules_pause", sql`(${t.status} = 'PAUSED') = (${t.pauseReason} is not null) and ${t.pauseReason} in ('MEMBER', 'CONDITION_INVALID', 'AUTHOR_INACTIVE', 'RATE_EXCEEDED')`),
    check("automation_rules_versions", sql`${t.currentVersion} >= 1 and ${t.version} >= 1`),
    index("automation_rules_trigger").on(t.workspaceId, t.triggerKind).where(sql`${t.status} = 'ACTIVE'`),
    index("automation_rules_author").on(t.workspaceId, t.authorMembershipId),
  ],
);

/** What a rule does, as it was saved (BR-AUT-001). Never updated: a run finishes on the version it started with. */
export const automationRuleVersions = pgTable(
  "automation_rule_versions",
  {
    workspaceId: uuid("workspace_id").notNull(),
    ruleId: uuid("rule_id").notNull(),
    version: integer("version").notNull(),
    trigger: jsonb("trigger").$type<Record<string, unknown> & { kind: string }>().notNull(),
    /** A filter tree over the record's fields; null means every record. */
    condition: jsonb("condition").$type<Record<string, unknown>>(),
    steps: jsonb("steps").$type<Array<Record<string, unknown> & { action: string }>>().notNull(),
    ceiling: text("ceiling").array().notNull(),
    visibilityAll: boolean("visibility_all").notNull(),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.ruleId, t.version] }),
    foreignKey({
      name: "automation_rule_versions_rule_fk",
      columns: [t.workspaceId, t.ruleId],
      foreignColumns: [automationRules.workspaceId, automationRules.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "automation_rule_versions_author_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("automation_rule_versions_version", sql`${t.version} >= 1`),
    check("automation_rule_versions_trigger", sql`jsonb_typeof(${t.trigger}) = 'object' and octet_length(${t.trigger}::text) <= 4096`),
    // jsonb text has spaces the client's JSON lacks; the service enforces the exact 16 and 32 KiB.
    check("automation_rule_versions_condition", sql`jsonb_typeof(${t.condition}) = 'object' and octet_length(${t.condition}::text) <= 24576`),
    check(
      "automation_rule_versions_steps",
      sql`jsonb_typeof(${t.steps}) = 'array' and jsonb_array_length(${t.steps}) between 1 and 10 and octet_length(${t.steps}::text) <= 49152`,
    ),
  ],
);

export const runStatuses = ["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "SKIPPED", "SKIPPED_INVALID", "REFUSED"] as const;
export type RunStatus = (typeof runStatuses)[number];

/** One rule version applied to one record because of one event, or of one period of a schedule (BR-AUT-006). */
export const automationRuns = pgTable(
  "automation_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    ruleId: uuid("rule_id").notNull(),
    ruleVersion: integer("rule_version").notNull(),
    triggerKind: text("trigger_kind").notNull(),
    eventId: uuid("event_id"),
    schedulePeriod: text("schedule_period"),
    entity: text("entity").$type<"LEAD" | "CONTACT" | "COMPANY" | "DEAL">().notNull(),
    // No foreign key: the record belongs to another context.
    recordId: uuid("record_id").notNull(),
    status: text("status").$type<RunStatus>().notNull().default("QUEUED"),
    refusalCode: text("refusal_code"),
    depth: smallint("depth").notNull().default(0),
    originRunId: uuid("origin_run_id"),
    attempts: smallint("attempts").notNull().default(0),
    createdAt: instant("created_at").defaultNow().notNull(),
    // Set once the condition held; a run that continues or is retried does not ask again.
    startedAt: instant("started_at"),
    finishedAt: instant("finished_at"),
  },
  (t) => [
    unique("automation_runs_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "automation_runs_version_fk",
      columns: [t.workspaceId, t.ruleId, t.ruleVersion],
      foreignColumns: [automationRuleVersions.workspaceId, automationRuleVersions.ruleId, automationRuleVersions.version],
    }).onDelete("restrict"),
    check("automation_runs_cause", sql`num_nonnulls(${t.eventId}, ${t.schedulePeriod}) = 1`),
    check("automation_runs_entity", sql`${t.entity} in ('LEAD', 'CONTACT', 'COMPANY', 'DEAL')`),
    check("automation_runs_status", sql`${t.status} in ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'SKIPPED_INVALID', 'REFUSED')`),
    check("automation_runs_refusal", sql`(${t.status} = 'REFUSED') = (${t.refusalCode} is not null)`),
    check("automation_runs_finished", sql`(${t.status} in ('QUEUED', 'RUNNING')) = (${t.finishedAt} is null)`),
    check("automation_runs_counts", sql`${t.depth} >= 0 and ${t.attempts} >= 0`),
    // BR-AUT-002, 003: once per event, and once per record and period.
    uniqueIndex("automation_runs_event_once").on(t.workspaceId, t.ruleId, t.ruleVersion, t.eventId).where(sql`${t.eventId} is not null`),
    uniqueIndex("automation_runs_period_once").on(t.workspaceId, t.ruleId, t.ruleVersion, t.recordId, t.schedulePeriod).where(sql`${t.schedulePeriod} is not null`),
    index("automation_runs_history").on(t.workspaceId, t.createdAt.desc(), t.id.desc()),
    index("automation_runs_rule").on(t.workspaceId, t.ruleId, t.createdAt.desc(), t.id.desc()),
    // A record's runs, and the cooldown.
    index("automation_runs_record").on(t.workspaceId, t.recordId, t.createdAt.desc(), t.id.desc()),
    index("automation_runs_finished_at").on(t.finishedAt),
    index("automation_runs_open").on(t.createdAt).where(sql`${t.status} in ('QUEUED', 'RUNNING')`),
  ],
);

/**
 * When a rule on a schedule is due next (BR-AUT-003). While a day's records are being collected, `period` is that day
 * and `cursor` the place reached. A rule has one only while its current version starts on a schedule.
 */
export const automationScheduleMarks = pgTable(
  "automation_schedule_marks",
  {
    workspaceId: uuid("workspace_id").notNull(),
    ruleId: uuid("rule_id").notNull(),
    ruleVersion: integer("rule_version").notNull(),
    nextAt: instant("next_at").notNull(),
    period: text("period"),
    cursor: text("cursor"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.ruleId] }),
    foreignKey({
      name: "automation_schedule_marks_version_fk",
      columns: [t.workspaceId, t.ruleId, t.ruleVersion],
      foreignColumns: [automationRuleVersions.workspaceId, automationRuleVersions.ruleId, automationRuleVersions.version],
    }).onDelete("restrict"),
    check("automation_schedule_marks_period", sql`${t.period} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (${t.cursor} is null or ${t.period} is not null)`),
    index("automation_schedule_marks_due").on(t.nextAt),
  ],
);

/** What each step of a run came to. `id` names the step for a notification it sent. */
export const automationRunSteps = pgTable(
  "automation_run_steps",
  {
    workspaceId: uuid("workspace_id").notNull(),
    runId: uuid("run_id").notNull(),
    stepIndex: smallint("step_index").notNull(),
    id: uuid("id").defaultRandom().notNull(),
    action: text("action").notNull(),
    status: text("status").$type<"SUCCEEDED" | "FAILED" | "NO_CHANGE">().notNull(),
    code: text("code"),
    // The task, note or member the step was about, when it is not the run's record.
    targetId: uuid("target_id"),
    at: instant("at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.runId, t.stepIndex] }),
    unique("automation_run_steps_id").on(t.workspaceId, t.id),
    foreignKey({
      name: "automation_run_steps_run_fk",
      columns: [t.workspaceId, t.runId],
      foreignColumns: [automationRuns.workspaceId, automationRuns.id],
    }).onDelete("cascade"),
    check("automation_run_steps_index", sql`${t.stepIndex} between 0 and 9`),
    check("automation_run_steps_status", sql`${t.status} in ('SUCCEEDED', 'FAILED', 'NO_CHANGE')`),
    check("automation_run_steps_code", sql`(${t.status} = 'FAILED') = (${t.code} is not null) and char_length(${t.code}) between 1 and 64`),
  ],
);

export const routingStrategies = ["FIXED", "ROUND_ROBIN", "FEWEST_OPEN"] as const;
export type RoutingStrategy = (typeof routingStrategies)[number];

/**
 * The workspace's lead routing as one list: its version, and who gets a lead that no rule can place (null: nobody). The
 * row is locked while the list is replaced, and shared while a lead is routed by it.
 */
export const routingSettings = pgTable(
  "routing_settings",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    fallbackMembershipId: uuid("fallback_membership_id"),
    version: integer("version").notNull().default(1),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: "routing_settings_fallback_fk",
      columns: [t.workspaceId, t.fallbackMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("routing_settings_version", sql`${t.version} >= 1`),
  ],
);

/** A lead routing rule (BR-AUT-012). `position` orders the list; the first rule that can place a lead decides. */
export const routingRules = pgTable(
  "routing_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    position: smallint("position").notNull(),
    name: text("name").notNull(),
    /** A filter tree over the lead's fields; null means every lead. */
    condition: jsonb("condition").$type<Record<string, unknown>>(),
    strategy: text("strategy").$type<RoutingStrategy>().notNull(),
    // Members in turn order, or a team. No foreign keys: a member may leave and a team may be deleted, and the rule
    // then has fewer people, or none.
    memberIds: uuid("member_ids").array().notNull().default(sql`'{}'::uuid[]`),
    teamId: uuid("team_id"),
    fallbackMembershipId: uuid("fallback_membership_id"),
    active: boolean("active").notNull().default(true),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("routing_rules_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "routing_rules_fallback_fk",
      columns: [t.workspaceId, t.fallbackMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "routing_rules_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("routing_rules_position", sql`${t.position} between 1 and 50`),
    check("routing_rules_name", sql`char_length(${t.name}) between 1 and 80 and ${t.name} !~ '[[:cntrl:]]'`),
    check("routing_rules_condition", sql`jsonb_typeof(${t.condition}) = 'object' and octet_length(${t.condition}::text) <= 24576`),
    check("routing_rules_strategy", sql`${t.strategy} in ('FIXED', 'ROUND_ROBIN', 'FEWEST_OPEN')`),
    check(
      "routing_rules_people",
      sql`cardinality(${t.memberIds}) <= 100 and case when ${t.strategy} = 'FIXED' then cardinality(${t.memberIds}) = 1 and ${t.teamId} is null else (cardinality(${t.memberIds}) > 0) <> (${t.teamId} is not null) end`,
    ),
    index("routing_rules_order").on(t.workspaceId, t.position),
  ],
);

/** Who a rule chose last. The row is locked during a choice, so that leads arriving together take turns. */
export const routingStates = pgTable(
  "routing_states",
  {
    workspaceId: uuid("workspace_id").notNull(),
    routingRuleId: uuid("routing_rule_id").notNull(),
    lastMembershipId: uuid("last_membership_id"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.routingRuleId] }),
    foreignKey({
      name: "routing_states_rule_fk",
      columns: [t.workspaceId, t.routingRuleId],
      foreignColumns: [routingRules.workspaceId, routingRules.id],
    }).onDelete("cascade"),
  ],
);
