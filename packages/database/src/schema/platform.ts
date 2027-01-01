import { sql } from "drizzle-orm";
import { boolean, char, check, customType, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Platform-owned idempotency records. Row-level security and grants are in migration 0003_tenancy_rls.sql. No foreign
// key to workspaces: Platform holds no business references.
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id"),
    scopeKind: text("scope_kind").$type<"USER" | "MEMBERSHIP" | "API_KEY">().notNull(),
    scopeId: uuid("scope_id").notNull(),
    operation: text("operation").notNull(),
    key: text("key").notNull(),
    fingerprint: char("fingerprint", { length: 64 }).notNull(),
    responseStatus: smallint("response_status").notNull(),
    responseBody: jsonb("response_body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique("idempotency_keys_scope_operation_key").on(t.scopeKind, t.scopeId, t.operation, t.key),
    check("idempotency_keys_scope_kind", sql`${t.scopeKind} in ('USER', 'MEMBERSHIP', 'API_KEY')`),
    check("idempotency_keys_workspace_scope", sql`(${t.workspaceId} is null) = (${t.scopeKind} = 'USER')`),
    check("idempotency_keys_operation", sql`${t.operation} ~ '^[A-Za-z][A-Za-z0-9]{0,63}$'`),
    check("idempotency_keys_key", sql`${t.key} ~ '^[A-Za-z0-9_-]{1,64}$'`),
    check("idempotency_keys_fingerprint", sql`${t.fingerprint} ~ '^[0-9a-f]{64}$'`),
    check("idempotency_keys_status", sql`${t.responseStatus} between 100 and 599`),
  ],
);

/**
 * The transactional outbox. A producer inserts a PENDING row in its own unit of work (`outbox.add`), so the event
 * exists exactly when the change that caused it commits. The relay claims, publishes and marks rows; it connects as its
 * own role. Row-level security and grants are in migrations 0020_outbox_rls.sql and 0028_event_processing_rls.sql. No
 * foreign key to workspaces: Platform holds no business references.
 */
export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id"),
    type: text("type").notNull(),
    version: integer("version").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
    actorMembershipId: uuid("actor_membership_id"),
    actorKind: text("actor_kind").$type<"MEMBER" | "SYSTEM" | "INTEGRATION" | "AUTOMATION">().notNull(),
    actorId: uuid("actor_id"),
    // How many automation hops led here, and the run that started the chain: the runaway control reads both.
    causationDepth: smallint("causation_depth").notNull().default(0),
    originRunId: uuid("origin_run_id"),
    correlationId: uuid("correlation_id"),
    payload: jsonb("payload").notNull(),
    status: text("status").$type<"PENDING" | "PUBLISHED">().notNull().default("PENDING"),
    availableAt: timestamp("available_at", { withTimezone: true }).defaultNow().notNull(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    publishAttempts: integer("publish_attempts").notNull().default(0),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (t) => [
    index("outbox_events_pending").on(t.status, t.availableAt),
    // A consumer that keeps the order of a record looks for its earlier events.
    index("outbox_events_workspace").on(t.workspaceId, t.occurredAt),
    // `<context>.<name>`; a context's own name may be hyphenated, such as `data-transfer`.
    check("outbox_events_type", sql`${t.type} ~ '^[a-z]+(-[a-z]+)*[.][a-z][a-z-]{0,62}$'`),
    check("outbox_events_version", sql`${t.version} >= 1`),
    check("outbox_events_actor_kind", sql`${t.actorKind} in ('MEMBER', 'SYSTEM', 'INTEGRATION', 'AUTOMATION')`),
    check("outbox_events_causation_depth", sql`${t.causationDepth} >= 0`),
    check("outbox_events_status", sql`${t.status} in ('PENDING', 'PUBLISHED')`),
    check("outbox_events_published", sql`(${t.status} = 'PUBLISHED') = (${t.publishedAt} is not null)`),
    check("outbox_events_attempts", sql`${t.publishAttempts} >= 0`),
    check("outbox_events_payload_object", sql`jsonb_typeof(${t.payload}) = 'object'`),
    // IDs and minimal facts only, at most 16 KiB.
    check("outbox_events_payload_size", sql`octet_length(${t.payload}::text) <= 16384`),
  ],
);

