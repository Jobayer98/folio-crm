# MOD-PLT Platform reliability: specification

Status: Sections 1–6 approved 2026-12-04 (D32); sections 7–9 approved 2026-12-04 (D35); section 11 added by TA-3 (D36). Section 10 approved 2026-12-04 (D37). Section 10 is an outline, specified in full before the pre-customer erasure chore.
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
| Owned data | `idempotency_keys` (M03), `outbox_events` (M05), `processed_events` (M07), erasure ledger (pre-customer) |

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
| Scope | `USER` scope for pre-membership operations (key unique per user and operation); `MEMBERSHIP` scope inside a workspace |
| Fingerprint | SHA-256 of the canonical JSON of the validated, normalized input plus path parameters |
| Stored result | HTTP status and JSON body only (no headers or cookies) |
| Retention | 24 hours from creation (*settled by this specification, D32*). After purge, the same key runs as new |
| Replay | Re-check that the caller is still allowed (verified user; active member with the permission), then return the stored result |

**Table `idempotency_keys`:** `id` uuid PK; `workspace_id` uuid null (null only for `USER` scope); `scope_kind` text (`USER`, `MEMBERSHIP`); `scope_id` uuid; `operation` text; `key` text; `fingerprint` char(64); `response_status` smallint; `response_body` jsonb; `created_at`. Unique `(scope_kind, scope_id, operation, key)`. Check: `workspace_id` null exactly when `scope_kind = 'USER'`. RLS: workspace rows by `app.workspace_id`; user rows by `app.user_id`.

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
| `folio_erasure` | Erasure runner | Pre-customer chore; DELETE on tenant tables, used only by the runner |

## 7. Outbox, relay and processed events (REQ-PLT-010, M05–M07)

**Tables**

| Table | Columns | Rules |
|---|---|---|
| `outbox_events` | `id` (= event ID), `workspace_id` (null only for global identity events), `type`, `version`, `occurred_at`, `actor_membership_id`, `correlation_id`, `payload` jsonb, `status` (`PENDING`, `PUBLISHED`), `available_at`, `lease_until`, `publish_attempts`, `published_at` | Payload at most 16 KiB, IDs and minimal facts only ([event catalog](../../architecture/event-catalog.md)). Index `(status, available_at)` |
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

**Queues.** BullMQ on the existing Redis with AOF persistence and `noeviction`. Completed job records are kept for 24 hours so that duplicate job IDs are ignored; after that, `processed_events` prevents duplicate effects. Separate Redis connections for BullMQ (§1).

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

**Ledger.** Table `erasure_ledger` (Platform-owned, not tenant data, no RLS; readable and writable only by `folio_erasure` and the migration role): `workspace_id` (PK, no foreign key), `requested_by_user_id`, `requested_at`, `started_at`, `completed_at`, `current_step`, `attempts`, `last_error_code`. It holds no names or customer data.

**External ledger copy.** Each completed entry (workspace ID and times only) is also appended to an append-only file in the backup storage location, outside the database. Reason: a ledger restored from an old database backup would lack later erasures, which would then come back. The restore procedure uses the external copy (*settled by this specification, D37*; depends on the backup location chosen with D08).

**Run.**

1. When Tenancy accepts a request, Platform schedules job `erasure:<workspaceId>` at `erasure_due_at`. A daily reconciliation also finds due workspaces without a job.
2. **Start.** In one transaction locking the workspace row: confirm the status is still `ERASURE_REQUESTED` and the due time has passed, set `erasure_started_at` (TA-4), and insert the ledger row. From this point cancellation is refused. If the status is `ACTIVE`, the request was cancelled and the job ends.
3. **Purge.** Run each registered purger, as role `folio_erasure` with `app.workspace_id` set, in foreign-key order: Analytics (none) → Engagement → Leads → Sales → Customers → Audit → Platform workspace rows (outbox, processed markers, failures, idempotency keys) → Tenancy (team members, teams, invitations, memberships, workspace). Each purger deletes in batches of 1,000 rows per transaction until none remain, so it can be repeated safely. `current_step` records progress; a restart resumes there.
4. **Verify.** Count rows with the workspace ID in every tenant table; any non-zero count fails the run.
5. **Complete.** Set `completed_at`, append the external ledger copy, and call the completion callbacks registered by modules. Tenancy's callback emails the requesting user through Identity; Platform imports no module (D27; V-07, D40). User-scoped idempotency rows that mention the workspace expire within 24 hours (§9; V-13).

**Failures.** A failing step retries with backoff (as §7) and raises an operator alert after the last attempt. The workspace stays inaccessible meanwhile. Queued jobs for the workspace (reminders, events) find no rows and end without effect.

**Restore.** After any database restore, before traffic is allowed: run `erasure:reapply`, which reads the external ledger copy and runs the full purge for every listed workspace that exists in the restored database. Deployment documentation makes this a mandatory restore step.

