# MOD-PLT Platform reliability: specification

Status: Sections 1–6 approved 2026-12-04 (D32); sections 7–9 approved 2026-12-04 (D35); section 11 added by TA-3 (D36). Section 10 approved 2026-12-04 (D37). Section 10 built 2026-12-23 (D193). Sections 12–19 (post-MVP building blocks B1–B8) added 2026-12-20 by session S1 (D116, accepted by the owner in D117).
Purpose: the technical services every module relies on: database access and transactions, tenant context, request identity, idempotency and rate limiting, then later outbox, jobs, email delivery and workspace erasure.
Depends on: [module index](../README.md), [architecture](../../architecture.md) (tenant isolation, background jobs, operations), [event catalog](../../architecture/event-catalog.md), [security](../../security.md), decisions D01, D07, D22, D23, D25–D27, D29.
Authoritative for: `REQ-PLT-*`, `BR-PLT-*`, the unit-of-work, tenant-context, idempotency and rate-limit contracts, and the erasure purge order. Acceptance criteria: [acceptance-criteria.md](acceptance-criteria.md).

## In plain terms

Platform is the plumbing. It gives each process one shared set of database connections, runs each piece of work in one database transaction with the right workspace walls in place, stamps every request with an ID that support can trace, makes retried commands safe, and limits abuse. Later it will also deliver email, run background jobs and carry out workspace erasure. It contains no business rules: those stay with the modules that own them.

## A. Overview

| | |
|---|---|
| Module | MOD-PLT: `packages/database` (pool, unit of work, migrations), shared API infrastructure under `apps/api/src/platform`, `apps/worker` |
| Release | MVP-supporting. M03: sections 1–6. M05–M07: sections 7–9. Pre-customer: section 10 |
| In scope | Connection pool, unit of work, tenant and user context, bootstrap access, request context and IDs, idempotency, rate limiting; later outbox, relay, processed events, jobs, email adapter, erasure runner, purge jobs |
| Out of scope | Any business decision: who may do what, what to audit, what an event means, who receives an email |
| Owned data | `idempotency_keys` (M03), `outbox_events` (M05), `processed_events` (M07), erasure ledger (pre-customer), `inbound_deliveries` (M12) |