/**
 * Which handler has processed which event. Written in the handler's own transaction, so a repeated delivery finds the
 * marker and does nothing. No foreign key: the outbox row may be purged first. Row-level security and grants are in
 * migration 0028_event_processing_rls.sql.
 */
export const processedEvents = pgTable(
  "processed_events",
  {
    eventId: uuid("event_id").notNull(),
    handler: text("handler").notNull(),
    workspaceId: uuid("workspace_id"),
    processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "processed_events_pk", columns: [t.eventId, t.handler] }),
    check("processed_events_handler", sql`${t.handler} ~ '^[a-z]+[.][a-z][a-z-]{0,62}$'`),
    index("processed_events_processed_at").on(t.processedAt),
  ],
);

/** One row for each handler that used up its attempts on an event; an operator's replay removes it. */
export const eventHandlerFailures = pgTable(
  "event_handler_failures",
  {
    eventId: uuid("event_id").notNull(),
    handler: text("handler").notNull(),
    workspaceId: uuid("workspace_id"),
    attempts: smallint("attempts").notNull(),
    // A short code, never an error message: messages can carry data.
    lastErrorCode: text("last_error_code").notNull(),
    failedAt: timestamp("failed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "event_handler_failures_pk", columns: [t.eventId, t.handler] }),
    check("event_handler_failures_handler", sql`${t.handler} ~ '^[a-z]+[.][a-z][a-z-]{0,62}$'`),
    check("event_handler_failures_attempts", sql`${t.attempts} >= 1`),
    check("event_handler_failures_code", sql`${t.lastErrorCode} ~ '^[A-Za-z0-9_]{1,64}$'`),
  ],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/**
 * Every delivery that reached a public endpoint, committed before it is acknowledged (BR-PLT-012). The workspace is
 * null only until a per-app delivery is resolved. Row-level security, grants and the context-keyed policies are in
 * migration 0034_inbound_ledger.sql. `target_id` has no foreign key: the target lives in a higher module.
 */
export const inboundDeliveries = pgTable(
  "inbound_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id"),
    source: text("source").notNull(),
    targetId: uuid("target_id"),
    externalId: text("external_id").notNull(),
    status: text("status").$type<"RECEIVED" | "PROCESSED" | "REJECTED" | "FAILED">().notNull().default("RECEIVED"),
    errorCode: text("error_code"),
    payload: bytea("payload"),
    payloadExpiresAt: timestamp("payload_expires_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().default(sql`statement_timestamp()`),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    attempts: smallint("attempts").notNull().default(0),
    /** The delivery an operator had processed again as this one. It has the same external ID, so the source knows it. */
    replayOf: uuid("replay_of"),
  },
  (t) => [
    // Two connections of one workspace may well be sent the same ID. A source without targets has the zero ID here.
    uniqueIndex("inbound_deliveries_resolved_key")
      .on(t.workspaceId, t.source, sql`(coalesce(${t.targetId}, '00000000-0000-0000-0000-000000000000'::uuid))`, t.externalId)
      .where(sql`${t.workspaceId} is not null and ${t.replayOf} is null`),
    uniqueIndex("inbound_deliveries_unresolved_key").on(t.source, t.externalId).where(sql`${t.workspaceId} is null`),
    index("inbound_deliveries_status").on(t.status, t.receivedAt),
    index("inbound_deliveries_recent").on(t.receivedAt, t.id),
    index("inbound_deliveries_payload_expiry").on(t.payloadExpiresAt).where(sql`${t.payload} is not null`),
    check("inbound_deliveries_source", sql`${t.source} ~ '^[a-z]+([.-][a-z]+)*$' and char_length(${t.source}) <= 50`),
    check("inbound_deliveries_external_id", sql`char_length(${t.externalId}) between 1 and 200`),
    check("inbound_deliveries_status", sql`${t.status} in ('RECEIVED', 'PROCESSED', 'REJECTED', 'FAILED')`),
    check("inbound_deliveries_error", sql`(${t.status} in ('REJECTED', 'FAILED')) = (${t.errorCode} is not null)`),
    check("inbound_deliveries_error_code", sql`${t.errorCode} ~ '^[A-Z][A-Z_]{0,49}$'`),
    check("inbound_deliveries_payload_size", sql`octet_length(${t.payload}) <= 262144`),
    check("inbound_deliveries_processed", sql`(${t.status} = 'RECEIVED') = (${t.processedAt} is null)`),
    check("inbound_deliveries_attempts", sql`${t.attempts} >= 0`),
  ],
);

/**
 * Every workspace erasure that started. It is not tenant data: no foreign key, no names, only identifiers and times, so
 * it outlives the workspace. Only the erasure role reads and writes it (migration 0071_erasure_ledger.sql).
 */
export const erasureLedger = pgTable(
  "erasure_ledger",
  {
    workspaceId: uuid("workspace_id").primaryKey(),
    /** Who is told when it is done; null when an erasure is applied again after a restore. */
    requestedByUserId: uuid("requested_by_user_id"),
    /** When the workspace was created, so that growth can still be told once it is gone. */
    registeredAt: timestamp("registered_at", { withTimezone: true }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** The step being done, so that a run that stopped goes on there. */
    currentStep: text("current_step"),
    /** Runs that began, in all. */
    attempts: integer("attempts").notNull().default(0),
    lastErrorCode: text("last_error_code"),
  },
  (t) => [
    check("erasure_ledger_step", sql`char_length(${t.currentStep}) between 1 and 100`),
    check("erasure_ledger_attempts", sql`${t.attempts} >= 0`),
    check("erasure_ledger_code", sql`${t.lastErrorCode} ~ '^[A-Za-z0-9_]{1,64}$'`),
  ],
);

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** The parts of the platform whose health is measured. */
export const healthComponents = ["api", "web", "postgres", "redis", "workers", "email", "webhooks"] as const;
export type HealthComponent = (typeof healthComponents)[number];
export type HealthState = "OPERATIONAL" | "DEGRADED" | "DOWN";
const componentNames = sql.raw(healthComponents.map((name) => `'${name}'`).join(", "));

/**
 * One check of one component. `slot` is the start of the interval a scheduled check belongs to: every process checks,
 * and the first to write wins. A check an administrator asked for has none. Written and read by the console's role only.
 */
export const healthSamples = pgTable(
  "health_samples",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    component: text("component").$type<HealthComponent>().notNull(),
    state: text("state").$type<HealthState>().notNull(),
    checkedAt: instant("checked_at").notNull(),
    slot: instant("slot"),
    durationMs: integer("duration_ms"),
    errorCode: text("error_code"),
  },
  (t) => [
    unique("health_samples_slot").on(t.component, t.slot),
    index("health_samples_recent").on(t.component, t.checkedAt),
    index("health_samples_checked_at").on(t.checkedAt),
    check("health_samples_component", sql`${t.component} in (${componentNames})`),
    check("health_samples_state", sql`${t.state} in ('OPERATIONAL', 'DEGRADED', 'DOWN')`),
    check("health_samples_duration", sql`${t.durationMs} >= 0`),
    check("health_samples_code", sql`${t.errorCode} ~ '^[A-Za-z0-9_]{1,64}$'`),
  ],
);

/** Requests one API process answered in about a minute: counts and durations only, nothing of any request. */
export const healthTraffic = pgTable(
  "health_traffic",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    measuredAt: instant("measured_at").notNull(),
    requests: integer("requests").notNull(),
    /** Answered with a 5xx status. */
    errors: integer("errors").notNull(),
    /** Requests per duration; the bounds are in code, and the last bucket has none. */
    durations: integer("durations").array().notNull(),
  },
  (t) => [
    index("health_traffic_measured_at").on(t.measuredAt),
    check("health_traffic_counts", sql`${t.requests} > 0 and ${t.errors} between 0 and ${t.requests}`),
    check("health_traffic_durations", sql`cardinality(${t.durations}) = 11`),
  ],
);

