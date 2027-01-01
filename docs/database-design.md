# Database design

Status: Proposed. 4 of 26 tables built (Identity, M02). The rest are added in the milestone that needs them.

## In plain terms

- **One PostgreSQL database** holds every record (D01). Each business table carries a `workspace_id`, and the database itself rejects reading or writing another workspace's rows (row-level security). Links between records also include the workspace, so a record can never point at another workspace's data.
- **Nothing is hard-deleted.** Business records are archived. History and audit tables are append-only.
- **Money** is stored as exact decimals (up to 16 digits plus 2 decimals), never floating point.
- **Each table has one owning module.** Only that module writes it (see [architecture](architecture.md#modules-bounded-contexts)).

## Tables

| Owner | Table | What it stores | Milestone | Built? |
|---|---|---|---|---|
| Identity | `users` | Accounts: email, password hash, name, verified date | M02 | ✅ |
| Identity | `auth_sessions` | Sign-in sessions and refresh-token chains | M02 | ✅ |
| Identity | `user_security_events` | What happened to an account's sign-in; only added to | M34 | ✅ |
| Identity | `password_reset_tokens`, `email_verification_tokens` | Single-use, expiring links (stored only as hashes) | M02 | ✅ |
| Identity | `user_mfa`, `mfa_recovery_codes`, `mfa_challenges` | Two-step sign-in: the sealed authenticator key, hashed recovery codes, sign-ins that wait for a code | M23 | ✅ |
| Tenancy | `workspaces` | A customer's CRM space: name, currency, timezone | M03 | — |
| Tenancy | `workspace_memberships` | Who belongs to which workspace, with which role | M03 | — |
| Tenancy | `teams`, `team_members` | Teams and which members manage them | M03 | — |
| Tenancy | `invitations` | Pending email invitations | M03 | — |
| Audit | `audit_logs` | Who changed what, when (redacted) | M03 | — |
| Customers | `companies`, `contacts` | Customer organizations and people | M04 | — |
| Leads | `leads` | Prospects before conversion | M04 | — |
| Leads | `lead_assignments` | Who got a lead and when, append-only, for the team report | M30 | — |
| Sales | `pipelines`, `pipeline_stages` | Configurable sales pipelines and their stages | M05 | — |
| Sales | `deals`, `deal_contacts` | Opportunities and the contacts on them | M05 | — |
| Sales | `deal_history` | Append-only deal lifecycle history (create, amount, stage, close, reopen) with snapshots, for history, reports and future historical reporting (D64) | M05 | — |
| Engagement | `activities` | Logged calls, emails, meetings and notes | M06 | — |
| Engagement | `tasks`, `reminders` | Follow-up tasks and their scheduled reminders | M06 | — |
| Reliability | `idempotency_keys` | Makes retried commands (workspace creation, conversion) safe | M03 (moved by W3) | — |
| Reliability | `outbox_events` | Events waiting to be processed by the worker | M05 | — |
| Reliability | `processed_events` | Stops the worker processing the same event twice | M07 | — |
| Reliability | `event_handler_failures` | Background handlers that exhausted their retries, awaiting replay | M07 | — |
| Reliability | `erasure_ledger` | Record of workspace erasures, re-applied after any restore (no customer data) | M11 | — |

There are no custom-field tables or free-form JSON value columns in the MVP.

## Who owns which tables

| Owner | Owned tables |
|---|---|
| Identity | `users`, `auth_sessions`, `password_reset_tokens`, `email_verification_tokens`, `user_security_events`, `user_mfa`, `mfa_recovery_codes`, `mfa_challenges` |
| Tenancy | `workspaces`, `workspace_memberships`, `teams`, `team_members`, `invitations` |
| Customers | `companies`, `contacts` |
| Leads | `leads`, `lead_assignments` |
| Sales | `pipelines`, `pipeline_stages`, `deals`, `deal_contacts`, `deal_history` |
| Engagement | `activities`, `tasks`, `reminders` |
| Audit | `audit_logs` |
| Reliability infrastructure | `idempotency_keys`, `outbox_events`, `processed_events`, `event_handler_failures`, `erasure_ledger`, `health_samples`, `health_traffic`, `incidents`, `incident_updates`, `platform_modules`, `feature_flags`, `feature_flag_targets`, `platform_providers`, `platform_settings`, `system_email_templates`, `system_email_versions` (M34, [Operator console §F](modules/operator-console/specification.md#f-database-design)), `inbound_deliveries` (M12, [Platform §18](modules/platform/specification.md#18-inbound-ledger-b7-req-plt-026)). The command owner defines key scope and result semantics. The producer owns the event contract; the consumer owns the effect |
| Integrations (MOD-INT, from M13) | `integration_connections`, `integration_credentials`, `integration_account_routes`, `integration_oauth_states`, `integration_sync_runs`, `api_keys`, `webhook_subscriptions`, `webhook_deliveries` ([specification](modules/integrations/specification.md#f-database-design)) |
| Acquisition (MOD-ACQ, from M13) | `capture_sources`, `capture_field_mappings`, `lead_submissions`, `capture_forms`, `capture_form_versions` ([specification](modules/acquisition/specification.md#f-database-design)) |
| Automation (MOD-AUT, from M20) | `automation_rules`, `automation_rule_versions`, `automation_runs`, `automation_run_steps`, `automation_schedule_marks`, `routing_settings`, `routing_rules`, `routing_states` ([specification](modules/automation/specification.md)) |
| Billing (MOD-BIL, from M24) | `billing_plans`, `billing_plan_versions`, `billing_addons`, `billing_coupons`, `billing_coupon_plans` (no tenant, read-only to the application; written by `folio_operator`, D217, D218), `billing_redemptions`, `subscriptions`, `subscription_addons`, `usage_meters`, `billing_events`, `billing_invoices`, `billing_payments`, `billing_refunds`, `billing_disputes`, `billing_erased_revenue` (no tenant), `subscription_events` ([specification](modules/billing/specification.md#f-database-design)) |
| Files (MOD-FIL, from M17) | `files` ([specification](modules/files/specification.md#f-database-design)) |
| Sales operations (MOD-SOP, from M21) | `products`, `quotes`, `quote_lines`, `quote_share_links`, `quote_number_sequences`, `sales_targets` ([specification](modules/sales-operations/specification.md#f-database-design)) |
| Conversations (MOD-COM, from M18) | `channel_accounts`, `inboxes`, `inbox_channels`, `inbox_members`, `conversations`, `conversation_participants`, `conversation_links`, `messages`, `message_attachments`, `message_delivery_events`, `message_templates`, `conversation_assignments`, `channel_sync_states`, `channel_consents`, `channel_consent_events` ([specification](modules/conversations/specification.md#f-database-design)) |
| Calendar (MOD-CAL, from M26) | `meetings`, `meeting_attendees`, `availability`, `calendar_links`, `calendar_events`, `busy_blocks`, `booking_addresses`, `booking_pages`, `booking_links` ([specification](modules/calendar/specification.md#f-database-design)) |
| Marketing (MOD-MKT, from M27) | `segments` ([specification](modules/marketing/specification.md#f-database-design)); campaigns and their tables are not built |
| Support (MOD-SUP, from M28) | `tickets`, `ticket_events`, `sla_policies`, `business_hours` ([specification](modules/support/specification.md)) |

Analytics and Health own no tables. Aggregates, relationships, lifecycles and invariants (`BR-*`) are in the [domain model](architecture/domain-model.md).

## Rules for engineers

### Common conventions
UUID primary keys. `timestamptz` `created_at`/`updated_at` on mutable rows. `workspace_id NOT NULL` on tenant records, with `unique(workspace_id, id)` for composite references. Money is `numeric(18,2)` and non-negative. Business entities have explicit archive timestamps; history and audit are append-only. Migrations land only in their owning milestone. Every tenant FK includes `workspace_id`. Use restrictive deletes unless join-only cleanup is explicitly safe. Apply the bounds and normalization in [validation-standards.md](validation-standards.md), and validate numeric scale before insert.

### Columns

Each module specification's section F is the single source for its tables' columns, types, nullability and constraints (D40, V-19). This document keeps the conventions, ownership and index rules.

| Owner | Columns defined in |
|---|---|
| Identity | [Identity §F](modules/identity/specification.md#f-database-design-as-built) and `packages/database/src/schema/auth.ts` |
| Tenancy | [Tenancy §F](modules/tenancy/specification.md#f-database-design) |
| Audit | [Audit §F](modules/audit/specification.md#f-database-design) |
| Customers | [Customers §F](modules/customers/specification.md#f-database-design) |
| Leads | [Leads §F](modules/leads/specification.md#f-database-design) |
| Sales | [Sales §F](modules/sales/specification.md#f-database-design) |
| Engagement | [Engagement §F](modules/engagement/specification.md#f-database-design) |
| Reliability | [Platform §4, §7, §10](modules/platform/specification.md) |

### Constraints
- Lead converted-record FKs are added in M05, after deals exist.
- Contacts: partial `unique(workspace_id, normalized_email) WHERE archived_at IS NULL AND normalized_email IS NOT NULL`.
- Deal contacts: unique pair, and a partial unique primary per deal.
- Stages: composite `unique(workspace_id, pipeline_id, id)` with a matching deal FK.
- Activities and tasks: `CHECK num_nonnulls(lead_id, contact_id, company_id, deal_id) = 1`.
- History: unique deal/sequence for deterministic order.
- Onboarding task: unique source deal (nullable source field added in M07).
- Stage minimums and active membership are validated transactionally.
- RLS on every tenant table, including join tables, with the bootstrap exception described in [architecture](architecture.md#tenant-isolation-in-the-database).

### Ownership in code
Drizzle definitions live in `packages/database/src/schema/<context>.ts`. The migration tool reads all owner files to keep one ordered journal; application code imports only its owner's schema export. Domain invariants live in owner services; durable checks live in migrations. Shared database code holds connection, transaction and storage mechanics only.

Composite tenant FKs are mandatory, including between contexts. An FK enforces integrity but grants no read or write entitlement; use the owner's public operation to check a referenced resource. When a use case spans owners, document its lock order and include a rollback test. Business-context SQL never queries foreign base tables. A provider-owned view or read projection exposes only the fields and scope its contract requires.

### Index candidates
Leads (workspace, status, created_at, id); contacts normalized email; deals (workspace, pipeline, stage, sort_order, id), active partial; deals (workspace, owner, created_at, id); tasks (workspace, assignee, due_at); history (workspace, deal, sequence); pending reminders by remind_at; pending outbox by available_at. Search GIN/trigram indexes come in M08, based on query plans. No redundant indexes on unique keys. Verify with `EXPLAIN (ANALYZE, BUFFERS)` on seeded non-production data.

### Migrations
Additive by default. If an applied migration needs correction, add a forward migration. There is no down-migration command. Production migrations use expand/backfill/contract ([architecture](architecture.md#operations)).
