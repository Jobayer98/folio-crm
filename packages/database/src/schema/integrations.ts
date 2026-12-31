import { sql } from "drizzle-orm";
import { check, customType, foreignKey, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Integrations-owned tables. Row-level security, the context-keyed lookups and the app-role grants live in the
// hand-written part of 0035_integrations.sql. Credentials sit in their own table so that listing connections never
// reads a sealed value.
const instant = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/** Trimmed, 1–max code points, no control characters. */
const textBounds = (column: unknown, max: number) =>
  sql`char_length(${column}) between 1 and ${sql.raw(String(max))} and ${column} !~ '^[[:space:]]|[[:space:]]$' and ${column} !~ '[[:cntrl:]]'`;
const errorCode = (column: unknown) => sql`${column} ~ '^[A-Z][A-Z_]{0,49}$'`;

export const connectionStatuses = ["ACTIVE", "ERROR", "NEEDS_REAUTH", "SUSPENDED", "REVOKED"] as const;
export const credentialPurposes = [
  "oauth.access",
  "oauth.refresh",
  "webhook.signing-secret",
  "webhook.signing-secret.previous",
  "webhook.shared-key",
  "webhook.shared-key.previous",
] as const;
export const syncRunKinds = ["BACKFILL", "RECONCILE"] as const;
export const syncRunStatuses = ["QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"] as const;

export const integrationConnections = pgTable(
  "integration_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    scope: text("scope").$type<"WORKSPACE" | "PERSONAL">().notNull().default("WORKSPACE"),
    /** The member a PERSONAL connection belongs to (BR-INT-018); null for the workspace's own. */
    ownerMembershipId: uuid("owner_membership_id"),
    displayName: text("display_name").notNull(),
    externalAccountId: text("external_account_id"),
    externalAccountName: text("external_account_name"),
    grantedScopes: text("granted_scopes").array().notNull().default(sql`'{}'::text[]`),
    intakePublicId: text("intake_public_id"),
    intakePublicIdHash: bytea("intake_public_id_hash"),
    status: text("status", { enum: connectionStatuses }).notNull().default("ACTIVE"),
    statusReason: text("status_reason"),
    ceiling: text("ceiling").array().notNull(),
    grantId: uuid("grant_id"),
    providerSubscriptionId: text("provider_subscription_id"),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    lastSuccessAt: instant("last_success_at"),
    lastErrorAt: instant("last_error_at"),
    lastErrorCode: text("last_error_code"),
    /** Failed provider calls or processing attempts since the last success; 5 moves the connection to ERROR. */
    consecutiveFailures: smallint("consecutive_failures").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    revokedAt: instant("revoked_at"),
  },
  (t) => [
    unique("integration_connections_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "integration_connections_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("integration_connections_provider", sql`${t.provider} ~ '^[a-z]+(-[a-z]+)*$' and char_length(${t.provider}) <= 50`),
    foreignKey({
      name: "integration_connections_owner_fk",
      columns: [t.workspaceId, t.ownerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    // A PERSONAL connection (a member's own mailbox) has exactly one owner; a WORKSPACE one has none.
    check(
      "integration_connections_scope_owner",
      sql`(${t.scope} = 'WORKSPACE' and ${t.ownerMembershipId} is null) or (${t.scope} = 'PERSONAL' and ${t.ownerMembershipId} is not null)`,
    ),
    index("integration_connections_owner").on(t.workspaceId, t.ownerMembershipId).where(sql`${t.ownerMembershipId} is not null`),
    check("integration_connections_display_name", textBounds(t.displayName, 100)),
    check("integration_connections_external_account_id", sql`char_length(${t.externalAccountId}) between 1 and 200`),
    check("integration_connections_external_account_name", sql`char_length(${t.externalAccountName}) <= 200`),
    check("integration_connections_intake_id", sql`${t.intakePublicId} ~ '^[A-Za-z0-9_-]{22}$'`),
    check("integration_connections_intake_pair", sql`(${t.intakePublicId} is null) = (${t.intakePublicIdHash} is null)`),
    check("integration_connections_intake_hash", sql`octet_length(${t.intakePublicIdHash}) = 32`),
    check("integration_connections_status", sql`${t.status} in ('ACTIVE', 'ERROR', 'NEEDS_REAUTH', 'SUSPENDED', 'REVOKED')`),
    check("integration_connections_status_reason", errorCode(t.statusReason)),
    check("integration_connections_last_error_code", errorCode(t.lastErrorCode)),
    check("integration_connections_subscription", sql`char_length(${t.providerSubscriptionId}) between 1 and 200`),
    check("integration_connections_revoked_at", sql`(${t.status} = 'REVOKED') = (${t.revokedAt} is not null)`),
    check("integration_connections_version_positive", sql`${t.version} >= 1`),
    check("integration_connections_failures", sql`${t.consecutiveFailures} >= 0`),
    index("integration_connections_provider_status").on(t.workspaceId, t.provider, t.status),
    index("integration_connections_list").on(t.workspaceId, t.createdAt, t.id),
    uniqueIndex("integration_connections_intake_hash_key").on(t.intakePublicIdHash),
  ],
);

export const integrationCredentials = pgTable(
  "integration_credentials",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    purpose: text("purpose", { enum: credentialPurposes }).notNull(),
    keyVersion: integer("key_version").notNull(),
    wrappedKey: bytea("wrapped_key").notNull(),
    nonce: bytea("nonce").notNull(),
    ciphertext: bytea("ciphertext").notNull(),
    expiresAt: instant("expires_at"),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "integration_credentials_pkey", columns: [t.workspaceId, t.connectionId, t.purpose] }),
    foreignKey({
      name: "integration_credentials_connection_fk",
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [integrationConnections.workspaceId, integrationConnections.id],
    }).onDelete("cascade"),
    check(
      "integration_credentials_purpose",
      sql`${t.purpose} in ('oauth.access', 'oauth.refresh', 'webhook.signing-secret', 'webhook.signing-secret.previous', 'webhook.shared-key', 'webhook.shared-key.previous')`,
    ),
    check("integration_credentials_key_version", sql`${t.keyVersion} >= 1`),
  ],
);

export const integrationAccountRoutes = pgTable(
  "integration_account_routes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    provider: text("provider").notNull(),
    externalAccountId: text("external_account_id").notNull(),
    routeKeyHash: bytea("route_key_hash").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    createdAt: instant("created_at").defaultNow().notNull(),
    releasedAt: instant("released_at"),
  },
  (t) => [
    foreignKey({
      name: "integration_account_routes_connection_fk",
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [integrationConnections.workspaceId, integrationConnections.id],
    }).onDelete("restrict"),
    check("integration_account_routes_status", sql`${t.status} in ('ACTIVE', 'RELEASED')`),
    check("integration_account_routes_released_at", sql`(${t.status} = 'RELEASED') = (${t.releasedAt} is not null)`),
    check("integration_account_routes_external_account_id", sql`char_length(${t.externalAccountId}) between 1 and 200`),
    check("integration_account_routes_hash", sql`octet_length(${t.routeKeyHash}) = 32`),
    // BR-INT-005: one active route per external account across all workspaces.
    uniqueIndex("integration_account_routes_active_key").on(t.provider, t.externalAccountId).where(sql`${t.status} = 'ACTIVE'`),
    index("integration_account_routes_hash").on(t.routeKeyHash).where(sql`${t.status} = 'ACTIVE'`),
    index("integration_account_routes_connection").on(t.workspaceId, t.connectionId),
  ],
);