/** An outage of one component, opened and closed by its checks. At most one is open per component. */
export const incidents = pgTable(
  "incidents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    component: text("component").$type<HealthComponent>().notNull(),
    title: text("title").notNull(),
    status: text("status").$type<IncidentStatus>().notNull(),
    startedAt: instant("started_at").notNull(),
    resolvedAt: instant("resolved_at"),
  },
  (t) => [
    uniqueIndex("incidents_open").on(t.component).where(sql`${t.resolvedAt} is null`),
    index("incidents_recent").on(t.startedAt, t.id),
    check("incidents_component", sql`${t.component} in (${componentNames})`),
    check("incidents_status", sql`${t.status} in ('INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED')`),
    check("incidents_resolved", sql`(${t.status} = 'RESOLVED') = (${t.resolvedAt} is not null)`),
    check("incidents_title", sql`char_length(${t.title}) between 1 and 120`),
  ],
);
export type IncidentStatus = "INVESTIGATING" | "IDENTIFIED" | "MONITORING" | "RESOLVED";

export const incidentUpdates = pgTable(
  "incident_updates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    incidentId: uuid("incident_id").notNull().references(() => incidents.id, { onDelete: "restrict" }),
    status: text("status").$type<IncidentStatus>().notNull(),
    message: text("message").notNull(),
    createdAt: instant("created_at").notNull(),
  },
  (t) => [
    index("incident_updates_incident").on(t.incidentId, t.createdAt),
    check("incident_updates_status", sql`${t.status} in ('INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED')`),
    check("incident_updates_message", sql`char_length(${t.message}) between 1 and 500`),
  ],
);

