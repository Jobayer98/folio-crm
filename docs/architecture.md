# Architecture
## Stack
Next.js App Router, TypeScript, Tailwind, shadcn/ui, TanStack Query, React Hook Form/Zod; NestJS REST/OpenAPI, Drizzle/PostgreSQL, Redis/BullMQ; pnpm/Turborepo; Vitest/Supertest/Testcontainers/Playwright/k6; Pino/OpenTelemetry; Docker Compose/Caddy/GitHub Actions. Select compatible stable versions at M01 and record lockfile.
```mermaid
flowchart LR
 Browser --> Caddy --> Web[Next.js]
 Caddy --> API[NestJS]
 API --> PG[(PostgreSQL)]
 API --> Redis[(Redis)]
 PG --> Relay[Outbox relay]
 Relay --> Redis --> Worker
 Worker --> PG
 Worker --> Mail[Transactional email]
```
Same origin /api routed to API; private database and Redis. Worker and relay independently runnable from apps/worker. Single VPS initially; no HA guarantee.
## Repository
The API is the composition root for business contexts. Web routes and worker entry points are delivery adapters. A context owns its invariants, writes, queries and repository implementation. Controllers dispatch validated commands. The table map in [database design](database-design.md) assigns migrations and records to an owner. HTTP module tags can group routes more finely than the business contexts.

| Context | Responsibility and public interactions |
|---|---|
| Identity (`auth`) | Global account identity, credentials, challenges and sessions. Provides authenticated identity or a minimal account lookup. Tenancy resolves workspace rights. |
| Tenancy (`tenancy`) | Workspaces, memberships, teams, invitations, roles and team relationships. Provides scoped membership and permission decisions to resource owners. |
| Customers (`customers`) | Company/contact lifecycle, normalization, deduplication and authorized lookup or creation during conversion. |
| Leads (`leads`) | Qualification and conversion, including command idempotency and the resulting record IDs. Orchestrates customer and sales calls. |
| Sales (`sales`) | Pipeline and stage configuration, deals, ordering, associations and history. Owns the lock order and stage-transition rules. |
| Engagement (`engagement`) | Activities, tasks, reminders and their generations. Checks access to linked records through the owner. Applies the once-per-deal onboarding rule in its consumer. |
| Analytics (`analytics`) | Scoped metrics, search and report composition from owner-provided reads or reviewed projections. Metadata descriptors and allowed operations come from the entity owner. |
| Audit (`audit`) | Append-only redacted audit records and authorized audit reads. Offers an append operation bound to the caller’s transaction. |
| Health and delivery infrastructure | Health probes dependencies. Infrastructure supplies transaction scope, idempotency storage, outbox append/relay, consumer deduplication and delivery adapters. Domain owners define event meaning and recipient eligibility. |

Only auth and health currently have mounted endpoints. Introduce each remaining context with its approved feature. Use `apps/api/src/<context>/module.ts` for Nest wiring and `public.ts` when another context actually needs an operation. Keep DI tokens, command/query DTOs and explicit outcomes small. A consumer depends on the capability it needs. The composition root binds the owner’s adapter locally. A worker that needs the same owner logic should share the owner implementation through a bounded workspace entry point when that worker ships.

## Cross-context consistency and extraction

Use a synchronous local call when a command needs an authoritative decision now. Pass verified actor and tenant context. The callee enforces resource-specific policy, including field visibility on reads. Pass IDs and DTOs across the boundary. Keep ORM rows, repositories, raw transaction handles and HTTP request objects inside adapters.

Lead conversion requires a single commit. Leads locks the lead, checks the idempotency key and calls customer and sales commands under the same opaque unit of work. Each owner checks scope and writes its own tables. Infrastructure binds all participants to the same connection and transaction-local tenant context. The result, audit and outbox commit together. A failure rolls back every participant. Read-only report composition can use a narrow authorized aggregate from each owner. A cross-owner SQL projection requires an explicit contract covering columns, visibility, tenant filtering and consistency.

For asynchronous side effects, persist an event in the source transaction. Version its public contract, for example `deal.won.v1` when that event ships. Include a stable event ID, occurrence time, tenant ID for tenant events, source record ID and only the data required by the consumer. Validate the envelope and payload at delivery. Use additive optional fields for compatible changes. Introduce a new version for incompatible semantics, and support replay of queued older versions through the transition. Consumer handlers deduplicate by event ID and handler, atomically with local effects. Re-read current state and authorization before delivery. External sends retain the documented at-least-once limitations.

For future Strangler Fig extraction, select a context with a measured need and a separable consistency boundary. Capture its public API, event and policy behavior in contract tests. Switch callers through the existing interface, migrate owned data with reconciliation, and route writes through one authoritative owner. Compare scoped reads before switching traffic. Retain a reversible route to the prior implementation while its data is current. After verifying retries, access policy and results, retire the old path. A context participating in an indivisible conversion transaction stays co-located until an explicitly approved consistency redesign exists.
## API contracts

Module owners maintain paths and schemas under `docs/openapi/modules/`. The root composes them with shared parameters, security schemes and responses. Redocly bundles the YAML into `docs/openapi/generated/openapi.json`. Openapi-typescript reads this artifact today. Swagger UI and runtime contract tests will consume it at application cutover. The generated client schema lives under `packages/api-client/src/generated/`. Browser-safe input validation remains in `packages/contracts`.

The client migration places transport, CSRF handling and error parsing in `packages/api-client`. Nest owns runtime validation, membership and resource policy, transactions and persistence. The current Swagger mount and existing client imports move together after approval and parity checks. [Migration sequence](openapi/README.md)

## Request path
Authenticate → active membership → role permission → tenant-scoped resource → ownership policy → transaction/business rules → response. Use request ID and structured errors. For tenant transactions set_config('app.workspace_id', workspaceId, true) on same pooled connection; RLS uses NULLIF(current_setting('app.workspace_id',true),'')::uuid in USING and WITH CHECK. App role non-owner/no BYPASSRLS; migration role separate. Bootstrap membership lookup and workspace creation use narrowly scoped privileged operations with explicit identity checks, not a general RLS bypass. Test pool reuse. Worker tenant context from persisted event, never arbitrary queue payload alone.
## Consistency
Lead conversion lock lead then resolve customer records; unique email conflict handled without silent merge. Pipeline config locks pipeline then stages sorted by ID; all deal creation/movement/reorder/archive operations use pipeline → sorted stages → deal lock order. Optimistic version still required. Audit and outbox in same transaction. Retry deadlocks only for safe bounded operations. No network inside transaction.
## Jobs
Postgres source of truth. Relay claims bounded rows with SKIP LOCKED and expiring lease, commits, publishes stable job ID, records publication. Reconcile unprocessed events even after publish; consumer DB effects and processed marker atomic. Retry exponential backoff+jitter, max 5 attempts default; failed records visible to operator, replay authorized. Reminder generation increments on change; stale jobs no-op; revalidate immediately before email, acknowledge unavoidable send/cancel race. Provider idempotency if supported; email not exactly-once. Redis queue persistence/noeviction; no cache sharing that can evict queue keys.
## Operations
Bound pool sizes across API/worker; timeouts and backpressure. Redis outage: fail closed for auth rate limits, preserve outbox, optional cache bypass. Liveness process only; readiness required dependencies per service. Dedicated migration job; expand/backfill/contract, lock timeout, concurrent indexes outside transaction. Encrypted offsite backup and restore drills. Never deploy without explicit approval.


## Cross-cutting standards update
Apply hybrid metadata-driven design: typed core, configurable pipelines, standard field registry and safe filter compiler. See metadata-driven-design.md. Security baseline applies from M01.