export const integrationOauthStates = pgTable(
  "integration_oauth_states",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    sessionHash: bytea("session_hash").notNull(),
    provider: text("provider").notNull(),
    stateHash: bytea("state_hash").notNull(),
    pkceKeyVersion: integer("pkce_key_version"),
    pkceWrappedKey: bytea("pkce_wrapped_key"),
    pkceNonce: bytea("pkce_nonce"),
    pkceCiphertext: bytea("pkce_ciphertext"),
    pendingKeyVersion: integer("pending_key_version"),
    pendingWrappedKey: bytea("pending_wrapped_key"),
    pendingNonce: bytea("pending_nonce"),
    pendingCiphertext: bytea("pending_ciphertext"),
    reauthorizeConnectionId: uuid("reauthorize_connection_id"),
    /** PERSONAL when a member connects their own mailbox (BR-INT-018). */
    scope: text("scope").$type<"WORKSPACE" | "PERSONAL">().notNull().default("WORKSPACE"),
    createdAt: instant("created_at").defaultNow().notNull(),
    expiresAt: instant("expires_at").notNull(),
    consumedAt: instant("consumed_at"),
  },
  (t) => [
    foreignKey({
      name: "integration_oauth_states_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "integration_oauth_states_reauthorize_fk",
      columns: [t.workspaceId, t.reauthorizeConnectionId],
      foreignColumns: [integrationConnections.workspaceId, integrationConnections.id],
    }).onDelete("cascade"),
    uniqueIndex("integration_oauth_states_state_key").on(t.stateHash),
    check("integration_oauth_states_hashes", sql`octet_length(${t.stateHash}) = 32 and octet_length(${t.sessionHash}) = 32`),
    check(
      "integration_oauth_states_pkce_sealed",
      sql`num_nulls(${t.pkceKeyVersion}, ${t.pkceWrappedKey}, ${t.pkceNonce}, ${t.pkceCiphertext}) in (0, 4)`,
    ),
    check(
      "integration_oauth_states_pending_sealed",
      sql`num_nulls(${t.pendingKeyVersion}, ${t.pendingWrappedKey}, ${t.pendingNonce}, ${t.pendingCiphertext}) in (0, 4)`,
    ),
    check("integration_oauth_states_expiry", sql`${t.expiresAt} > ${t.createdAt}`),
    check("integration_oauth_states_scope", sql`${t.scope} in ('WORKSPACE', 'PERSONAL')`),
    index("integration_oauth_states_expires").on(t.expiresAt),
  ],
);