/** The parts of Folio (BR-OPS-030). What each one needs, and whether it is built, is in the platform's code. */
export const moduleKeys = [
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
export type ModuleKey = (typeof moduleKeys)[number];
export const moduleAvailabilities = ["GENERAL", "BETA", "PREVIEW", "PLANNED"] as const;
export type ModuleAvailability = (typeof moduleAvailabilities)[number];
const quoted = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

/** Where a module's availability was changed in the console; a module without a row is as the code says. */
export const platformModules = pgTable(
  "platform_modules",
  {
    key: text("key").$type<ModuleKey>().primaryKey(),
    availability: text("availability").$type<ModuleAvailability>().notNull(),
    version: integer("version").notNull().default(1),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    check("platform_modules_key", sql`${t.key} in (${quoted(moduleKeys)})`),
    check("platform_modules_availability", sql`${t.availability} in (${quoted(moduleAvailabilities)})`),
    check("platform_modules_version", sql`${t.version} >= 1`),
  ],
);

/**
 * Releases a part of a module step by step (BR-OPS-031). It never gives anything that the plan or the role does not
 * allow. The console's role writes it, except the key, which nobody can change.
 */
export const featureFlags = pgTable(
  "feature_flags",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    module: text("module").$type<ModuleKey>().notNull(),
    description: text("description").notNull(),
    /** The global switch: off means off for everyone, whatever else is set. */
    enabled: boolean("enabled").notNull().default(true),
    productionOn: boolean("production_on").notNull().default(false),
    productionRollout: smallint("production_rollout").notNull().default(0),
    stagingOn: boolean("staging_on").notNull().default(false),
    stagingRollout: smallint("staging_rollout").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("feature_flags_key_unique").on(t.key),
    check("feature_flags_key", sql`${t.key} ~ '^[a-z][a-z0-9_]{2,39}$'`),
    check("feature_flags_name", sql`char_length(${t.name}) between 1 and 60 and ${t.name} !~ '[[:cntrl:]]'`),
    check("feature_flags_module", sql`${t.module} in (${quoted(moduleKeys)})`),
    check("feature_flags_description", sql`char_length(${t.description}) between 1 and 160 and ${t.description} !~ '[[:cntrl:]]'`),
    check("feature_flags_production_rollout", sql`${t.productionRollout} between 0 and 100 and ${t.productionRollout} % 5 = 0`),
    check("feature_flags_staging_rollout", sql`${t.stagingRollout} between 0 and 100 and ${t.stagingRollout} % 5 = 0`),
    check("feature_flags_version", sql`${t.version} >= 1`),
  ],
);

