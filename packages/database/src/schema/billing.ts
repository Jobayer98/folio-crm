import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { type ModuleKey, moduleKeys } from "./platform.js";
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

export const subscriptionStates = ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "PAUSED", "LOCKED"] as const;
export type SubscriptionState = (typeof subscriptionStates)[number];

/** The parts of Folio a plan can include. */
export const planModules = moduleKeys;
export type PlanModule = ModuleKey;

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

/** What an add-on can raise: everything that counts something. */
export const addonEntitlements = [
  "seats",
  "storage_bytes",
  "campaign_emails_month",
  "whatsapp_conversations_month",
  "ai_credits_month",
  "sites",
  "automation_rules",
  "automation_runs_hour",
  "api_keys",
] as const satisfies ReadonlyArray<(typeof entitlementKeys)[number]>;
export type AddonEntitlement = (typeof addonEntitlements)[number];

/**
 * What can be bought on top of one version of a plan (BR-OPS-027). A trigger in the migration keeps the add-ons of a
 * published version as they are, apart from the provider's IDs of their prices.
 */
export const billingAddons = pgTable(
  "billing_addons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    planVersionId: uuid("plan_version_id")
      .notNull()
      .references(() => billingPlanVersions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    entitlement: text("entitlement").$type<AddonEntitlement>().notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    // For the whole subscription, not for a seat. Null: not sold that way.
    monthlyMinor: integer("monthly_minor"),
    yearlyMinor: integer("yearly_minor"),
    monthlyPriceId: text("monthly_price_id"),
    yearlyPriceId: text("yearly_price_id"),
  },
  (t) => [
    uniqueIndex("billing_addons_position_key").on(t.planVersionId, t.position),
    uniqueIndex("billing_addons_name_key").on(t.planVersionId, sql`lower(${t.name})`),
    index("billing_addons_monthly_price").on(t.monthlyPriceId),
    index("billing_addons_yearly_price").on(t.yearlyPriceId),
    check("billing_addons_name", sql`char_length(${t.name}) between 1 and 60 and ${t.name} !~ '[[:cntrl:]]'`),
    check(
      "billing_addons_entitlement",
      sql`${t.entitlement} in ('seats', 'storage_bytes', 'campaign_emails_month', 'whatsapp_conversations_month', 'ai_credits_month', 'sites', 'automation_rules', 'automation_runs_hour', 'api_keys')`,
    ),
    check("billing_addons_amount", sql`${t.amount} >= 1`),
    check("billing_addons_prices", sql`${t.monthlyMinor} >= 1 and ${t.yearlyMinor} >= 1`),
    check("billing_addons_provider_prices", sql`${t.monthlyPriceId} ~ '^[A-Za-z0-9_]{1,100}$' and ${t.yearlyPriceId} ~ '^[A-Za-z0-9_]{1,100}$'`),
  ],
);

export const couponKinds = ["PERCENT", "AMOUNT"] as const;
export type CouponKind = (typeof couponKinds)[number];
export const couponDurations = ["ONCE", "MONTHS", "FOREVER"] as const;
export type CouponDuration = (typeof couponDurations)[number];