export const integrationSyncRuns = pgTable(
  "integration_sync_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    kind: text("kind", { enum: syncRunKinds }).notNull(),
    requestedByKind: text("requested_by_kind").notNull(),
    requestedById: uuid("requested_by_id"),
    status: text("status", { enum: syncRunStatuses }).notNull().default("QUEUED"),
    cursor: jsonb("cursor"),
    received: integer("received").notNull().default(0),
    duplicates: integer("duplicates").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    errorCode: text("error_code"),
    createdAt: instant("created_at").defaultNow().notNull(),
    startedAt: instant("started_at"),
    finishedAt: instant("finished_at"),
  },
  (t) => [
    foreignKey({
      name: "integration_sync_runs_connection_fk",
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [integrationConnections.workspaceId, integrationConnections.id],
    }).onDelete("restrict"),
    check("integration_sync_runs_kind", sql`${t.kind} in ('BACKFILL', 'RECONCILE')`),
    check("integration_sync_runs_requested_by", sql`${t.requestedByKind} in ('MEMBER', 'SYSTEM', 'INTEGRATION', 'AUTOMATION')`),
    check("integration_sync_runs_status", sql`${t.status} in ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')`),
    check("integration_sync_runs_cursor_size", sql`octet_length(${t.cursor}::text) <= 4096`),
    check("integration_sync_runs_counters", sql`${t.received} >= 0 and ${t.duplicates} >= 0 and ${t.failed} >= 0`),
    check("integration_sync_runs_error_code", errorCode(t.errorCode)),
    // One running run per connection and kind.
    uniqueIndex("integration_sync_runs_running").on(t.workspaceId, t.connectionId, t.kind).where(sql`${t.status} = 'RUNNING'`),
    index("integration_sync_runs_connection").on(t.workspaceId, t.connectionId, t.createdAt),
  ],
);

/**
 * Keys for the public API. Only the hash of a key's secret is kept; the prefix finds the key and is shown in lists.
 * It is unique across workspaces, because a request carries no workspace until its key is found.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    secretHash: bytea("secret_hash").notNull(),
    ceiling: text("ceiling").array().notNull(),
    visibility: text("visibility").$type<"NONE" | "WORKSPACE">().notNull(),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    expiresAt: instant("expires_at").notNull(),
    lastUsedAt: instant("last_used_at"),
    revokedAt: instant("revoked_at"),
  },
  (t) => [
    foreignKey({
      name: "api_keys_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("api_keys_name", textBounds(t.name, 100)),
    check("api_keys_prefix", sql`${t.prefix} ~ '^[A-Za-z0-9]{8}$'`),
    check("api_keys_secret_hash", sql`octet_length(${t.secretHash}) = 32`),
    check("api_keys_ceiling", sql`cardinality(${t.ceiling}) >= 1`),
    check("api_keys_visibility", sql`${t.visibility} in ('NONE', 'WORKSPACE')`),
    // BR-INT-013: at most a year; the spare day covers a change of clocks.
    check("api_keys_lifetime", sql`${t.expiresAt} > ${t.createdAt} and ${t.expiresAt} <= ${t.createdAt} + interval '366 days'`),
    uniqueIndex("api_keys_prefix_key").on(t.prefix),
    index("api_keys_list").on(t.workspaceId, t.createdAt, t.id),
  ],
);

/** The events a webhook may ask for (BR-INT-019), a closed list. */
export const webhookEvents = [
  "lead.created", "lead.converted", "contact.created", "deal.created", "deal.stage-changed", "deal.won", "deal.lost",
  "ticket.created", "meeting.booked", "invoice.paid",
] as const;
const quoted = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

/**
 * Outbound webhooks: an address of the customer's that Folio sends events to. The signing secret is sealed; lists name
 * their columns, so they never read it.
 */