## B. Functional requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-PLT-001 | One PostgreSQL pool and one Redis command client per process, configured once and injected; no module creates its own (D22) | M03-C02 |
| REQ-PLT-002 | A unit of work runs a function in one transaction, sets transaction-local context (workspace, user, invitation lookup) and lets other modules join the same transaction | M03-C02 |
| REQ-PLT-003 | Every API request gets a request ID, returned in `X-Request-Id` and used in error bodies, logs, audit entries and event correlation | M03-C03 |
| REQ-PLT-004 | Idempotent commands store their result under a scoped key; a repeat returns it; a different body with the same key is refused | M03-C01 |
| REQ-PLT-005 | A shared rate limiter with fixed windows, accurate `Retry-After`, hashed keys and a fail-closed option | M03-C01 |
| REQ-PLT-006 | Pre-membership access (listing one's workspaces, creating a workspace, looking up an invitation) works without bypassing RLS (D31, proposed) | M03-C01 |
| REQ-PLT-010 | Transactional outbox, relay, queues, processed-event deduplication, retries and replay | M05–M07 (outline §7) |
| REQ-PLT-011 | Email adapter: local Mailpit, then a provider (D11, D26) | M07 (outline §8) |
| REQ-PLT-012 | Purge jobs for expired platform and identity rows | M07 (outline §9) |
| REQ-PLT-013 | Workspace erasure runner, ledger with external copy, and restore re-application (D25, W10) | Pre-customer (§10) |
| REQ-PLT-014 | Generic query compiler for owner modules (TA-3, D36) | M08-C01 (§11) |
| REQ-PLT-020 | Every command runs as a principal of kind `MEMBER`, `SYSTEM`, `INTEGRATION` or `AUTOMATION`; non-members carry a delegable permission ceiling and a visibility kind; audit entries and events record kind and identifier (D105) | M12-C01 (§12) |
| REQ-PLT-021 | Participant registry: lower modules define kinds, higher modules register at start-up, start-up fails on a missing participant (D106) | M12-C02 (§13) |
| REQ-PLT-022 | Blob store port with workspace-prefixed keys, a local-disk adapter and prefix deletion (D109) | M12-C06 (§14) |
| REQ-PLT-023 | Safe HTTP client: the only outbound HTTP path, with host allowlists, address checks, pinning, limits, throttling and a circuit breaker (D110) | M12-C05 (§15) |
| REQ-PLT-024 | Secret vault with envelope encryption, a versioned environment key and rotation by re-wrapping (D110, D115) | M12-C04 (§16) |
| REQ-PLT-025 | Public endpoint guard: limits before body, body cap, raw body, opaque targets, uniform errors, no ambient authentication (D110) | M12-C03 (§17) |
| REQ-PLT-026 | Inbound ledger: store, acknowledge, then process; repeats change nothing; unresolved deliveries readable only by key | M12-C03 (§18) |
| REQ-PLT-027 | Condition engine over the query compiler for single-record checks and batched selection (D108) | M12-C07 (§19) |

## 1. Pool and unit of work (REQ-PLT-001, 002)

- One `pg.Pool` per process, sized by `DB_POOL_MAX` (already validated, 1–20). The sum of all processes' maxima plus a reserve for migrations and administration must stay below PostgreSQL's `max_connections`. The deployment document records the numbers.
- One ioredis client per process for commands and rate limits. BullMQ gets its own connections when it ships (M07), because blocking commands need dedicated ones.
- Existing pool settings stay: 5 s connect timeout, 15 s statement timeout, 5 s lock timeout.
- **Unit of work.** `uow.run(context, fn)` opens a transaction (READ COMMITTED), applies the context with `set_config(name, value, true)`, runs `fn(tx)` and commits, or rolls back on any error. Participants called inside `fn` receive the same `tx` and never open their own transaction. Nested `run` calls join the outer transaction.
- **Retries.** Only for operations marked retry-safe, on serialization failures or deadlocks: at most 3 attempts with jittered backoff (*settled by this specification, D32*). Never retried after a network call, because none are allowed inside a transaction.
- No network calls inside `fn`. Post-commit work is registered with `uow.afterCommit(callback)` and runs only if the commit succeeds.

## 2. Context and bootstrap access (REQ-PLT-002, 006)

Transaction-local settings, applied by the unit of work only from verified sources (the pipeline's actor context or the authenticated user):

| Setting | Set when | Used by RLS for |
|---|---|---|
| `app.workspace_id` | A request or job acts inside a workspace | Every tenant table: `workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid` |
| `app.user_id` | An authenticated user acts before or across memberships | `workspace_memberships` SELECT of their own rows; `workspaces` SELECT of workspaces they actively belong to; user-scoped idempotency rows |
| `app.invitation_token_hash` | An invitee previews or accepts an invitation | `invitations` SELECT and UPDATE of the single row with that hash |
| `app.event_id` | The worker processes a global event, which has no workspace (D86) | `outbox_events` SELECT, and that event's own `processed_events` and `event_handler_failures` rows, all with `workspace_id IS NULL`. Never combined with another setting |
| `app.system_job` | A named background job looks for work across workspaces (D87). `due-reminders` and `purge-expired` (D90) exist | `due-reminders`: `reminders` SELECT of due Scheduled rows. `purge-expired`: `idempotency_keys` SELECT and DELETE of rows older than 24 hours. Nothing else. Never combined with another setting |

**D31 (accepted): bootstrap through context-keyed RLS policies.** The architecture currently calls for "narrowly scoped privileged operations" for the three pre-membership cases. Policies keyed on the settings above achieve the same without any privileged role or `SECURITY DEFINER` function:

1. **Create a workspace:** the service generates the workspace ID, sets `app.workspace_id` to it, then inserts the workspace and the Owner membership. Normal RLS `WITH CHECK` passes. No bypass.
2. **List my workspaces:** policies allow a user to read their own memberships, and the workspaces where they hold an Active one.
3. **Look up an invitation:** a policy allows reading the one row whose `token_hash` matches the transaction setting, so the token itself is the key.

If no setting is present, every policy denies (fail closed). `app.user_id` and `app.invitation_token_hash` are set only for these three pre-membership operations, never alongside `app.workspace_id` in ordinary workspace requests. The app role has no `BYPASSRLS` and owns no table, so RLS always applies to it. Tenancy specification section F was updated accordingly (D32).

## 3. Request context (REQ-PLT-003)

- On entry, the API creates a request ID (UUID v4). It adopts an inbound `X-Request-Id` only from a trusted proxy (D23) and only if it matches `^[A-Za-z0-9-]{8,64}$`.
- Every response carries `X-Request-Id`. Every error body uses the same ID (replacing today's per-error random ID, finding F19). Audit entries store it; events copy it to `correlationId`.
- Until structured logging lands (M09-C02), any log line about a request includes the ID and never includes bodies, cookies or tokens.

## 4. Idempotency (REQ-PLT-004)

| Rule | Value |
|---|---|
| Header | `Idempotency-Key`, 1–64 characters `[A-Za-z0-9_-]` (a UUID is recommended). Required where an operation says so (first: `createWorkspace`; later: `convertLead`) |
| Scope | `USER` scope for pre-membership operations (key unique per user and operation); `MEMBERSHIP` scope inside a workspace; `API_KEY` scope for the public API, per key (D182) |
| Fingerprint | SHA-256 of the canonical JSON of the validated, normalized input plus path parameters |
| Stored result | HTTP status and JSON body only (no headers or cookies) |
| Retention | 24 hours from creation (*settled by this specification, D32*). After purge, the same key runs as new |
| Replay | Re-check that the caller is still allowed (verified user; active member with the permission), then return the stored result |

**Table `idempotency_keys`:** `id` uuid PK; `workspace_id` uuid null (null only for `USER` scope); `scope_kind` text (`USER`, `MEMBERSHIP`, `API_KEY`); `scope_id` uuid; `operation` text; `key` text; `fingerprint` char(64); `response_status` smallint; `response_body` jsonb; `created_at`. Unique `(scope_kind, scope_id, operation, key)`. Check: `workspace_id` null exactly when `scope_kind = 'USER'`. RLS: workspace rows by `app.workspace_id`; user rows by `app.user_id`.

**Algorithm.** Inside the command's unit of work: (1) take `pg_advisory_xact_lock` on a hash of scope, operation and key, so concurrent duplicates wait; (2) look up the key: if found with the same fingerprint, return its result after the access re-check; if found with a different fingerprint, fail with 409 `IDEMPOTENCY_CONFLICT`; (3) otherwise run the command and insert the key row with its result in the same transaction. A failed command leaves no key row (AC-TEN-002). A missing required key returns 400 `IDEMPOTENCY_KEY_REQUIRED`.

## 5. Rate limiting (REQ-PLT-005)

- `limit({key, max, windowSeconds, failClosed})` on Redis using an atomic increment with expiry (the same script Identity uses today).
- `Retry-After` is the key's remaining time to live, not the full window (fixes Identity gap I-4).
- Keys containing personal data (emails) are hashed with SHA-256 before use.
- `failClosed: true` returns 503 when Redis is unavailable; abuse-sensitive operations (auth, workspace creation, invitations, erasure) must use it.
- `failClosed: false` keeps the same limit while Redis is unavailable, counted inside the process (at most 10,000 windows).
- The general limit, `API_RATE_LIMIT_PER_MINUTE` (300), counts every signed-in request of a user where Identity recognizes the session (D95).
- Client address for per-address limits comes from the trusted-proxy rule (D23); before D23 is implemented, the socket address is used, as today.
- Identity moves onto this limiter when convenient; no behaviour change except accurate `Retry-After`.

## 6. Data and access summary (M03)

| Role | Purpose | Notes |
|---|---|---|
| `folio_migrator` | Owns all tables; runs migrations | Existing |
| `folio_app` | API and worker runtime | Existing. No ownership, no `BYPASSRLS`, INSERT and SELECT only on `audit_logs` |
| `folio_erasure` | Erasure runner | SELECT and DELETE on tables with a workspace, only for the one whose ledger entry is open (§10). Created by `infrastructure/postgres/erasure-role.sql` |
| `folio_operator` | Operator console | No right on any customer table; its rights are listed in [Operator console §F](../operator-console/specification.md#what-the-operator-role-may-read). Created by `infrastructure/postgres/operator-role.sql`; cannot sign in while `OPERATOR_DB_PASSWORD` is empty |

## 7. Outbox, relay and processed events (REQ-PLT-010, M05–M07)

**Tables**

| Table | Columns | Rules |
|---|---|---|
| `outbox_events` | `id` (= event ID), `workspace_id` (null only for global identity events and for `platform.inbound-received.v1` of an unresolved delivery, §18), `actor_kind`, `actor_id`, `causation_depth`, `origin_run_id` (§12), `type`, `version`, `occurred_at`, `actor_membership_id`, `correlation_id`, `payload` jsonb, `status` (`PENDING`, `PUBLISHED`), `available_at`, `lease_until`, `publish_attempts`, `published_at` | Payload at most 16 KiB, IDs and minimal facts only ([event catalog](../../architecture/event-catalog.md)). Index `(status, available_at)` |
| `processed_events` | `event_id`, `handler`, `workspace_id`, `processed_at` | Unique `(event_id, handler)`. Written in the same transaction as the handler's effect |
| `event_handler_failures` | `event_id`, `handler`, `workspace_id`, `attempts`, `last_error_code`, `failed_at` | One row when a handler exhausts its retries; deleted by an authorized replay |

**Producing.** `outbox.add(uow, {type, version, payload})` inserts a `PENDING` row in the producer's unit of work, taking `workspace_id`, actor and correlation ID from the context. If the transaction rolls back, the event never existed.

**Relaying.** A relay loop in the worker, every second (*settled by this specification, D35*):

1. In a short transaction, claim up to 100 rows `WHERE status = 'PENDING' AND available_at <= now() AND (lease_until IS NULL OR lease_until < now())`, ordered by `occurred_at`, `FOR UPDATE SKIP LOCKED`, setting `lease_until = now() + 30 s`; commit.
2. For each row and each handler registered for its type, add a BullMQ job with ID `<eventId>.<handler>` (BullMQ refuses `:` in a job ID, D86) and data `{eventId, handler, workspaceId}`. BullMQ ignores a job ID it already holds.
3. Mark the row `PUBLISHED`. If publishing fails (Redis down), leave the row; the lease expires and step 1 picks it up again. `publish_attempts` is counted for monitoring only.

**Consuming.** A handler job: (1) opens a unit of work with `app.workspace_id` from the job data; (2) re-reads the outbox row by event ID **under RLS**, so a tampered workspace ID finds nothing and the job ends as failed (tenant context comes from the persisted row, [architecture](../../architecture.md#tenant-isolation-in-the-database)); (3) if `(eventId, handler)` is already in `processed_events`, ends successfully; (4) otherwise runs the handler's effect and inserts the marker in the same transaction. A handler that needs a network call (email) follows §8 and never holds the transaction open across the call.

**Retries and failures.** At most 5 attempts per job with exponential backoff and jitter, starting at 5 s and capped at 5 minutes (*settled by this specification, D35*). After the last attempt the worker writes an `event_handler_failures` row and an operational log line with the request and event IDs. Failed jobs stay visible; an authorized operator replay (CLI in the MVP, audited as a system action) deletes the failure row and re-adds the job.

**Reconciliation.** Every 5 minutes (*settled by this specification, D35*), the relay re-adds jobs for `PUBLISHED` events older than 10 minutes that have a registered handler with neither a `processed_events` marker nor a failure row. Because the job ID is stable, a job still queued is not duplicated.

**Roles and isolation.** The relay connects as a separate role `folio_relay` with SELECT and UPDATE on `outbox_events` and SELECT on `processed_events` and `event_handler_failures`, plus DELETE of finished events and markers older than 30 days (D90), through policies granting that role cross-workspace access to those three tables only. It never reads business tables. Handlers run as `folio_app` under normal RLS. Global identity events (no workspace) are read by their handler through a context-keyed policy on the event ID, as in D31.

**Queues.** BullMQ on the existing Redis with AOF persistence and `noeviction`. `events` and `jobs` have 5 slots each; `long-jobs`, for work of minutes such as imports, has 2 of its own, so reminders and emails never wait for it (D204). A job that cannot begin yet gives up its slot and runs again later, which uses up no attempt. Completed job records are kept for 24 hours so that duplicate job IDs are ignored; after that, `processed_events` prevents duplicate effects. Separate Redis connections for BullMQ (§1).

**Ordering.** None guaranteed. Handlers must be correct in any order (the [event catalog](../../architecture/event-catalog.md) states this per event).

## 8. Email delivery (REQ-PLT-011, local M03, provider M07)

- **Port.** `MailSender.send({to, subject, text, html, idempotencyKey}) → {providerMessageId}`. Adapters: Mailpit (development and tests), and SMTP for any provider (D88; the provider itself is open, D11). Production refuses to start the Mailpit adapter, a provider without a login, or an unencrypted connection.
- **Content.** The owning module composes the message from its own template: a plain-text part and a simple HTML part with every variable HTML-escaped. No tracking pixels or link rewriting (CAP-021). The sender address comes from configuration.
- **Timeouts.** 10-second request timeout; failures throw and the job retries (§7).
- **Secret-bearing mail (D26).** The owner's delivery handler runs three steps, never holding a transaction during the send: (1) a short transaction mints the secret, stores its hash and invalidates earlier links for the same purpose; (2) the send; (3) a short transaction records the `processed_events` marker. A failure between (2) and (3) causes a retry, a second email with a newer link, and an invalid first link (accepted under D26).
- **Provider idempotency.** When the provider supports an idempotency key, the adapter passes `<eventId>.<handler>`, the same for every attempt; otherwise duplicates are possible (D07).
- **Bounces and complaints.** Not handled in the MVP; recorded as a Post-MVP item with CAP-053.

## 9. Scheduled work and purge jobs (REQ-PLT-012, M07)

- **Scheduler.** `jobs.schedule({name, runAt, data, jobId})` adds a delayed BullMQ job; `jobs.repeat({name, cron})` registers a repeatable job. Owners own their handlers and their reconciliation (for example, Engagement re-schedules due reminders).
- **Purges.** A daily job at 03:00 UTC (*settled by this specification, D35*) calls each owner's registered `purgeExpired(limit)` in batches of 1,000 rows per transaction. Periods (*settled by this specification, D35*):

| Data | Owner | Purged when |
|---|---|---|
| Idempotency keys | PLT | 24 hours after creation |
| Auth sessions | IDN | 30 days after expiry or revocation |
| Verification and reset tokens | IDN | 30 days after expiry or consumption |
| Outbox events | PLT | 30 days after publication, once every registered handler has a marker |
| Processed-event markers | PLT | 30 days after processing, once their event is gone (D90) |
| Handler failure rows | PLT | Never automatically; removed by replay or by operator decision |

Audit entries, business records and history are never purged except by workspace erasure (§10).

## 10. Workspace erasure runner (REQ-PLT-013; pre-customer chore)

Implements D25 and W10 ([WF-17](../../workflows/workspace-lifecycle.md#wf-17--workspace-suspension-and-erasure)). Tenancy owns the request and cancellation; Platform owns the run.

Built in M11-C02 (D193).

**Ledger.** Table `erasure_ledger` (Platform-owned, not tenant data, no RLS; readable and writable only by `folio_erasure` and the migration role; the operator console may read ID and times of completed entries): `workspace_id` (PK, no foreign key), `requested_by_user_id`, `registered_at` (from 0089), `requested_at`, `started_at`, `completed_at`, `current_step`, `attempts`, `last_error_code`. It holds no names or customer data.

**External ledger copy.** Each completed entry (workspace ID and times only) is also added to the file `ERASURE_LEDGER_FILE`, one JSON line each, on a volume of its own outside the database. `backup.sh` copies it next to the dumps and never deletes it. Reason: a ledger restored from an old backup would lack later erasures, which would then come back. The restore uses this file (D37).

**Run.**

1. When Tenancy accepts a request, Platform schedules the job `platform.erase-workspace` (ID `erasure-<workspaceId>`) at `erasure_due_at`. An hourly check also finds due and unfinished workspaces without a job.
2. **Start.** In one transaction locking the workspace row: confirm the status is still `ERASURE_REQUESTED` and the due time has passed, set `erasure_started_at` (TA-4), and insert the ledger row. From this point cancellation is refused. If the status is `ACTIVE`, the request was cancelled and the job ends.
3. **Purge.** Run each registered `erasure-purger` as role `folio_erasure` with `app.workspace_id` set. Order: each purger names what must be gone before it (`after`, §13); the workspace's own purger runs last (`last`). A purger deletes at most 1,000 rows per transaction, cascades included, until none remain, so it can be repeated safely. `current_step` records progress; a restart resumes there. `prepare(workspaceId)` runs once first, outside any transaction (external revocation; its failure never stops the erasure) (D153). Stored files go after the rows.
4. **Verify.** Look in every table of the catalog that has a `workspace_id`, and in the file store. Anything left fails the run with `ROWS_REMAIN`, and the next attempt starts from the beginning.
5. **Complete.** Add the entry to the file, then set `completed_at` and tell Tenancy, which emails the requesting user through Identity; Platform imports no module (D27; V-07, D40). User-scoped idempotency rows that mention the workspace expire within 24 hours (§9; V-13).

**Failures.** A failing step retries with backoff (as §7). After the fifth attempt it raises the operator alert `ErasureFailing`, and the hourly check tries again. The workspace stays inaccessible meanwhile. Queued jobs for the workspace (reminders, events) find no rows and end without effect.

**Rights.** `folio_erasure` reads and deletes only rows of the workspace named in the transaction, and only while that workspace's ledger entry is open. It cannot change or add tenant rows. **Every new table with a `workspace_id` needs the `<table>_erasure` policy, the grant and a purger**; a database test and TC-PLT-012 fail without them.

**Restore.** After any database restore, before traffic is allowed: run `node apps/worker/dist/reapply-erasures.js`. It erases again every workspace listed in the file, and exits with 1 when the file is not set, cannot be read or an erasure fails; then nothing may be started. `infrastructure/release/restore.sh` does this.

**Backups.** Erased data remains in encrypted backups until they age out (30 days). Customer-facing terms must say so (D25).

**TA-4 (approved, D37; applied to the Tenancy specification).** Add `erasure_started_at` (timestamptz, null) to `workspaces`; `cancelErasure` returns 409 `ERASURE_STARTED` once it is set. Tenancy also emails the Owner a confirmation when erasure is requested, naming the due time and how to cancel. The waiting-period length is still `[OPEN]` (W10).

## 11. Query compiler (REQ-PLT-014)

Added by TA-3 (D36). A business-free library used by owner modules to run [Analytics](../analytics/specification.md) filters on their own tables.

- **Input.** A descriptor set from the owner (field key, type, operators, sortable, and a trusted SQL expression built in the owner's code) and a request (filter tree, sort, limit, cursor, archived flag).
- **Validation.** BR-ANL-001, 002 and 006: structural limits, allowlisted fields and operators, value types, escaped text; errors name the failing node's path.
- **Compilation.** Parameterized SQL only. The owner's mandatory conditions (workspace, visibility scope, archived rule) are combined with AND outside the user's tree (BR-ANL-003). Keyset pagination with `id` as the final tie-breaker and explicit null ordering (BR-ANL-004).
- **Cursors.** Opaque, holding workspace, filter-and-sort fingerprint, last sort values and ID; rejected on mismatch (BR-ANL-005).
- **Never** accepts SQL, column names or expressions from a request. Tested by TC-PLT-011 (compiler unit and injection fixtures).

## 12. Principal kinds (B1, REQ-PLT-020)

**Contract** (shape; Tenancy owns it because it resolves actors today):

```ts
type Principal =
  | { kind: "MEMBER"; workspaceId: string; membershipId: string; userId: string; role: WorkspaceRole } // = today's ActorContext
  | { kind: "SYSTEM"; workspaceId: string; job: SystemJobName }
  | { kind: "INTEGRATION"; workspaceId: string; id: string; source: "CONNECTION" | "API_KEY"; ceiling: ReadonlySet<Permission>; visibility: "WORKSPACE" | "NONE"; label: string }
  | { kind: "AUTOMATION"; workspaceId: string; id: string; ruleVersionId: string; runId: string; ceiling: ReadonlySet<Permission>; visibility: "WORKSPACE" | "NONE"; label: string };
```

- **Expand, don't rewrite.** `ActorContext` stays as the `MEMBER` variant, so the existing call sites do not change. Only commands that a non-member may call (named in S5, S8 and S9; the first is Leads' create command) accept `Principal`. A function that accepts only `ActorContext` cannot be reached by an integration, and the type checker enforces it.
- **Authorization.** `can(principal, permission)`: `MEMBER` uses the role matrix, unchanged. `INTEGRATION` and `AUTOMATION`: allowed only when the permission is in the ceiling **and** is delegable. `SYSTEM` is never checked through `can`: system jobs call functions written for them, as today.
- **Delegable permissions (owner decision, D117).** Listed in the Tenancy specification, section I: `leads.create`, `leads.read`, `leads.update`, `leads.assign`, `contacts.create`, `contacts.read`, `contacts.update`, `companies.create`, `companies.read`, `companies.update`, `deals.create`, `deals.read`, `deals.update`, `activities.log`, `activities.read`, `activities.update`, `tasks.create`, `tasks.read`, `tasks.update`. Every other permission, including any added later, is not delegable unless its own specification says so.
- **Ceiling at creation.** The module that creates a non-member principal (INT for connections and keys, AUT for rules) sets its ceiling. It must be a subset of the creator's own permissions at that moment, and `visibility: "WORKSPACE"` may only be granted by a creator whose own visibility is workspace-wide (Owner or Admin). This is the rule D111 states for automation, applied to integrations too.
- **Visibility.** `visibilityScope(principal)` returns the existing scope description for members. For non-members it returns workspace-wide or none. `NONE` lets a principal create records and read nothing it did not create in the same command (enough for lead capture).
- **Owner of created records.** A non-member principal never owns a record. A command called by one must receive an explicit owner or leave the record unassigned; which applies is the owning specification's rule (lead-capture plan F3).
- **Resolution and recheck.** Tenancy defines a participant kind `principal-resolver` (B2). INT registers one for API keys and connections; AUT for rule versions. Each offers `resolve(tx, credentialOrRow)` and `reconfirm(tx, principal)`. Every command reconfirms the principal in its unit of work, as `reconfirmActor` does for members.
- **Audit (AUD change).** `audit_logs.actor_type` accepts `INTEGRATION` and `AUTOMATION`. New nullable columns `actor_id uuid` (the connection, key or rule ID; no foreign key, so an entry outlives its actor, as for `entity_id`) and `actor_label text` (at most 100 characters, a snapshot such as "Meta Lead Ads · Page Acme", never a secret). Checks: `actor_membership_id` set exactly for `MEMBER`; `actor_id` and `actor_label` set exactly for `INTEGRATION` and `AUTOMATION`. For automation, `request_id` carries the run ID as correlation. The `AuditActor` union gains the two kinds.
- **Events (envelope change).** `outbox_events` gains `actor_kind text not null` (backfilled: `MEMBER` where `actor_membership_id` is set, else `SYSTEM`), `actor_id uuid null`, `causation_depth smallint not null default 0` and `origin_run_id uuid null`. The envelope adds `actorKind`, `actorId`, `causationDepth` and `originRunId`. This is additive: consumers ignore fields they don't use, and no event version changes.
- **Rate limits.** Requests authenticated by an API key are limited per key, with the limit set in S5. The general per-user limit (Platform §5) is unchanged for members.

**Migration (expand only).** Add the nullable columns; backfill `actor_kind` in batches of 10,000 rows; then set it `NOT NULL`. Replace the `audit_logs_actor_type` and `audit_logs_actor` checks by adding the new ones `NOT VALID`, validating them (validation takes a `SHARE UPDATE EXCLUSIVE` lock and does not block writes), then dropping the old ones. Nothing is dropped or renamed. Rollback is a forward migration that stops writing the new kinds; old code ignores the new columns.

## 13. Participant registry (B2, REQ-PLT-021)

```ts
// Defined by the lower module; Platform provides only the mechanism.
const MergeParticipants = defineKind<MergeParticipant>("merge", { owner: "customers" });
// Registered by higher modules at start-up.
registry.register(MergeParticipants, { name: "sales.deal-contacts", impl });
registry.expect(MergeParticipants, ["sales.deal-contacts", "engagement.activities", /* … */]); // start-up check
```

- Kinds accepted (D117): `purge` (PLT; the existing `Purges` and erasure purgers move onto it), `principal-resolver` (TEN), `sealed-secret-holder` (PLT, §16). Named for later sessions: `merge` (CUS), `reassign` (TEN), `import` (DAT), `timeline-source` (ENG), `assignment-policy` (LEA; built in M20, D189). Each kind's interface is specified in the session of the module that owns it; S1 specifies only the mechanism.
- **Ordering.** A participant may declare `after: [names]`. The registry sorts topologically at start-up and refuses cycles. Erasure's purge order (Platform §10) is expressed this way, not as a hand-written list.
- **Transactions.** Participants of `merge`, `reassign` and `import` join the caller's unit of work and work in bounded batches. Each such kind is added to the module registry's list of sanctioned cross-module writes, with its failure behaviour, when its session is accepted (D106). Participants never open their own transaction and never make network calls.
- **Frozen.** `register` after start-up throws (BR-PLT-007). `expect` lists come from the owning module's `public.ts`, so a missing participant fails start-up instead of silently skipping a module's data.

## 14. Blob store (B3, REQ-PLT-022)

```ts
interface BlobStore {
  put(key: BlobKey, body: Readable, opts: { contentType: string; maxBytes: number }): Promise<{ bytes: number; sha256: string }>;
  getStream(key: BlobKey): Promise<Readable>; // throws BlobNotFound
  delete(key: BlobKey): Promise<void>;          // idempotent
  deletePrefix(workspaceId: string): Promise<number>; // erasure only
}
blobKey(workspaceId, kind: "export" | "attachment" | "document", id = randomUUID()): BlobKey; // workspaces/<id>/<kind>/<uuid>
```

- **Local-disk adapter.** Root from `BLOB_DIR` (validated at start-up: absolute, exists, writable, not inside the repository or the web root). Writes go to a temporary file in the same directory, are fsynced, then renamed, so a reader never sees half a file. Size is counted while streaming, and `put` aborts and deletes the file past `maxBytes`. Paths are resolved and must stay under the root (BR-PLT-008). Files are created with mode `0600`; symbolic links are not followed.
- **Metadata belongs to the owner.** The owner (DAT exports, FIL attachments, SOP documents) inserts its metadata row with status `PENDING` in a transaction, then calls `put` outside it, then marks the row `READY`. A daily owner sweep deletes `PENDING` rows older than one day and their blobs, so a crash leaves no permanent orphan.
- **Erasure.** A `purge` participant deletes the prefix `workspaces/<id>/` after the database purgers that reference blobs.
- **Backups and encryption.** `BLOB_DIR` joins the backup scope in the deployment guide. Encryption at rest relies on the volume. Whether files also need application-level encryption is `[OPEN]` and depends on hosting (D08).
- **S3-compatible adapter.** Same port. Its provider is `[OPEN]` (D08). It needs no schema change.

## 15. Safe HTTP client (B4, REQ-PLT-023)

```ts
interface ProviderEndpoint { provider: string; allowedHosts: readonly string[]; maxResponseBytes?: number; timeoutMs?: number; followSameHostRedirects?: boolean; }
safeHttp.request(endpoint, { connectionId?, method, url, headers?, body? }): Promise<{ status; headers; body: Buffer }>;
```

| Check | Behaviour |
|---|---|
| Scheme and host | `https:` only. The host must equal an entry in `allowedHosts`, which is declared in code. A leading `*.` matches exactly one subdomain level. Never a host from user input (BR-PLT-009) |
| Address | Resolve every A and AAAA record. Refuse if **any** is in a denied range: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `224.0.0.0/4`, `240.0.0.0/4`, `::/128`, `::1/128`, `fc00::/7`, `fe80::/10`, `ff00::/8`, and IPv4-mapped or NAT64 (`64:ff9b::/96`) forms of the IPv4 ranges |
| Pinning | Connect to the checked address, with TLS SNI and `Host` set to the hostname, through `node:https` with a custom `lookup`. A DNS answer that changes between check and connect cannot redirect the request (no rebinding) |
| Redirects | Not followed. If `followSameHostRedirects` is set: at most 3, same scheme and host, each re-checked |
| Proxies | Environment proxy variables are ignored. A central egress proxy is `[OPEN]` (hosting, D08) |
| Limits (*settled by this specification, D117*) | Connect timeout 5 s; total timeout 15 s by default, 30 s maximum; response cap 1 MiB by default, 25 MiB maximum per endpoint. Exceeding a cap aborts with `RESPONSE_TOO_LARGE` |
| Headers | Callers set only their own headers. Incoming request headers are never forwarded. `User-Agent: Folio`. Hop-by-hop headers are stripped |
| Throttle | Token bucket per `(provider, connectionId)` in Redis. A `429` or `503` with `Retry-After` pauses that connection until the time given (capped at 1 hour) |
| Circuit breaker (*settled by this specification, D117*) | Per provider: open after 10 failures (timeouts, connection errors, 5xx) within 60 s; refuse calls for 30 s; then let one trial call through. State is in Redis, shared by every process |
| Logging and metrics | Provider, method, host, status, duration and a path with IDs replaced by `:id`. Never query strings, bodies or authorization headers |

Errors are typed (`HOST_NOT_ALLOWED`, `ADDRESS_DENIED`, `TIMEOUT`, `RESPONSE_TOO_LARGE`, `CIRCUIT_OPEN`, `THROTTLED`, `UPSTREAM_ERROR`), so adapters map them without parsing messages. `CIRCUIT_OPEN` and `THROTTLED` delay the job without counting an attempt. A call never runs inside a unit of work (BR-PLT-002).

**Enforcement.** The architecture check forbids `fetch`, `node:http`, `node:https`, `node:net`, `node:tls` and HTTP client packages everywhere except `platform/safe-http.ts` and the email adapter.

## 16. Secret vault (B5, REQ-PLT-024)

```ts
interface SealedSecret { keyVersion: number; wrappedKey: Buffer; nonce: Buffer; ciphertext: Buffer; } // stored by the owner, e.g. bytea columns
vault.seal({ workspaceId, purpose, recordId }, plaintext: Buffer): SealedSecret;
vault.open({ workspaceId, purpose, recordId }, sealed: SealedSecret): Buffer; // only in API and worker
vault.rewrap(binding, sealed): SealedSecret; // new key version, same plaintext
```

- **Algorithm.** AES-256-GCM from `node:crypto`. A fresh random 32-byte data key per secret encrypts the plaintext with a 12-byte random nonce. The data key is encrypted by the key-encryption key (also AES-256-GCM). The plaintext's associated data is `workspaceId | purpose | recordId`; the wrapped key's is the same plus `keyVersion`. A sealed value copied to another workspace, record or purpose fails to open, and rotation can re-wrap the data key without touching the ciphertext. The owner generates the record ID before sealing.
- **Key-encryption keys (D115).** `SECRET_KEYS` holds one or more `version:base64` entries (each 32 bytes); `SECRET_KEY_CURRENT` names the version used to seal. Validated by `packages/config` at start-up; production refuses to start without them. They are redacted from every log and error, and never stored in the database or in the database's backup location.
- **Rotation.** Add a new version and make it current, then the job `platform.secrets-rewrap` asks every `sealed-secret-holder` participant (B2) to re-wrap rows below the current version, in batches of 500, each in its own transaction. Only the data key is re-wrapped; the ciphertext stays. The job reports how many rows still use each old version. An old key is removed from the environment only when its count is zero.
- **Handling.** `open` returns a `Buffer`; callers use it within one call and overwrite it afterwards (best effort in JavaScript). Purposes are a closed list declared in code by each owner (for example `integration.oauth-token`, `integration.webhook-secret`).
- **Accepted risk (D115).** Anyone holding both the environment and a database copy can open secrets.

## 17. Public endpoint guard (B6, REQ-PLT-025)

```ts
@PublicEndpoint({ name: "hooks.inbound", maxBodyBytes: 256 * 1024, rawBody: true,
  limits: [{ by: "address", max: 120, windowSeconds: 60 }, { by: "target", max: 600, windowSeconds: 60 }],
  /* no CORS: browser forms are sent from Folio's own page (D183) */ })
```

Pipeline, in order:

1. **Address limit**, before any body is read. Fail closed (503 if Redis is down). A provider's address (`/hooks/p/…`) is looked up here too, so an unknown one is 404 unread.
2. **Body.** Streamed with a hard cap: past `maxBodyBytes`, 413 `PAYLOAD_TOO_LARGE` and the connection is closed. Up to 1 MiB of the rest, for at most 2 seconds, is dropped first, so that the sender receives the answer. The raw bytes are kept for signature checks, and the global JSON parser is disabled on these routes. Content type must be on the endpoint's list.
3. **Target.** Public IDs are 128-bit random values in base64url, separate from internal IDs and rotatable by the owner module. Lookup runs in a transaction that sets only `app.public_target_hash` (SHA-256 of the ID), which owner tables use in a context-keyed policy (as D31 does for invitations). Unknown, inactive and failed-signature targets all get **404 `NOT_FOUND`** with the same body (BR-PLT-011). Every answer, refusals included, carries `Cache-Control: no-store`. The address of a shared quote is a secret, not a public ID: 256 bits, only its hash is stored, and Caddy leaves it out of its logs (D201); so is the address of a visitor's booking. A booking page is found by the hash of its two readable names, which are public.
4. **Target limit**, keyed by target. For a provider it is shared by every workspace and counts after step 5, so forged requests use none of it.
5. **Verification** by the owner module's verifier (constant-time comparison, replay window), then the handler, which writes to the ledger (B7).

- **No ambient authority.** These routes ignore cookies and never set them, so CSRF does not apply. CORS is off. A web form is sent from Folio's own page, also when another site frames it, so no other origin needs access (D183).
- **Errors.** The standard envelope with the request ID. No workspace, record, provider or stack detail.
- **Routing.** Public routes live under `/hooks/` and `/public/`. Caddy applies its own body-size ceiling to those prefixes as a second layer.
- **Unfinished bodies** (every API route, not only public ones; D202). A body has 15 seconds to arrive, else 408 `REQUEST_TIMEOUT`. An address has at most 30 unfinished at once, else 429. File uploads of a workspace are left out: they are streamed after sign-in.
- **Pages.** Caddy passes only `GET` and `HEAD` without a body to the web server, else 405 or 413. The web server reads public forms, quotes and booking pages in the visitor's name (`X-Forwarded-For`), so its fixed address is in `TRUSTED_PROXIES`.
- **Held workspaces.** A workspace that is locked or waits for its erasure answers 404 here, except on booking pages and links, which say that they take no bookings (`whenClosed: "tell"`, Calendar BR-CAL-010).
- **Limits** above are defaults (*settled by this specification, D117*). Each consuming specification sets its own within B6's maximum body size of 1 MiB.

## 18. Inbound ledger (B7, REQ-PLT-026)

**Table `inbound_deliveries`** (Platform-owned):

| Column | Type | Rules |
|---|---|---|
| `id` | uuid PK | |
| `workspace_id` | uuid null | Null only while unresolved (per-app intake, lead-capture plan F1). Composite FK to `workspaces` when set |
| `source` | text | From a closed list registered in code, e.g. `hook.custom`, `hook.meta`, `form`, `sync.gmail`. At most 50 characters |
| `target_id` | uuid null | The owner's endpoint or connection row, once known. No foreign key (it is in a higher module) |
| `external_id` | text | The provider's delivery or object ID, 1–200 characters. For sources without one, SHA-256 of the raw body |
| `status` | text | `RECEIVED`, `PROCESSED`, `REJECTED`, `FAILED` |
| `error_code` | text null | Set for `REJECTED` and `FAILED`, from the owner's closed list |
| `payload` | bytea null | The raw body, at most 256 KiB. Set to null when its retention ends |
| `payload_expires_at` | timestamptz | `received_at` plus the source's retention, which is `[OPEN]` (W10; recommendation 7 days) |
| `received_at`, `processed_at` | timestamptz | |
| `attempts` | smallint | Processing attempts, for monitoring |
| `replay_of` | uuid null | The first delivery, when staff had it processed again (D209). Such a row is left out of the uniqueness below |

- **Uniqueness.** `UNIQUE (workspace_id, source, external_id) WHERE workspace_id IS NOT NULL` and `UNIQUE (source, external_id) WHERE workspace_id IS NULL`. Insert uses `ON CONFLICT DO NOTHING`; a conflict acknowledges and queues nothing. Per-app sources rely on provider IDs being unique per provider (to be confirmed for each provider in its verification note).
- **Receive.** When the target was resolved by B6, the transaction sets `app.workspace_id` from the target row read under its policy (a verified source, BR-PLT-003); otherwise it sets `app.system_job = 'inbound-intake'`. In one short transaction: insert the row and add the outbox event `platform.inbound-received.v1` with `{deliveryId, source}`, then commit, then acknowledge. If the database is unavailable, answer 503 so the sender retries (BR-PLT-012).
- **Process.** The source's owner registers the handler for its sources. It runs as an ordinary outbox consumer (Platform §7) and sets the status in the same transaction as its effect. Provider fetches happen before that transaction, never inside it. After the retries are exhausted, the row is `FAILED` alongside the existing `event_handler_failures` row; replay re-queues it and never edits it.
- **Hand-off** (built in M13-C02). A source may return `HANDED_OFF` when another module records the outcome: the row stays `RECEIVED` and that module calls `complete(tx, deliveryId, outcome)` in its own unit of work, which changes only a `RECEIVED` row. Integrations uses it so the ledger records the consumer's outcome (AC-INT-017).
- **Resolve.** An unresolved row is processed through the global-event path (Platform §7, `app.event_id`). A new transaction setting `app.inbound_delivery_id` may read that one row and set its `workspace_id` once; after that, ordinary workspace RLS applies.
- **RLS.** Resolved rows: `workspace_id = app.workspace_id`. Unresolved rows: INSERT only with `app.system_job = 'inbound-intake'`, and SELECT only of the row whose ID equals `app.inbound_delivery_id`. Neither setting is combined with another. The workspace never deletes its rows; the purge, under `app.system_job = 'purge-expired'`, sees and changes only expired rows (the periods are in its policies). Metrics read counts only, through the relay role, when they are added. Resolution runs through the database function `platform_resolve_inbound_delivery`, which updates only that named, still unresolved row: PostgreSQL checks an updated row against the SELECT policies, so a policy could not both allow the change and hide the resolved row (built in M12-C03).
- **Retention.** The daily purge (Platform §9) nulls expired payloads and deletes rows 30 days after `received_at` (*settled by this specification, D117*; the same as the outbox). Erasure deletes the workspace's rows. Unresolved rows older than 30 days are deleted by age.
- **Indexes.** The two unique indexes; `(status, received_at)` for monitoring; `(payload_expires_at) WHERE payload IS NOT NULL` for the purge.

## 19. Condition engine (B8, REQ-PLT-027)

```ts
conditions.matches(uow, principal, descriptors, recordId, filter): Promise<boolean>; // compiles: (filter) AND mandatory AND id = $1, LIMIT 1
conditions.select(uow, principal, descriptors, filter, cursor, limit ≤ 500): Promise<{ ids: string[]; next?: Cursor }>;
```

- A thin wrapper over the query compiler (Platform §11). It adds no operator and no evaluation of its own (BR-PLT-013).
- Mandatory conditions come from `visibilityScope(principal)` (B1): a rule sees only what its ceiling's visibility allows.
- **Stored conditions are revalidated at use**, because a field may have been archived or a permission removed since. An invalid tree raises `CONDITION_INVALID` with the failing path. The caller decides what that means: a view shows "needs attention", a rule pauses (S2, S9).
- Runs inside the caller's unit of work. The cost is one indexed query per evaluation, measured in S9 (D108).

## C–N. Remaining template sections (M03 scope)

| Section | Content |
|---|---|
| C. Stories | US-PLT-001: As an engineer, I want one way to run a transaction with tenant context, so that isolation does not depend on each module remembering it. US-PLT-002: As a support person, I want the request ID a user sees in an error, so that I can find what happened. US-PLT-003: As a user with a flaky connection, I want a retried submit to do nothing twice, so that I don't get duplicate workspaces |
| D. Acceptance | [acceptance-criteria.md](acceptance-criteria.md) |
| E. Rules | BR-PLT-001 no module creates a pool or client; BR-PLT-002 no network call inside a transaction; BR-PLT-003 context is set only by the unit of work from verified sources; BR-PLT-004 missing context denies everything; BR-PLT-005 principals only from verified sources; BR-PLT-006 non-member ceilings are delegable and rechecked in every unit of work; BR-PLT-007 participants register only at start-up; BR-PLT-008 blob keys built only by Platform; BR-PLT-009 outbound HTTP only through `safe-http.ts` (email adapter excepted); BR-PLT-010 secrets never logged, audited, evented, returned or stored unsealed; BR-PLT-011 public endpoints use no cookies and give identical answers for unknown, inactive and badly signed targets; BR-PLT-012 inbound deliveries are committed before acknowledgement; BR-PLT-013 conditions only through the query compiler; BR-PLT-014 a block is built just before its first consumer |
| G. API | No operations of its own. Header contracts: `Idempotency-Key`, `X-Request-Id`, `Retry-After`; error codes `IDEMPOTENCY_KEY_REQUIRED` (400), `IDEMPOTENCY_CONFLICT` (409), `RATE_LIMITED` (429), `UNAVAILABLE` (503). Shared in `docs/openapi/shared/` when first used |
| H. Contracts | `uow.run`, `uow.afterCommit`, `idempotent(uow, scope, operation, key, input, fn)`, `limit(...)`, `requestContext()`; later `MailSender`, `outbox.add`, purger registration; from M12 `Principal`, `defineKind`/`register`/`expect`, `BlobStore`, `safeHttp.request`, `vault.seal`/`open`/`rewrap`, `@PublicEndpoint`, `inbound.receive`/`registerSource`, `conditions.matches`/`select` (§12–§19) |
| I. Security | Context-keyed RLS (D31) replaces privileged bootstrap; fail-closed limits; request IDs never trusted from clients directly; covered by the [threat model](../../architecture/threat-model.md); post-MVP blocks by its section 3f (TM-65 to TM-79) |
| J. UI | None. Web shows the request ID in error states so users can quote it (*settled by this specification, D32*) |
| K. Non-functional | Unit-of-work overhead (begin, three `set_config`, commit) under 2 ms p95 (proposed). Measured 5.3 ms on a Windows laptop, where one trip to PostgreSQL takes 1.7 ms; to be judged on the production server (D100). M12 (proposed targets, measured in each chore): ledger receive under 20 ms p95; `vault.open` under 1 ms; safe-HTTP overhead under 10 ms p95 |
| L. Tests | TC-PLT-001 pool reuse and context reset; TC-PLT-002 RLS fail-closed without context; TC-PLT-003 bootstrap policies admit only the intended rows; TC-PLT-004 idempotency concurrency, mismatch and rollback; TC-PLT-005 rate limiter `Retry-After` and fail-closed; TC-PLT-006 request ID in header, error body and audit; TC-PLT-007 outbox production, relay, leases and reconciliation (§7); TC-PLT-008 consumers, duplicates, tenant context, failures and replay (§7); TC-PLT-009 email adapters and escaping (§8); TC-PLT-010 purge batches and periods (§9); TC-PLT-011 query compiler (§11); TC-PLT-012 erasure run, resume, verification and restore re-application (§10); TC-PLT-013 principals, ceilings, recheck, audit and event fields, backfill (§12); TC-PLT-014 participant registry ordering, cycles, duplicates, frozen, missing participants (§13); TC-PLT-015 blob store atomic writes, caps, containment, prefix delete, orphan sweep (§14); TC-PLT-016 safe HTTP denied ranges, rebinding, redirects, timeouts, caps, throttle, breaker (§15); TC-PLT-017 vault round trip, binding, rotation, start-up refusal, redaction (§16); TC-PLT-018 public guard limits, 413, identical 404s, no cookies, CORS (§17); TC-PLT-019 inbound ledger duplicates, 503, unresolved policy, resolve, replay, expiry, erasure (§18); TC-PLT-020 condition engine agreement with lists, visibility, revalidation (§19) |
| M. Plan | M03-C01: idempotency, rate limiter, bootstrap policies for workspaces and memberships. M03-C02: shared pool and unit of work, Identity and Health moved onto it, tenant context. M03-C03: request context. M03-C04: invitation lookup policy. M12-C01 to C07: sections 12–19, each built just before its first consumer ([roadmap](../../implementation-plan.md)) |

## N. Readiness

- [x] Sections 1–6 approved, including retry limits, 24-hour key retention and the request ID shown in the UI (D32)
- [x] Sections 7–9 approved, including the relay interval, retry backoff, reconciliation interval, purge schedule and periods (D35)
- [x] Section 10 approved, including the external ledger copy; TA-4 applied to Tenancy (D37)
- [ ] Erasure waiting period set (W10) and backup location chosen (D08)
- [x] D22 accepted (D44; D31 accepted)
- [x] D01 and D14 accepted (D44)
- [x] Threat model accepted (D32)
- [x] Sections 12–19 accepted, including the delegable list and settled numbers (D117)
- [ ] Inbound payload retention set (W10; §18). Blocks M12-C03's expiry only

## 20. Signal stream (B9, REQ-PLT-028, proposed D132)

Status: **Proposed 2026-12-21 (D132, session S6, written under D128).** Accepted 2026-12-21 (D150). Applies the accepted real-time choice (D113: Server-Sent Events for signed-in members, polling as the fallback) as a Platform block, because Notifications and Conversations both need it and neither may own the other's transport ([communication review C6](../../archive/communication-design-review.md#2-findings-highest-risk-first)).

| ID | Requirement | Release |
|---|---|---|
| REQ-PLT-028 | A signed-in member opens one Server-Sent Events stream per page for a workspace; modules publish signals naming a topic and IDs for given memberships after their transaction commits; the stream carries no record content, and clients refetch through the normal, authorized API | M17-C01 (§20) |

```ts
signals.publish(workspaceId, membershipIds, { topic: "notifications" | "conversation" | "import" | "export", ids?: string[] }); // after commit, through Redis pub/sub
// GET /{workspaceId}/signals (text/event-stream): authenticated as a normal request; session and active membership checked at open and every 50 seconds (BR-OPS-018)
```

| ID | Rule |
|---|---|
| BR-PLT-015 | A signal is a hint, not data: topic and IDs only. A missed signal loses nothing, because the client's refetch (or the 60-second poll) reads current, authorized state |
| BR-PLT-016 | Limits (proposed, D132, confirmed by measurement in M17-C01): at most 3 open streams per member and workspace (the oldest is closed), 1,000 per API process; a heartbeat comment every 25 seconds; the server closes a stream after 30 minutes and the client reconnects with `Last-Event-ID`. A deactivated member's or erased workspace's streams are closed at the next check |
| BR-PLT-017 | Same-origin only, cookie authentication as every API request; no CORS; `Cache-Control: no-store`; the reverse proxy buffering is disabled for this path ([deployment](../../architecture/deployment.md)) |

| ID | Level | Covers |
|---|---|---|
| TC-PLT-021 | Integration | Stream authentication and membership checks, per-member limit, heartbeat and reconnect, signals delivered only to named memberships of the workspace, no content in frames, closing on deactivation |

Criteria: AC-PLT-052 to AC-PLT-054 ([acceptance criteria](acceptance-criteria.md#signal-stream-proposed-d132)). Threat: TM-129 in threat-model section 3l.

Built in M17-C01 (D171). The BR-PLT-016 limits hold as proposed: 1,000 streams on one process took about 40 MB, and one signal reached all of them in 147 ms. The stream route sits in Tenancy, behind the workspace pipeline with `members.read`; Platform holds the hub and `Signals.publish`, which must run in the publishing unit of work.

## 21. Entitlements port and expansion registry kinds (D140, D144)

**Accepted (D150).** Two seams so that lower modules never depend on higher ones:

- **`entitlements` port** (built in M24-C01, D191): `limit`, `check`, `consume`, `isLocked`, `assertUnlocked`. Billing registers as the provider. Without a provider, or with billing switched off, everything is allowed and nothing is locked. The workspace pipeline asks for the lock after the permission check, on every request that is not a GET; `@WorksWhenLocked()` marks the exceptions.
- **`FeatureAccess`** (built in M34-C12, D224): the one place that decides whether a workspace has a module or a flagged feature ([BR-OPS-029](../operator-console/specification.md)). `closed` lists the modules it cannot use and why, `isOpen` asks for one, `features` and `isOn` ask for flags. The plan's modules come from the entitlements provider. A flag that cannot be read is off, and the request goes on.
- **`ProviderSettings`** (built in M34-C13, D225): Folio's own credentials at outside providers and whether each is switched on ([BR-OPS-032](../operator-console/specification.md)). The module with the adapter registers a profile; `app` gives the credentials in use, `isOn` the switch. What is stored wins over the server's settings and is sealed with the vault's key. Nothing is cached.
- **`SystemEmails`** (built in M34-C14, D226): the texts of the emails Folio sends to customers ([BR-OPS-033](../operator-console/specification.md)). The module that sends an email defines it with `defineSystemEmail`: key, variables and the standard text, checked at start. Sending uses the newest published version, or the standard text when there is none or it cannot be used (`SYSTEM_EMAIL_UNUSABLE` in the log). Values are escaped and put in once.
- **B2 kind `conversation-observer`**: Conversations calls the registered observers on public replies and inbound messages. Support registers.

Both are covered by the Billing and Support criteria (AC-BIL-007 to 010, AC-SUP-002 and 004).
