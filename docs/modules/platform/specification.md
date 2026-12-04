# MOD-PLT Platform reliability: specification

Status: Draft for owner review (design program Phase 4, 2026-12-04). Sections 1–6 (needed by M03) are specified in full. Sections 7–10 are outlines, specified in full before their milestones.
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
| REQ-PLT-013 | Workspace erasure runner, ledger and restore re-application (D25, W10) | Pre-customer (outline §10) |

## 1. Pool and unit of work (REQ-PLT-001, 002)

- One `pg.Pool` per process, sized by `DB_POOL_MAX` (already validated, 1–20). The sum of all processes' maxima plus a reserve for migrations and administration must stay below PostgreSQL's `max_connections`. The deployment document records the numbers.
- One ioredis client per process for commands and rate limits. BullMQ gets its own connections when it ships (M07), because blocking commands need dedicated ones.
- Existing pool settings stay: 5 s connect timeout, 15 s statement timeout, 5 s lock timeout.
- **Unit of work.** `uow.run(context, fn)` opens a transaction (READ COMMITTED), applies the context with `set_config(name, value, true)`, runs `fn(tx)` and commits, or rolls back on any error. Participants called inside `fn` receive the same `tx` and never open their own transaction. Nested `run` calls join the outer transaction.
- **Retries.** Only for operations marked retry-safe, on serialization failures or deadlocks: at most 3 attempts with jittered backoff (*proposed in this specification*). Never retried after a network call, because none are allowed inside a transaction.
- No network calls inside `fn`. Post-commit work is registered with `uow.afterCommit(callback)` and runs only if the commit succeeds.

## 2. Context and bootstrap access (REQ-PLT-002, 006)