export const webhookSubscriptions = pgTable(
  "webhook_subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    url: text("url").notNull(),
    events: text("events").array().notNull(),
    keyVersion: integer("key_version").notNull(),
    wrappedKey: bytea("wrapped_key").notNull(),
    nonce: bytea("nonce").notNull(),
    ciphertext: bytea("ciphertext").notNull(),
    status: text("status").$type<"ACTIVE" | "PAUSED">().notNull().default("ACTIVE"),
    /** Failed attempts in a row since the last success. */
    failureCount: integer("failure_count").notNull().default(0),
    pausedAt: instant("paused_at"),
    lastAttemptAt: instant("last_attempt_at"),
    lastStatusCode: smallint("last_status_code"),
    lastErrorCode: text("last_error_code"),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("webhook_subscriptions_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "webhook_subscriptions_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("webhook_subscriptions_url", sql`${t.url} ~ '^https://[^[:space:][:cntrl:]]+$' and char_length(${t.url}) <= 2048`),
    check("webhook_subscriptions_events", sql`cardinality(${t.events}) >= 1 and ${t.events} <@ array[${quoted(webhookEvents)}]::text[]`),
    check("webhook_subscriptions_key_version", sql`${t.keyVersion} >= 1`),
    check("webhook_subscriptions_status", sql`${t.status} in ('ACTIVE', 'PAUSED')`),
    check("webhook_subscriptions_paused_at", sql`(${t.status} = 'PAUSED') = (${t.pausedAt} is not null)`),
    check("webhook_subscriptions_failures", sql`${t.failureCount} >= 0`),
    check("webhook_subscriptions_last_error_code", errorCode(t.lastErrorCode)),
    check("webhook_subscriptions_version_positive", sql`${t.version} >= 1`),
    index("webhook_subscriptions_list").on(t.workspaceId, t.createdAt, t.id),
  ],
);

/**
 * One row per attempt to deliver one event to one webhook. The next attempt of an undelivered event is its PENDING row;
 * a failed attempt keeps its row and adds the next one, so that the log shows them all.
 */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    subscriptionId: uuid("subscription_id").notNull(),
    eventId: uuid("event_id").notNull(),
    event: text("event").notNull(),
    /** Null for a test, which is about no record. */
    recordType: text("record_type"),
    recordId: uuid("record_id"),
    occurredAt: instant("occurred_at").notNull(),
    attempt: integer("attempt").notNull().default(1),
    /** Failures since the first attempt or since the webhook was resumed: the place in the retry schedule. */
    retry: integer("retry").notNull().default(0),
    failingSince: instant("failing_since"),
    status: text("status").$type<"PENDING" | "DELIVERED" | "FAILED">().notNull().default("PENDING"),
    statusCode: smallint("status_code"),
    errorCode: text("error_code"),
    durationMs: integer("duration_ms"),
    nextAttemptAt: instant("next_attempt_at"),
    attemptedAt: instant("attempted_at"),
    deliveredAt: instant("delivered_at"),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: "webhook_deliveries_subscription_fk",
      columns: [t.workspaceId, t.subscriptionId],
      foreignColumns: [webhookSubscriptions.workspaceId, webhookSubscriptions.id],
    }).onDelete("cascade"),
    check("webhook_deliveries_event", sql`${t.event} in (${quoted([...webhookEvents, "webhook.test"])})`),
    check("webhook_deliveries_record", sql`num_nulls(${t.recordType}, ${t.recordId}) = case when ${t.event} = 'webhook.test' then 2 else 0 end`),
    check("webhook_deliveries_record_type", sql`${t.recordType} ~ '^[a-z]{1,30}$'`),
    check("webhook_deliveries_status", sql`${t.status} in ('PENDING', 'DELIVERED', 'FAILED')`),
    check("webhook_deliveries_next_attempt", sql`(${t.status} = 'PENDING') = (${t.nextAttemptAt} is not null)`),
    check("webhook_deliveries_attempted", sql`(${t.status} = 'PENDING') = (${t.attemptedAt} is null)`),
    check("webhook_deliveries_delivered", sql`(${t.status} = 'DELIVERED') = (${t.deliveredAt} is not null)`),
    check("webhook_deliveries_counters", sql`${t.attempt} >= 1 and ${t.retry} >= 0 and ${t.durationMs} >= 0`),
    check("webhook_deliveries_error_code", errorCode(t.errorCode)),
    uniqueIndex("webhook_deliveries_attempt_key").on(t.subscriptionId, t.eventId, t.attempt),
    uniqueIndex("webhook_deliveries_pending_key").on(t.subscriptionId, t.eventId).where(sql`${t.status} = 'PENDING'`),
    // What waits before an event of the same record.
    index("webhook_deliveries_order").on(t.workspaceId, t.subscriptionId, t.recordId, t.occurredAt, t.eventId).where(sql`${t.status} = 'PENDING'`),
    index("webhook_deliveries_due").on(t.nextAttemptAt).where(sql`${t.status} = 'PENDING'`),
    index("webhook_deliveries_list").on(t.workspaceId, t.subscriptionId, t.createdAt, t.id),
    index("webhook_deliveries_created_at").on(t.createdAt),
  ],
);
