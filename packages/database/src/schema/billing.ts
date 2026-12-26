import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./tenancy.js";

// Billing-owned tables (MOD-BIL). Row-level security, and the read-only grant on the plans, live in the migration.
const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Everything a plan can limit (BR-BIL-002). A plan that does not name one does not include it. */
export const entitlementKeys = [
  "seats",
  "storage_bytes",
  "campaign_emails_month",
  "whatsapp_conversations_month",
  "ai_credits_month",
  "sites",
  "automation_rules",
  "automation_runs_hour",
  "automation_history_days",
  "api_keys",
] as const;
export type PlanEntitlements = Partial<Record<(typeof entitlementKeys)[number], number>>;

export const planIntervals = ["MONTH", "YEAR"] as const;
export type PlanInterval = (typeof planIntervals)[number];

export const subscriptionStates = ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "LOCKED"] as const;
export type SubscriptionState = (typeof subscriptionStates)[number];

/** The parts of Folio a plan can include (BR-OPS-030). What each one needs, and whether it can be sold, is Billing's to say. */
export const planModules = [
  "contacts",
  "leads",
  "deals",
  "activities",
  "reports",
  "customization",
  "imports",
  "files",
  "conversations",
  "lead_capture",
  "automation",
  "sales_operations",
  "api",
  "calendar",
  "marketing",
  "whatsapp",
  "support",
  "assistant",
  "sites",
] as const;
export type PlanModule = (typeof planModules)[number];

export const planVersionStates = ["DRAFT", "PUBLISHED", "SUPERSEDED"] as const;
export type PlanVersionState = (typeof planVersionStates)[number];

/**
 * What Folio sells, under a code that never changes. What it costs and includes is in its versions. The console's role
 * and the plan command write it; the CRM only reads.
 */
export const billingPlans = pgTable(
  "billing_plans",
  {
    code: text("code").primaryKey(),
    /** As in the published version, or in the draft of a plan that was never published. */
    name: text("name").notNull(),
    /** The same for every version. */
    currency: text("currency").notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    /** Offered to choose. A plan no longer offered goes on for the workspaces that have it. */
    active: boolean("active").notNull().default(true),
    /** Goes up with every change to the plan or to one of its versions. */
    version: integer("version").notNull().default(1),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    // What a plan was before it had versions. Nothing reads or writes these any more.
    interval: text("interval").$type<PlanInterval>(),
    priceMinor: integer("price_minor"),
    entitlements: jsonb("entitlements").$type<PlanEntitlements>(),
    sample: boolean("sample"),
    providerPriceId: text("provider_price_id"),
  },
  (t) => [
    check("billing_plans_code", sql`${t.code} ~ '^[a-z][a-z0-9-]{0,39}$'`),
    check("billing_plans_name", sql`char_length(${t.name}) between 1 and 60 and ${t.name} !~ '[[:cntrl:]]'`),
    check("billing_plans_interval", sql`${t.interval} in ('MONTH', 'YEAR')`),
    check("billing_plans_price", sql`${t.priceMinor} >= 0 and ${t.currency} ~ '^[A-Z]{3}$'`),
    check("billing_plans_entitlements", sql`jsonb_typeof(${t.entitlements}) = 'object'`),
    check("billing_plans_default", sql`${t.active} or not ${t.isDefault}`),
    check("billing_plans_provider_price", sql`${t.providerPriceId} ~ '^[A-Za-z0-9_]{1,100}$'`),
    check("billing_plans_version", sql`${t.version} >= 1`),
    uniqueIndex("billing_plans_provider_price_key").on(t.providerPriceId),
    uniqueIndex("billing_plans_one_default").on(t.isDefault).where(sql`${t.isDefault}`),
  ],
);

/**
 * One version of a plan (BR-OPS-019). Once published, a trigger in the migration keeps it as it is: only the state may
 * go on to `SUPERSEDED`, and the provider's IDs of its prices may be filled in.
 */