Transaction-local settings, applied by the unit of work only from verified sources (the pipeline's actor context or the authenticated user):

| Setting | Set when | Used by RLS for |
|---|---|---|
| `app.workspace_id` | A request or job acts inside a workspace | Every tenant table: `workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid` |
| `app.user_id` | An authenticated user acts before or across memberships | `workspace_memberships` SELECT of their own rows; `workspaces` SELECT of workspaces they actively belong to; user-scoped idempotency rows |
| `app.invitation_token_hash` | An invitee previews or accepts an invitation | `invitations` SELECT and UPDATE of the single row with that hash |

**D31 (proposed): bootstrap through context-keyed RLS policies.** The architecture currently calls for "narrowly scoped privileged operations" for the three pre-membership cases. Policies keyed on the settings above achieve the same without any privileged role or `SECURITY DEFINER` function:

1. **Create a workspace:** the service generates the workspace ID, sets `app.workspace_id` to it, then inserts the workspace and the Owner membership. Normal RLS `WITH CHECK` passes. No bypass.
2. **List my workspaces:** policies allow a user to read their own memberships, and the workspaces where they hold an Active one.
3. **Look up an invitation:** a policy allows reading the one row whose `token_hash` matches the transaction setting, so the token itself is the key.

If no setting is present, every policy denies (fail closed). `app.user_id` and `app.invitation_token_hash` are set only for these three pre-membership operations, never alongside `app.workspace_id` in ordinary workspace requests. The app role has no `BYPASSRLS` and owns no table, so RLS always applies to it. If D31 is accepted, Tenancy specification section F's "separate DB functions or role" becomes "context-keyed policies (D31)".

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
| Retention | 24 hours from creation (*proposed in this specification*). After purge, the same key runs as new |
| Replay | Re-check that the caller is still allowed (verified user; active member with the permission), then return the stored result |

**Table `idempotency_keys`:** `id` uuid PK; `workspace_id` uuid null (null only for `USER` scope); `scope_kind` text (`USER`, `MEMBERSHIP`); `scope_id` uuid; `operation` text; `key` text; `fingerprint` char(64); `response_status` smallint; `response_body` jsonb; `created_at`. Unique `(scope_kind, scope_id, operation, key)`. Check: `workspace_id` null exactly when `scope_kind = 'USER'`. RLS: workspace rows by `app.workspace_id`; user rows by `app.user_id`.

**Algorithm.** Inside the command's unit of work: (1) take `pg_advisory_xact_lock` on a hash of scope, operation and key, so concurrent duplicates wait; (2) look up the key: if found with the same fingerprint, return its result after the access re-check; if found with a different fingerprint, fail with 409 `IDEMPOTENCY_CONFLICT`; (3) otherwise run the command and insert the key row with its result in the same transaction. A failed command leaves no key row (AC-TEN-002). A missing required key returns 400 `IDEMPOTENCY_KEY_REQUIRED`.

## 5. Rate limiting (REQ-PLT-005)

- `limit({key, max, windowSeconds, failClosed})` on Redis using an atomic increment with expiry (the same script Identity uses today).
- `Retry-After` is the key's remaining time to live, not the full window (fixes Identity gap I-4).
- Keys containing personal data (emails) are hashed with SHA-256 before use.
- `failClosed: true` returns 503 when Redis is unavailable; abuse-sensitive operations (auth, workspace creation, invitations, erasure) must use it.
- Client address for per-address limits comes from the trusted-proxy rule (D23); before D23 is implemented, the socket address is used, as today.
- Identity moves onto this limiter when convenient; no behaviour change except accurate `Retry-After`.

## 6. Data and access summary (M03)

| Role | Purpose | Notes |
|---|---|---|
| `folio_migrator` | Owns all tables; runs migrations | Existing |
| `folio_app` | API and worker runtime | Existing. No ownership, no `BYPASSRLS`, INSERT and SELECT only on `audit_logs` |
| `folio_erasure` | Erasure runner | Pre-customer chore; DELETE on tenant tables, used only by the runner |

## 7. Outbox, relay and processed events (outline, M05–M07)

As in [architecture](../../architecture.md#background-jobs) and the [event catalog](../../architecture/event-catalog.md): events written with `uow` in the producer's transaction; relay claims rows with `SKIP LOCKED` and a lease, publishes to BullMQ with the event ID as job ID, records publication; reconciliation republishes stuck rows; consumers record `(eventId, handler)` in `processed_events` with their effect. Specified in full before M05-C03.

## 8. Email delivery (outline, M03 local, M07 provider)

One `MailSender` port: the local Mailpit adapter today, a provider adapter at M07 (provider choice blocked on D08 and D11). Owners compose their own messages; Platform only sends. Secrets are minted by the owner's delivery handler at send time (D26). Specified in full before M07-C03.

## 9. Purge jobs (outline, M07)

Proposed periods, decided when the chore is specified: idempotency keys 24 hours after creation; consumed or expired sessions and tokens 30 days after expiry; processed-event markers and published outbox rows 30 days after processing.

## 10. Workspace erasure runner (outline, pre-customer chore)

- Modules register a purger with Platform; Platform imports no module (D27).
- **Purge order follows foreign-key dependencies, not the code layer order:** Analytics (nothing) → Engagement → Leads → Sales → Customers → Audit → Tenancy. Audit comes before Tenancy because its rows reference memberships, although Audit's code does not import Tenancy. This corrects the phrase "reverse layer order" in [W10](../../workflows/README.md#decisions-needed-at-the-phase-3-gate); the order drawn in [WF-17](../../workflows/workspace-lifecycle.md#wf-17--workspace-suspension-and-erasure) was already right.
- Each purger runs in its own transaction with `app.workspace_id` set, under the `folio_erasure` role, and is idempotent. The runner records progress and resumes after failure.
- The ledger (workspace ID, requested and completed times) lives outside tenant tables and is re-applied after any restore (D25).

## C–N. Remaining template sections (M03 scope)

| Section | Content |
|---|---|
| C. Stories | US-PLT-001: As an engineer, I want one way to run a transaction with tenant context, so that isolation does not depend on each module remembering it. US-PLT-002: As a support person, I want the request ID a user sees in an error, so that I can find what happened. US-PLT-003: As a user with a flaky connection, I want a retried submit to do nothing twice, so that I don't get duplicate workspaces |
| D. Acceptance | [acceptance-criteria.md](acceptance-criteria.md) |
| E. Rules | BR-PLT-001 no module creates a pool or client; BR-PLT-002 no network call inside a transaction; BR-PLT-003 context is set only by the unit of work from verified sources; BR-PLT-004 missing context denies everything |
| G. API | No operations of its own. Header contracts: `Idempotency-Key`, `X-Request-Id`, `Retry-After`; error codes `IDEMPOTENCY_KEY_REQUIRED` (400), `IDEMPOTENCY_CONFLICT` (409), `RATE_LIMITED` (429), `UNAVAILABLE` (503). Shared in `docs/openapi/shared/` when first used |
| H. Contracts | `uow.run`, `uow.afterCommit`, `idempotent(uow, scope, operation, key, input, fn)`, `limit(...)`, `requestContext()`; later `MailSender`, `outbox.add`, purger registration |
| I. Security | Context-keyed RLS (D31) replaces privileged bootstrap; fail-closed limits; request IDs never trusted from clients directly; covered by the [threat model](../../architecture/threat-model.md) |
| J. UI | None. Web shows the request ID in error states so users can quote it (*proposed in this specification*) |
| K. Non-functional | Unit-of-work overhead (begin, three `set_config`, commit) under 2 ms p95 (proposed; measured in M09) |
| L. Tests | TC-PLT-001 pool reuse and context reset; TC-PLT-002 RLS fail-closed without context; TC-PLT-003 bootstrap policies admit only the intended rows; TC-PLT-004 idempotency concurrency, mismatch and rollback; TC-PLT-005 rate limiter `Retry-After` and fail-closed; TC-PLT-006 request ID in header, error body and audit |
| M. Plan | M03-C01: idempotency, rate limiter, bootstrap policies for workspaces and memberships. M03-C02: shared pool and unit of work, Identity and Health moved onto it, tenant context. M03-C03: request context. M03-C04: invitation lookup policy |

## N. Readiness

- [ ] This specification approved, including items *proposed in this specification* (retry limits, 24-hour key retention, request ID shown in the UI)
- [ ] D22 accepted; D31 accepted
- [ ] D01 and D14 accepted
- [ ] Threat model approved