/** A discount that a business gets for a code (BR-OPS-026). The console's role writes it; the CRM only reads. */
export const billingCoupons = pgTable(
  "billing_coupons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull(),
    /** For operators only. */
    name: text("name").notNull(),
    kind: text("kind").$type<CouponKind>().notNull(),
    percent: integer("percent"),
    /** Off each invoice, in this currency. */
    amountMinor: integer("amount_minor"),
    currency: text("currency"),
    /** The first invoice, the invoices of some months, or every invoice. */
    duration: text("duration").$type<CouponDuration>().notNull(),
    months: integer("months"),
    // Whole days in UTC, both included.
    validFrom: date("valid_from").notNull(),
    validUntil: date("valid_until").notNull(),
    /** How many businesses can use it; null: any number. */
    maxUses: integer("max_uses"),
    enabled: boolean("enabled").notNull().default(true),
    /** Uses by businesses that were erased since, so that nobody gets their place. A trigger counts them. */
    erasedUses: integer("erased_uses").notNull().default(0),
    createdAt: instant("created_at").defaultNow().notNull(),
    /** The operator, without a foreign key, because Billing does not know the console. */
    createdBy: uuid("created_by"),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    uniqueIndex("billing_coupons_code_key").on(t.code),
    check("billing_coupons_code", sql`${t.code} ~ '^[A-Z0-9]{4,20}$'`),
    check("billing_coupons_name", sql`char_length(${t.name}) between 1 and 60 and ${t.name} !~ '[[:cntrl:]]'`),
    check(
      "billing_coupons_discount",
      sql`case ${t.kind} when 'PERCENT' then ${t.percent} is not null and ${t.percent} between 1 and 100 and ${t.amountMinor} is null and ${t.currency} is null
        when 'AMOUNT' then ${t.percent} is null and ${t.amountMinor} is not null and ${t.amountMinor} >= 1 and ${t.currency} is not null and ${t.currency} ~ '^[A-Z]{3}$' else false end`,
    ),
    check("billing_coupons_duration", sql`case ${t.duration} when 'MONTHS' then ${t.months} is not null and ${t.months} between 1 and 36 when 'ONCE' then ${t.months} is null when 'FOREVER' then ${t.months} is null else false end`),
    check("billing_coupons_validity", sql`${t.validUntil} >= ${t.validFrom}`),
    check("billing_coupons_uses", sql`${t.maxUses} >= 1 and ${t.erasedUses} >= 0`),
    check("billing_coupons_version", sql`${t.version} >= 1`),
  ],
);

/** The plans a coupon works for. */
export const billingCouponPlans = pgTable(
  "billing_coupon_plans",
  {
    couponId: uuid("coupon_id")
      .notNull()
      .references(() => billingCoupons.id, { onDelete: "cascade" }),
    planCode: text("plan_code")
      .notNull()
      .references(() => billingPlans.code, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.couponId, t.planCode] }), index("billing_coupon_plans_plan").on(t.planCode)],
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
    /** Days of grace after a failed payment, fixed when it started; null follows the server's setting. */
    graceDays: integer("grace_days"),
    pausedAt: instant("paused_at"),
    /** When it ended and how: a trial that nobody paid for, or a subscription that was canceled. An unpaid one has not ended. */
    endedAt: instant("ended_at"),
    endedAs: text("ended_as").$type<"EXPIRED" | "CANCELED">(),
    // What the provider changes at the next renewal, and what one interval costs then before a coupon (BR-OPS-023).
    plannedPlanCode: text("planned_plan_code"),
    plannedPlanVersionId: uuid("planned_plan_version_id"),
    plannedInterval: text("planned_interval").$type<PlanInterval>(),
    plannedMinor: bigint("planned_minor", { mode: "number" }),
    plannedAt: instant("planned_at"),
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
    /** The coupon whose discount the provider applies now, and when that ends if it is known. */
    couponId: uuid("coupon_id").references(() => billingCoupons.id, { onDelete: "restrict" }),
    discountEndsAt: instant("discount_ends_at"),
    // Its invoices and payments are read from the provider again when something was heard since the last reading began.
    moneyDueAt: instant("money_due_at").defaultNow().notNull(),
    moneyReadAt: instant("money_read_at"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    check("subscriptions_state", sql`${t.state} in ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELING', 'PAUSED', 'LOCKED')`),
    check(
      "subscriptions_dates",
      sql`(${t.state} <> 'TRIALING' or ${t.trialEndsAt} is not null) and (${t.state} <> 'PAST_DUE' or ${t.graceEndsAt} is not null) and (${t.state} <> 'CANCELING' or ${t.periodEndsAt} is not null)`,
    ),
    check("subscriptions_paused", sql`(${t.state} = 'PAUSED') = (${t.pausedAt} is not null)`),
    check("subscriptions_ended", sql`(${t.endedAt} is null) = (${t.endedAs} is null) and ${t.endedAs} in ('EXPIRED', 'CANCELED')`),
    check("subscriptions_planned", sql`num_nonnulls(${t.plannedPlanCode}, ${t.plannedPlanVersionId}, ${t.plannedInterval}, ${t.plannedMinor}, ${t.plannedAt}) in (0, 5) and ${t.plannedInterval} in ('MONTH', 'YEAR')`),
    foreignKey({ name: "subscriptions_planned_version", columns: [t.plannedPlanCode, t.plannedPlanVersionId], foreignColumns: [billingPlanVersions.planCode, billingPlanVersions.id] }).onDelete("restrict"),
    check("subscriptions_previous", sql`(${t.previousPlanCode} is null) = (${t.planChangedAt} is null) and (${t.previousPlanCode} is null) = (${t.previousPlanVersionId} is null)`),
    check("subscriptions_interval", sql`${t.interval} in ('MONTH', 'YEAR')`),
    foreignKey({ name: "subscriptions_plan_version", columns: [t.planCode, t.planVersionId], foreignColumns: [billingPlanVersions.planCode, billingPlanVersions.id] }).onDelete("restrict"),
    check("subscriptions_grace_days", sql`${t.graceDays} between 0 and 365`),
    check("subscriptions_seats", sql`${t.seats} >= 1`),
    check("subscriptions_version", sql`${t.version} >= 1`),
    index("subscriptions_plan").on(t.planCode, t.planVersionId),
    check("subscriptions_provider", sql`${t.providerCustomerId} ~ '^[A-Za-z0-9_]{1,100}$' and ${t.providerSubscriptionId} ~ '^[A-Za-z0-9_]{1,100}$' and (${t.providerSubscriptionId} is null or ${t.providerCustomerId} is not null)`),
    uniqueIndex("subscriptions_provider_customer").on(t.providerCustomerId),
    index("subscriptions_coupon").on(t.couponId),
    check("subscriptions_discount", sql`${t.discountEndsAt} is null or ${t.couponId} is not null`),
  ],
);