export const billingPlanVersions = pgTable(
  "billing_plan_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    planCode: text("plan_code")
      .notNull()
      .references(() => billingPlans.code, { onDelete: "restrict" }),
    number: integer("number").notNull(),
    state: text("state").$type<PlanVersionState>().notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** What changes with it and why. For operators only. */
    note: text("note").notNull().default(""),
    // For one seat. Null: not sold that way.
    monthlyMinor: integer("monthly_minor"),
    yearlyMinor: integer("yearly_minor"),
    /** Null: as long as the server's setting says. */
    trialDays: integer("trial_days"),
    modules: text("modules").array().$type<PlanModule[]>().notNull(),
    entitlements: jsonb("entitlements").$type<PlanEntitlements>().notNull(),
    /** An example, not an offer: nobody may be charged for it. */
    sample: boolean("sample").notNull().default(false),
    // The payment provider's prices; without one that interval cannot be bought.
    monthlyPriceId: text("monthly_price_id"),
    yearlyPriceId: text("yearly_price_id"),
    /** Whether those prices are for real money. Null when they came from the plan file, which does not say. */
    pricesLive: boolean("prices_live"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    publishedAt: instant("published_at"),
    /** The operator, without a foreign key, because Billing does not know the console. Null when the plan file did it. */
    publishedBy: uuid("published_by"),
  },
  (t) => [
    unique("billing_plan_versions_of_plan").on(t.planCode, t.id),
    uniqueIndex("billing_plan_versions_number_key").on(t.planCode, t.number),
    uniqueIndex("billing_plan_versions_one_draft").on(t.planCode).where(sql`${t.state} = 'DRAFT'`),
    uniqueIndex("billing_plan_versions_one_published").on(t.planCode).where(sql`${t.state} = 'PUBLISHED'`),
    index("billing_plan_versions_monthly_price").on(t.monthlyPriceId),
    index("billing_plan_versions_yearly_price").on(t.yearlyPriceId),
    check("billing_plan_versions_number", sql`${t.number} >= 1`),
    check("billing_plan_versions_state", sql`${t.state} in ('DRAFT', 'PUBLISHED', 'SUPERSEDED')`),
    check("billing_plan_versions_published", sql`(${t.state} = 'DRAFT') = (${t.publishedAt} is null)`),
    check("billing_plan_versions_name", sql`char_length(${t.name}) between 1 and 60 and ${t.name} !~ '[[:cntrl:]]'`),
    check("billing_plan_versions_texts", sql`char_length(${t.description}) <= 160 and char_length(${t.note}) <= 120`),
    check("billing_plan_versions_prices", sql`${t.monthlyMinor} >= 0 and ${t.yearlyMinor} >= 0`),
    check("billing_plan_versions_sold", sql`${t.state} = 'DRAFT' or ${t.monthlyMinor} is not null or ${t.yearlyMinor} is not null`),
    check("billing_plan_versions_trial", sql`${t.trialDays} between 0 and 90`),
    check("billing_plan_versions_entitlements", sql`jsonb_typeof(${t.entitlements}) = 'object'`),
    check("billing_plan_versions_provider_prices", sql`${t.monthlyPriceId} ~ '^[A-Za-z0-9_]{1,100}$' and ${t.yearlyPriceId} ~ '^[A-Za-z0-9_]{1,100}$'`),
  ],
);

