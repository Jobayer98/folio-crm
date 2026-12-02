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
apps/web, apps/api, apps/worker; packages/database (schema/migrations/seeds), contracts (DTO schemas/types), config, events; infrastructure; docs. API modules auth, workspaces, memberships, teams, leads, contacts, companies, pipelines, deals, activities, tasks, analytics, audit, outbox. Controller validates/dispatches; service owns use case/transaction; policy checks actions and scope; repository takes transaction context; queries handle read models. No cross-module repository access except explicit transaction-aware service interfaces. No generic repository framework.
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
