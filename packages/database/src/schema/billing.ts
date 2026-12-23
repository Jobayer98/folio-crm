import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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

/** What Folio sells (BR-BIL-001). Rows come from the plan file and are never edited or deleted by the application. */
export const billingPlans = pgTable(
  "billing_plans",
  {
    code: text("code").primaryKey(),
    name: text("name").notNull(),
    interval: text("interval").$type<PlanInterval>().notNull(),
    // For one seat and one interval.
    priceMinor: integer("price_minor").notNull(),
    currency: text("currency").notNull(),
    entitlements: jsonb("entitlements").$type<PlanEntitlements>().notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    /** An example, not an offer: nobody may be charged for it. */
    sample: boolean("sample").notNull(),
    /** Offered to choose. A plan no longer offered goes on for the workspaces that have it. */
    active: boolean("active").notNull().default(true),
    /** The payment provider's price for it; without one it cannot be bought. */
    providerPriceId: text("provider_price_id"),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    check("billing_plans_code", sql`${t.code} ~ '^[a-z][a-z0-9-]{0,39}$'`),
    check("billing_plans_name", sql`char_length(${t.name}) between 1 and 60 and ${t.name} !~ '[[:cntrl:]]'`),
    check("billing_plans_interval", sql`${t.interval} in ('MONTH', 'YEAR')`),
    check("billing_plans_price", sql`${t.priceMinor} >= 0 and ${t.currency} ~ '^[A-Z]{3}$'`),
    check("billing_plans_entitlements", sql`jsonb_typeof(${t.entitlements}) = 'object'`),
    check("billing_plans_default", sql`${t.active} or not ${t.isDefault}`),
    check("billing_plans_provider_price", sql`${t.providerPriceId} ~ '^[A-Za-z0-9_]{1,100}$'`),
    uniqueIndex("billing_plans_provider_price_key").on(t.providerPriceId),
    uniqueIndex("billing_plans_one_default").on(t.isDefault).where(sql`${t.isDefault}`),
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
    state: text("state").$type<SubscriptionState>().notNull(),
    // Seats paid for; never more than the plan allows.
    seats: integer("seats").notNull(),
    trialEndsAt: instant("trial_ends_at"),
    periodEndsAt: instant("period_ends_at"),
    graceEndsAt: instant("grace_ends_at"),
    // The plan whose longer run history still applies for a while after a change (BR-BIL-011).
    previousPlanCode: text("previous_plan_code").references(() => billingPlans.code, { onDelete: "restrict" }),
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
    check("subscriptions_previous", sql`(${t.previousPlanCode} is null) = (${t.planChangedAt} is null)`),
    check("subscriptions_seats", sql`${t.seats} >= 1`),
    check("subscriptions_version", sql`${t.version} >= 1`),
    index("subscriptions_plan").on(t.planCode),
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