/** What a workspace has and whether it is paid (BR-BIL-003). One per workspace. */
export const subscriptions = pgTable(
  "subscriptions",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    planCode: text("plan_code")
      .notNull()
      .references(() => billingPlans.code, { onDelete: "restrict" }),
    // Stays when the plan gets a newer version, until someone changes the plan (BR-OPS-019).
    planVersionId: uuid("plan_version_id").notNull(),
    interval: text("interval").$type<PlanInterval>().notNull(),
    state: text("state").$type<SubscriptionState>().notNull(),
    // Seats paid for; never more than the plan allows.
    seats: integer("seats").notNull(),
    trialEndsAt: instant("trial_ends_at"),
    periodEndsAt: instant("period_ends_at"),
    graceEndsAt: instant("grace_ends_at"),
    // The plan whose longer run history still applies for a while after a change (BR-BIL-011).
    previousPlanCode: text("previous_plan_code").references(() => billingPlans.code, { onDelete: "restrict" }),
    previousPlanVersionId: uuid("previous_plan_version_id").references(() => billingPlanVersions.id, { onDelete: "restrict" }),
    planChangedAt: instant("plan_changed_at"),
    // The deadline that Owners were last told about, so that each one is announced once (BR-BIL-010).
    trialNoticedFor: instant("trial_noticed_for"),
    lockNoticedFor: instant("lock_noticed_for"),
    // The payment provider's names for the payer and for what it charges. Nothing else about them is kept.
    providerCustomerId: text("provider_customer_id"),
    providerSubscriptionId: text("provider_subscription_id"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    check("subscriptions_state", sql`${t.state} in ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELING', 'LOCKED')`),
    check(
      "subscriptions_dates",
      sql`(${t.state} <> 'TRIALING' or ${t.trialEndsAt} is not null) and (${t.state} <> 'PAST_DUE' or ${t.graceEndsAt} is not null) and (${t.state} <> 'CANCELING' or ${t.periodEndsAt} is not null)`,
    ),
    check("subscriptions_previous", sql`(${t.previousPlanCode} is null) = (${t.planChangedAt} is null) and (${t.previousPlanCode} is null) = (${t.previousPlanVersionId} is null)`),
    check("subscriptions_interval", sql`${t.interval} in ('MONTH', 'YEAR')`),
    foreignKey({ name: "subscriptions_plan_version", columns: [t.planCode, t.planVersionId], foreignColumns: [billingPlanVersions.planCode, billingPlanVersions.id] }).onDelete("restrict"),
    check("subscriptions_seats", sql`${t.seats} >= 1`),
    check("subscriptions_version", sql`${t.version} >= 1`),
    index("subscriptions_plan").on(t.planCode, t.planVersionId),
    check("subscriptions_provider", sql`${t.providerCustomerId} ~ '^[A-Za-z0-9_]{1,100}$' and ${t.providerSubscriptionId} ~ '^[A-Za-z0-9_]{1,100}$' and (${t.providerSubscriptionId} is null or ${t.providerCustomerId} is not null)`),
    uniqueIndex("subscriptions_provider_customer").on(t.providerCustomerId),
  ],
);

/** What a workspace used in a calendar month in UTC (BR-BIL-006). */
export const usageMeters = pgTable(
  "usage_meters",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    key: text("key").notNull(),
    period: text("period").notNull(),
    used: bigint("used", { mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.key, t.period] }),
    check("usage_meters_key", sql`${t.key} in ('campaign_emails_month', 'whatsapp_conversations_month', 'ai_credits_month')`),
    check("usage_meters_period", sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("usage_meters_used", sql`${t.used} >= 0`),
  ],
);

/** What the payment provider reported, once per event. An event waits until the provider was asked what is true now. */
export const billingEvents = pgTable(
  "billing_events",
  {
    providerEventId: text("provider_event_id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    type: text("type").notNull(),
    receivedAt: instant("received_at").defaultNow().notNull(),
    appliedAt: instant("applied_at"),
  },
  (t) => [
    check("billing_events_id", sql`char_length(${t.providerEventId}) between 1 and 200`),
    check("billing_events_type", sql`${t.type} ~ '^[a-z_.]{1,100}$'`),
    index("billing_events_workspace").on(t.workspaceId),
    index("billing_events_waiting").on(t.workspaceId).where(sql`${t.appliedAt} is null`),
  ],
);