/**
 * A business for which a flag is always on, or always off, whatever the rollout says. The CRM's role sees only the
 * workspace it works in. No foreign key to workspaces: Platform holds no business references.
 */
export const featureFlagTargets = pgTable(
  "feature_flag_targets",
  {
    flagId: uuid("flag_id").notNull().references(() => featureFlags.id, { onDelete: "restrict" }),
    workspaceId: uuid("workspace_id").notNull(),
    included: boolean("included").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.flagId, t.workspaceId] }), index("feature_flag_targets_workspace").on(t.workspaceId)],
);

/**
 * An outside provider as staff set it in the console (BR-OPS-032); without a row the server's settings count and it is
 * on. The secret is sealed by the vault. The console's role can write it and read only its last four characters.
 */
export const platformProviders = pgTable(
  "platform_providers",
  {
    /** The binding of the sealed secret: a new one with each secret. */
    id: uuid("id").defaultRandom().notNull().unique("platform_providers_id_key"),
    provider: text("provider").primaryKey(),
    enabled: boolean("enabled").notNull().default(true),
    clientId: text("client_id"),
    keyVersion: integer("key_version"),
    wrappedKey: bytea("wrapped_key"),
    nonce: bytea("nonce"),
    ciphertext: bytea("ciphertext"),
    lastFour: text("last_four"),
    rotatedAt: instant("rotated_at"),
    testedAt: instant("tested_at"),
    /** Why the last test failed; null when it was good. */
    testCode: text("test_code"),
    version: integer("version").notNull().default(1),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    check("platform_providers_provider", sql`${t.provider} ~ '^[a-z]+(-[a-z]+)*$' and char_length(${t.provider}) <= 50`),
    check("platform_providers_client_id", sql`char_length(${t.clientId}) between 1 and 255 and ${t.clientId} !~ '[[:cntrl:][:space:]]'`),
    check("platform_providers_secret", sql`num_nonnulls(${t.keyVersion}, ${t.wrappedKey}, ${t.nonce}, ${t.ciphertext}, ${t.rotatedAt}) in (0, 5)`),
    check("platform_providers_last_four", sql`${t.lastFour} is null or (char_length(${t.lastFour}) = 4 and ${t.keyVersion} is not null)`),
    check("platform_providers_test_code", sql`${t.testCode} is null or (${t.testCode} ~ '^[A-Z][A-Z0-9_]{0,49}$' and ${t.testedAt} is not null)`),
    check("platform_providers_version", sql`${t.version} >= 1`),
  ],
);