/** What happened to a subscription: by itself, at the provider, or because an operator asked for it. */
export const subscriptionEventKinds = [
  "TRIAL_STARTED",
  "TRIAL_EXTENDED",
  "TRIAL_REOPENED",
  "TRIAL_ENDED",
  "STARTED",
  "PLAN_CHANGED",
  "CHANGE_PLANNED",
  "CHANGE_REMOVED",
  "PAYMENT_FAILED",
  "RECOVERED",
  "LOCKED",
  "PAUSED",
  "RESUMED",
  "CANCEL_PLANNED",
  "CANCEL_REMOVED",
  "CANCELED",
] as const;
export type SubscriptionEventKind = (typeof subscriptionEventKinds)[number];
export const cancelCategories = ["CUSTOMER_REQUEST", "NON_PAYMENT", "OTHER_PRODUCT", "OTHER"] as const;
export type CancelCategory = (typeof cancelCategories)[number];
/** For people to read. Prices are in the smallest unit of `currency`, times in ISO form. */
export interface SubscriptionEventDetails {
  from?: string;
  to?: string;
  interval?: PlanInterval;
  /** What the change adds to the next invoice. */
  prorationMinor?: number;
  currency?: string;
  days?: number;
  at?: string;
}

/**
 * The history of a subscription. A request of an operator is written here before the provider hears of it: `SENDING` until
 * a reading of the subscription shows whether it was carried out, and until then no other one can be made (BR-OPS-022).
 */
export const subscriptionEvents = pgTable(
  "subscription_events",
  {
    /** Of a request: chosen by whoever asks, so that a repeat is the same request. */
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    kind: text("kind").$type<SubscriptionEventKind>().notNull(),
    state: text("state").$type<"SENDING" | "DONE" | "FAILED">().notNull().default("DONE"),
    details: jsonb("details").$type<SubscriptionEventDetails>().notNull().default({}),
    /** The version of a plan that a request is about. */
    planVersionId: uuid("plan_version_id").references(() => billingPlanVersions.id, { onDelete: "restrict" }),
    /** The provider's price or subscription that tells whether the request was carried out. */
    providerRef: text("provider_ref"),
    category: text("category").$type<CancelCategory>(),
    reason: text("reason"),
    /** The operator, without a foreign key, because Billing does not know the console. */
    requestedBy: uuid("requested_by"),
    failureCode: text("failure_code"),
    occurredAt: instant("occurred_at").default(sql`clock_timestamp()`).notNull(),
  },
  (t) => [
    check("subscription_events_kind", sql`${t.kind} in (${sql.raw(subscriptionEventKinds.map((kind) => `'${kind}'`).join(", "))})`),
    check("subscription_events_state", sql`${t.state} = 'DONE' or (${t.state} in ('SENDING', 'FAILED') and ${t.requestedBy} is not null)`),
    check("subscription_events_details", sql`jsonb_typeof(${t.details}) = 'object' and octet_length(${t.details}::text) <= 4096`),
    check("subscription_events_category", sql`${t.category} in ('CUSTOMER_REQUEST', 'NON_PAYMENT', 'OTHER_PRODUCT', 'OTHER')`),
    check("subscription_events_reason", sql`char_length(${t.reason}) between 10 and 500 and (${t.reason} is null or ${t.requestedBy} is not null)`),
    check("subscription_events_failure", sql`char_length(${t.failureCode}) <= 100 and (${t.failureCode} is null or ${t.state} = 'FAILED')`),
    check("subscription_events_provider", sql`${t.providerRef} ~ '^[A-Za-z0-9_]{1,100}$'`),
    index("subscription_events_time").on(t.workspaceId, t.occurredAt),
    uniqueIndex("subscription_events_one_sending").on(t.workspaceId).where(sql`${t.state} = 'SENDING'`),
  ],
);

