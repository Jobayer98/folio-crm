# Database design

Status: Proposed. 4 of 24 tables built (Identity, M02). The rest are added in the milestone that needs them.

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
| Identity | `password_reset_tokens`, `email_verification_tokens` | Single-use, expiring links (stored only as hashes) | M02 | ✅ |
| Tenancy | `workspaces` | A customer's CRM space: name, currency, timezone | M03 | — |
| Tenancy | `workspace_memberships` | Who belongs to which workspace, with which role | M03 | — |
| Tenancy | `teams`, `team_members` | Teams and which members manage them | M03 | — |
| Tenancy | `invitations` | Pending email invitations | M03 | — |
| Audit | `audit_logs` | Who changed what, when (redacted) | M03 | — |
| Customers | `companies`, `contacts` | Customer organizations and people | M04 | — |
| Leads | `leads` | Prospects before conversion | M04 | — |
| Sales | `pipelines`, `pipeline_stages` | Configurable sales pipelines and their stages | M05 | — |
| Sales | `deals`, `deal_contacts` | Opportunities and the contacts on them | M05 | — |
| Sales | `deal_stage_history` | Every stage change, for history and reports | M05 | — |
| Engagement | `activities` | Logged calls, emails, meetings and notes | M06 | — |
| Engagement | `tasks`, `reminders` | Follow-up tasks and their scheduled reminders | M06 | — |
| Reliability | `idempotency_keys` | Makes retried commands (such as conversion) safe | M05 | — |
| Reliability | `outbox_events` | Events waiting to be processed by the worker | M05 | — |
| Reliability | `processed_events` | Stops the worker processing the same event twice | M07 | — |

There are no custom-field tables or free-form JSON value columns in the MVP.

## Who owns which tables

| Owner | Owned tables |
|---|---|
| Identity | `users`, `auth_sessions`, `password_reset_tokens`, `email_verification_tokens` |
| Tenancy | `workspaces`, `workspace_memberships`, `teams`, `team_members`, `invitations` |
| Customers | `companies`, `contacts` |
| Leads | `leads` |
| Sales | `pipelines`, `pipeline_stages`, `deals`, `deal_contacts`, `deal_stage_history` |
| Engagement | `activities`, `tasks`, `reminders` |
| Audit | `audit_logs` |
| Reliability infrastructure | `idempotency_keys`, `outbox_events`, `processed_events`. The command owner defines key scope and result semantics. The producer owns the event contract; the consumer owns the effect |

Analytics and Health own no tables. Aggregates, relationships, lifecycles and invariants (`BR-*`) are in the [domain model](architecture/domain-model.md) (Phase 2 draft). Accepted additions, made in their milestones and not yet in the tables above: `workspaces.currency_locked_at` (D27) and workspace erasure states (D25).

## Rules for engineers

### Common conventions
UUID primary keys. `timestamptz` `created_at`/`updated_at` on mutable rows. `workspace_id NOT NULL` on tenant records, with `unique(workspace_id, id)` for composite references. Money is `numeric(18,2)` and non-negative. Business entities have explicit archive timestamps; history and audit are append-only. Migrations land only in their owning milestone. Every tenant FK includes `workspace_id`. Use restrictive deletes unless join-only cleanup is explicitly safe. Apply the bounds and normalization in [validation-standards.md](validation-standards.md), and validate numeric scale before insert.

### Fields beyond common IDs

| Table | Essential fields |
|---|---|
| users | normalized_email unique, password_hash, name, verified_at |
| auth_sessions | user_id, family_id, refresh_hash unique, expires_at, revoked_at, replaced_by |
| password_reset_tokens, email_verification_tokens | user_id, token_hash unique, expires_at, consumed_at |
| workspaces | name, currency, timezone |
| workspace_memberships | user_id, role, status; unique workspace/user |
| teams, team_members | name; team_id, membership_id, is_manager; unique team/member |
| invitations | email, role, token_hash, expires_at, status, invited_by |
| audit_logs | actor_membership_id (nullable for system), action, entity_type/id, redacted changes JSONB |
| companies | name, domain, industry, phone, website, address, owner_membership_id, archived_at |
| contacts | company_id nullable, first/last_name, email, normalized_email, phone, job_title, owner, archived_at |
| leads | first/last_name, email, phone, company_name, source, status, owner, disqualification_reason, converted_at, converted contact/company/deal IDs |
| pipelines, pipeline_stages | name, archived_at; pipeline_id, name, category, position, probability, archived_at |
| deals | pipeline_id, stage_id, company_id nullable, title, amount, owner, expected_close_date, closed_at, closing_amount, lost_reason, version, sort_order, archived_at |
| deal_contacts | deal_id, contact_id, relationship_role, is_primary |
| deal_stage_history | deal_id, from_stage_id nullable, to_stage_id, changed_by, changed_at, sequence, closing category/amount/reason snapshot |
| idempotency_keys | actor, operation, key, fingerprint, result JSONB; unique scoped key |
| outbox_events | type, payload JSONB, status, attempts, available_at, lease_until, published_at |
| activities | type, subject, description, occurred_at, created_by, four nullable target FKs |
| tasks | title, description, assigned_to, due_at, priority, status, completed_at, four target FKs |
| reminders | task_id, remind_at, generation, status, sent_at, attempts |
| processed_events | event_id, handler, processed_at; unique event/handler |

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