/** The draft of a system email that staff write in the console (BR-OPS-033). Without a row nobody changed it yet. */
export const systemEmailTemplates = pgTable(
  "system_email_templates",
  {
    /** Known from the code of the module that sends the email. */
    key: text("key").primaryKey(),
    draftSubject: text("draft_subject"),
    draftBody: text("draft_body"),
    /** An operator. No foreign key: Platform holds no references to the console. */
    draftBy: uuid("draft_by"),
    draftAt: instant("draft_at"),
    version: integer("version").notNull().default(0),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    check("system_email_templates_key", sql`${t.key} ~ '^[a-z]+(-[a-z]+)*$' and char_length(${t.key}) <= 50`),
    check("system_email_templates_draft", sql`num_nonnulls(${t.draftSubject}, ${t.draftBody}, ${t.draftBy}, ${t.draftAt}) in (0, 4)`),
    check("system_email_templates_subject", sql`${t.draftSubject} is null or (char_length(${t.draftSubject}) between 1 and 150 and ${t.draftSubject} !~ '[[:cntrl:]]')`),
    check("system_email_templates_body", sql`${t.draftBody} is null or char_length(${t.draftBody}) between 1 and 5000`),
    check("system_email_templates_version", sql`${t.version} >= 0`),
  ],
);

/** The published texts of a system email; the highest number is the one in use. Never changed or removed. */
export const systemEmailVersions = pgTable(
  "system_email_versions",
  {
    key: text("key").notNull().references(() => systemEmailTemplates.key, { onDelete: "restrict" }),
    number: integer("number").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    note: text("note").notNull(),
    publishedBy: uuid("published_by").notNull(),
    publishedAt: instant("published_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.key, t.number] }),
    check("system_email_versions_number", sql`${t.number} >= 1`),
    check("system_email_versions_subject", sql`char_length(${t.subject}) between 1 and 150 and ${t.subject} !~ '[[:cntrl:]]'`),
    check("system_email_versions_body", sql`char_length(${t.body}) between 1 and 5000`),
    check("system_email_versions_note", sql`char_length(${t.note}) between 1 and 120 and ${t.note} !~ '[[:cntrl:]]'`),
  ],
);

export const platformSettingsSections = ["general", "branding", "subscriptions", "notifications", "security", "registration", "email"] as const;
export type PlatformSettingsSection = (typeof platformSettingsSections)[number];

/**
 * What the console set for the whole of Folio, one row for each section (BR-OPS-042); without a row, or for a field that
 * is missing, the server's own settings count. It never holds a secret. The console's role writes it, the CRM's reads.
 */
export const platformSettings = pgTable(
  "platform_settings",
  {
    section: text("section").$type<PlatformSettingsSection>().primaryKey(),
    /** Null until something of the section was saved; the version is 0 until then. */
    values: jsonb("values").$type<Record<string, unknown>>(),
    version: integer("version").notNull().default(0),
    /** The console does not show its people to the CRM, so this is no foreign key. */
    updatedBy: uuid("updated_by"),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    // Values that wait for a test before they take the place of the ones in use.
    candidate: jsonb("candidate").$type<Record<string, unknown>>(),
    /** A new one with each test, so that a late answer about an earlier candidate changes nothing. */
    candidateId: uuid("candidate_id"),
    candidateState: text("candidate_state").$type<"TESTING" | "FAILED">(),
    candidateCode: text("candidate_code"),
    candidateBy: uuid("candidate_by"),
    candidateAt: instant("candidate_at"),
  },
  (t) => [
    check("platform_settings_section", sql`${t.section} in (${quoted(platformSettingsSections)})`),
    check("platform_settings_values", sql`jsonb_typeof(${t.values}) = 'object' and octet_length(${t.values}::text) <= 200000`),
    check("platform_settings_version", sql`${t.version} >= 0 and (${t.version} = 0) = (${t.values} is null)`),
    check(
      "platform_settings_candidate",
      sql`num_nonnulls(${t.candidate}, ${t.candidateId}, ${t.candidateState}, ${t.candidateBy}, ${t.candidateAt}) in (0, 5) and jsonb_typeof(${t.candidate}) = 'object' and octet_length(${t.candidate}::text) <= 10000 and ${t.candidateState} in ('TESTING', 'FAILED')`,
    ),
    check("platform_settings_candidate_code", sql`${t.candidateCode} is null or (${t.candidateState} = 'FAILED' and ${t.candidateCode} ~ '^[A-Z][A-Z0-9_]{0,49}$')`),
  ],
);