/** The add-ons that a workspace pays for, as the provider confirmed them (BR-OPS-027). */
export const subscriptionAddons = pgTable(
  "subscription_addons",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    addonId: uuid("addon_id")
      .notNull()
      .references(() => billingAddons.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.addonId] }), index("subscription_addons_addon").on(t.addonId), check("subscription_addons_quantity", sql`${t.quantity} >= 1`)],
);

export const redemptionStates = ["RESERVED", "REDEEMED"] as const;
/** Who uses a coupon, once per workspace. A checkout reserves a use, so that the last one is not given twice. */
export const billingRedemptions = pgTable(
  "billing_redemptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    couponId: uuid("coupon_id")
      .notNull()
      .references(() => billingCoupons.id, { onDelete: "restrict" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    planCode: text("plan_code")
      .notNull()
      .references(() => billingPlans.code, { onDelete: "restrict" }),
    state: text("state").$type<(typeof redemptionStates)[number]>().notNull(),
    /** Its checkout cannot be paid after this. */
    reservedUntil: instant("reserved_until"),
    redeemedAt: instant("redeemed_at"),
  },
  (t) => [
    uniqueIndex("billing_redemptions_once").on(t.couponId, t.workspaceId),
    index("billing_redemptions_workspace").on(t.workspaceId),
    index("billing_redemptions_reserved").on(t.reservedUntil).where(sql`${t.state} = 'RESERVED'`),
    check("billing_redemptions_state", sql`case ${t.state} when 'RESERVED' then ${t.reservedUntil} is not null and ${t.redeemedAt} is null when 'REDEEMED' then ${t.redeemedAt} is not null else false end`),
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

export const invoiceStatuses = ["OPEN", "PAID", "VOID", "UNCOLLECTIBLE"] as const;
export type InvoiceStatus = (typeof invoiceStatuses)[number];
export interface InvoiceLine {
  description: string;
  quantity: number | null;
  amountMinor: number;
  /** ISO times. */
  from: string | null;
  to: string | null;
}
const minor = (name: string) => bigint(name, { mode: "number" });

/** A copy of an invoice that the provider wrote, for lists and sums (BR-OPS-022). The provider's own is the one that counts. */
export const billingInvoices = pgTable(
  "billing_invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    providerInvoiceId: text("provider_invoice_id").notNull(),
    number: text("number"),
    status: text("status").$type<InvoiceStatus>().notNull(),
    currency: text("currency").notNull(),
    subtotalMinor: minor("subtotal_minor").notNull(),
    discountMinor: minor("discount_minor").notNull(),
    totalMinor: minor("total_minor").notNull(),
    /** What is still to be paid. */
    dueMinor: minor("due_minor").notNull(),
    /** The coupon of Folio's that lowered it, and by how much. */
    couponId: uuid("coupon_id").references(() => billingCoupons.id, { onDelete: "restrict" }),
    couponMinor: minor("coupon_minor").notNull().default(0),
    lines: jsonb("lines").$type<InvoiceLine[]>().notNull(),
    /** The provider has more lines than are kept here. */
    moreLines: boolean("more_lines").notNull().default(false),
    attempts: integer("attempts").notNull(),
    nextAttemptAt: instant("next_attempt_at"),
    issuedAt: instant("issued_at").notNull(),
    dueAt: instant("due_at"),
    paidAt: instant("paid_at"),
    // An operator's new attempt whose result is not known yet. Asking again repeats the same request.
    retryId: uuid("retry_id"),
    retryAskedAt: instant("retry_asked_at"),
  },
  (t) => [
    uniqueIndex("billing_invoices_provider_key").on(t.providerInvoiceId),
    unique("billing_invoices_of_workspace").on(t.workspaceId, t.id),
    index("billing_invoices_issued").on(t.issuedAt, t.id),
    index("billing_invoices_coupon").on(t.couponId),
    index("billing_invoices_open").on(t.workspaceId).where(sql`${t.status} = 'OPEN'`),
    index("billing_invoices_retry").on(t.workspaceId).where(sql`${t.retryId} is not null`),
    check("billing_invoices_provider", sql`${t.providerInvoiceId} ~ '^[A-Za-z0-9_]{1,100}$'`),
    check("billing_invoices_number", sql`char_length(${t.number}) between 1 and 100`),
    check("billing_invoices_status", sql`${t.status} in ('OPEN', 'PAID', 'VOID', 'UNCOLLECTIBLE')`),
    check("billing_invoices_currency", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("billing_invoices_amounts", sql`${t.discountMinor} >= 0 and ${t.dueMinor} >= 0 and ${t.couponMinor} >= 0 and ${t.attempts} >= 0`),
    check("billing_invoices_lines", sql`jsonb_typeof(${t.lines}) = 'array' and octet_length(${t.lines}::text) <= 65536`),
    check("billing_invoices_retry", sql`(${t.retryId} is null) = (${t.retryAskedAt} is null)`),
  ],
);

export const paymentStatuses = ["SUCCEEDED", "PENDING", "FAILED"] as const;
export type PaymentStatus = (typeof paymentStatuses)[number];

/** A copy of one attempt to collect money, failed ones included. Of a card only the brand and the last four digits. */
export const billingPayments = pgTable(
  "billing_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    invoiceId: uuid("invoice_id"),
    providerChargeId: text("provider_charge_id").notNull(),
    status: text("status").$type<PaymentStatus>().notNull(),
    currency: text("currency").notNull(),
    amountMinor: minor("amount_minor").notNull(),
    /** The provider's word for the kind, such as `card`. */
    method: text("method"),
    cardBrand: text("card_brand"),
    cardLast4: text("card_last4"),
    failureCode: text("failure_code"),
    occurredAt: instant("occurred_at").notNull(),
  },
  (t) => [
    uniqueIndex("billing_payments_provider_key").on(t.providerChargeId),
    unique("billing_payments_of_workspace").on(t.workspaceId, t.id),
    foreignKey({ name: "billing_payments_invoice", columns: [t.workspaceId, t.invoiceId], foreignColumns: [billingInvoices.workspaceId, billingInvoices.id] }).onDelete("restrict"),
    index("billing_payments_invoice_time").on(t.workspaceId, t.invoiceId, t.occurredAt),
    index("billing_payments_time").on(t.occurredAt, t.id),
    check("billing_payments_provider", sql`${t.providerChargeId} ~ '^[A-Za-z0-9_]{1,100}$'`),
    check("billing_payments_status", sql`${t.status} in ('SUCCEEDED', 'PENDING', 'FAILED')`),
    check("billing_payments_amount", sql`${t.amountMinor} >= 0 and ${t.currency} ~ '^[A-Z]{3}$'`),
    check("billing_payments_card", sql`${t.cardLast4} ~ '^[0-9]{4}$' and char_length(${t.cardBrand}) <= 40 and char_length(${t.method}) <= 40`),
    check("billing_payments_failure", sql`char_length(${t.failureCode}) <= 100`),
  ],
);

export const refundStates = ["SENDING", "PENDING", "SUCCEEDED", "FAILED", "CANCELED"] as const;
export type RefundState = (typeof refundStates)[number];

/**
 * Money given back (BR-OPS-025). One that an operator asks for is written before the provider hears of it, so its amount is
 * taken from the payment at once; it stays `SENDING` until the provider's answer is known. Others were made at the provider.
 */
export const billingRefunds = pgTable(
  "billing_refunds",
  {
    /** Also the name under which the provider is asked, so that repeating a request gives the money back once. */
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    paymentId: uuid("payment_id").notNull(),
    providerRefundId: text("provider_refund_id"),
    state: text("state").$type<RefundState>().notNull(),
    amountMinor: minor("amount_minor").notNull(),
    /** Null for a refund that was made at the provider. */
    reason: text("reason"),
    /** The operator, without a foreign key, because Billing does not know the console. */
    requestedBy: uuid("requested_by"),
    failureCode: text("failure_code"),
    occurredAt: instant("occurred_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("billing_refunds_provider_key").on(t.providerRefundId),
    foreignKey({ name: "billing_refunds_payment", columns: [t.workspaceId, t.paymentId], foreignColumns: [billingPayments.workspaceId, billingPayments.id] }).onDelete("restrict"),
    index("billing_refunds_of_payment").on(t.workspaceId, t.paymentId),
    index("billing_refunds_time").on(t.occurredAt, t.id),
    uniqueIndex("billing_refunds_one_sending").on(t.paymentId).where(sql`${t.state} = 'SENDING'`),
    check("billing_refunds_provider", sql`${t.providerRefundId} ~ '^[A-Za-z0-9_]{1,100}$'`),
    check("billing_refunds_state", sql`${t.state} in ('SENDING', 'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELED')`),
    check("billing_refunds_known", sql`${t.providerRefundId} is not null or ${t.state} in ('SENDING', 'FAILED')`),
    check("billing_refunds_amount", sql`${t.amountMinor} >= 1`),
    check("billing_refunds_asked", sql`(${t.requestedBy} is null) = (${t.reason} is null) and char_length(${t.reason}) between 10 and 300`),
    check("billing_refunds_failure", sql`char_length(${t.failureCode}) <= 100`),
  ],
);

export const disputeStates = ["INQUIRY", "OPEN", "WON", "LOST", "CLOSED"] as const;
export type DisputeState = (typeof disputeStates)[number];

/**
 * A copy of a customer's objection to a payment at the bank (BR-OPS-028). `OPEN` and `LOST`: the bank has taken the money
 * back. `INQUIRY` is only a question, and `CLOSED` one that ended without taking anything. A payment can have several.
 */
export const billingDisputes = pgTable(
  "billing_disputes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    paymentId: uuid("payment_id").notNull(),
    providerDisputeId: text("provider_dispute_id").notNull(),
    state: text("state").$type<DisputeState>().notNull(),
    currency: text("currency").notNull(),
    amountMinor: minor("amount_minor").notNull(),
    reason: text("reason"),
    /** Until when the provider takes an answer. Null when it waits for none. */
    respondBy: instant("respond_by"),
    openedAt: instant("opened_at").notNull(),
  },
  (t) => [
    uniqueIndex("billing_disputes_provider_key").on(t.providerDisputeId),
    foreignKey({ name: "billing_disputes_payment", columns: [t.workspaceId, t.paymentId], foreignColumns: [billingPayments.workspaceId, billingPayments.id] }).onDelete("restrict"),
    index("billing_disputes_of_payment").on(t.workspaceId, t.paymentId),
    check("billing_disputes_provider", sql`${t.providerDisputeId} ~ '^[A-Za-z0-9_]{1,100}$'`),
    check("billing_disputes_state", sql`${t.state} in ('INQUIRY', 'OPEN', 'WON', 'LOST', 'CLOSED')`),
    check("billing_disputes_amount", sql`${t.amountMinor} >= 0 and ${t.currency} ~ '^[A-Z]{3}$'`),
    check("billing_disputes_reason", sql`char_length(${t.reason}) <= 100`),
  ],
);

/** What erased businesses paid and got back on a day, naming none of them, so that past revenue stays as it was. Triggers fill it. */
export const billingErasedRevenue = pgTable(
  "billing_erased_revenue",
  {
    day: date("day").notNull(),
    currency: text("currency").notNull(),
    paidMinor: minor("paid_minor").notNull().default(0),
    refundedMinor: minor("refunded_minor").notNull().default(0),
    disputedMinor: minor("disputed_minor").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.currency] })],
);