**Backups.** Erased data remains in encrypted backups until they age out (30 days). Customer-facing terms must say so (D25).

**TA-4 (approved, D37; applied to the Tenancy specification).** Add `erasure_started_at` (timestamptz, null) to `workspaces`; `cancelErasure` returns 409 `ERASURE_STARTED` once it is set. Tenancy also emails the Owner a confirmation when erasure is requested, naming the due time and how to cancel. The waiting-period length is still `[OPEN]` (W10).

## 11. Query compiler (REQ-PLT-014)

Added by TA-3 (D36). A business-free library used by owner modules to run [Analytics](../analytics/specification.md) filters on their own tables.

- **Input.** A descriptor set from the owner (field key, type, operators, sortable, and a trusted SQL expression built in the owner's code) and a request (filter tree, sort, limit, cursor, archived flag).
- **Validation.** BR-ANL-001, 002 and 006: structural limits, allowlisted fields and operators, value types, escaped text; errors name the failing node's path.
- **Compilation.** Parameterized SQL only. The owner's mandatory conditions (workspace, visibility scope, archived rule) are combined with AND outside the user's tree (BR-ANL-003). Keyset pagination with `id` as the final tie-breaker and explicit null ordering (BR-ANL-004).
- **Cursors.** Opaque, holding workspace, filter-and-sort fingerprint, last sort values and ID; rejected on mismatch (BR-ANL-005).
- **Never** accepts SQL, column names or expressions from a request. Tested by TC-PLT-011 (compiler unit and injection fixtures).

## C–N. Remaining template sections (M03 scope)

| Section | Content |
|---|---|
| C. Stories | US-PLT-001: As an engineer, I want one way to run a transaction with tenant context, so that isolation does not depend on each module remembering it. US-PLT-002: As a support person, I want the request ID a user sees in an error, so that I can find what happened. US-PLT-003: As a user with a flaky connection, I want a retried submit to do nothing twice, so that I don't get duplicate workspaces |
| D. Acceptance | [acceptance-criteria.md](acceptance-criteria.md) |
| E. Rules | BR-PLT-001 no module creates a pool or client; BR-PLT-002 no network call inside a transaction; BR-PLT-003 context is set only by the unit of work from verified sources; BR-PLT-004 missing context denies everything |
| G. API | No operations of its own. Header contracts: `Idempotency-Key`, `X-Request-Id`, `Retry-After`; error codes `IDEMPOTENCY_KEY_REQUIRED` (400), `IDEMPOTENCY_CONFLICT` (409), `RATE_LIMITED` (429), `UNAVAILABLE` (503). Shared in `docs/openapi/shared/` when first used |
| H. Contracts | `uow.run`, `uow.afterCommit`, `idempotent(uow, scope, operation, key, input, fn)`, `limit(...)`, `requestContext()`; later `MailSender`, `outbox.add`, purger registration |
| I. Security | Context-keyed RLS (D31) replaces privileged bootstrap; fail-closed limits; request IDs never trusted from clients directly; covered by the [threat model](../../architecture/threat-model.md) |
| J. UI | None. Web shows the request ID in error states so users can quote it (*settled by this specification, D32*) |
| K. Non-functional | Unit-of-work overhead (begin, three `set_config`, commit) under 2 ms p95 (proposed). Measured 5.3 ms on a Windows laptop, where one trip to PostgreSQL takes 1.7 ms; to be judged on the production server (D100) |
| L. Tests | TC-PLT-001 pool reuse and context reset; TC-PLT-002 RLS fail-closed without context; TC-PLT-003 bootstrap policies admit only the intended rows; TC-PLT-004 idempotency concurrency, mismatch and rollback; TC-PLT-005 rate limiter `Retry-After` and fail-closed; TC-PLT-006 request ID in header, error body and audit; TC-PLT-007 outbox production, relay, leases and reconciliation (§7); TC-PLT-008 consumers, duplicates, tenant context, failures and replay (§7); TC-PLT-009 email adapters and escaping (§8); TC-PLT-010 purge batches and periods (§9); TC-PLT-011 query compiler (§11); TC-PLT-012 erasure run, resume, verification and restore re-application (§10) |
| M. Plan | M03-C01: idempotency, rate limiter, bootstrap policies for workspaces and memberships. M03-C02: shared pool and unit of work, Identity and Health moved onto it, tenant context. M03-C03: request context. M03-C04: invitation lookup policy |

## N. Readiness

- [x] Sections 1–6 approved, including retry limits, 24-hour key retention and the request ID shown in the UI (D32)
- [x] Sections 7–9 approved, including the relay interval, retry backoff, reconciliation interval, purge schedule and periods (D35)
- [x] Section 10 approved, including the external ledger copy; TA-4 applied to Tenancy (D37)
- [ ] Erasure waiting period set (W10) and backup location chosen (D08)
- [x] D22 accepted (D44; D31 accepted)
- [x] D01 and D14 accepted (D44)
- [x] Threat model accepted (D32)
