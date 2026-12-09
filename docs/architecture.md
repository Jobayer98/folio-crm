# Architecture

Status: Proposed; D01 and D14 accepted 2026-12-05 (D44). Identity and health are built; other modules arrive with their milestones.

## The system in one picture

```mermaid
flowchart LR
  Browser --> Caddy[Caddy<br/>HTTPS proxy]
  Caddy --> Web[Web app<br/>Next.js]
  Caddy --> API[API<br/>NestJS]
  API --> PG[(PostgreSQL<br/>all business data)]
  API --> Redis[(Redis<br/>queues, rate limits)]
  PG --> Relay[Outbox relay]
  Relay --> Redis --> Worker[Worker<br/>reminders, email]
  Worker --> PG
  Worker --> Mail[Email provider]
```

- **Web app:** the screens users see. It talks only to the API.
- **API:** one application that holds all business rules, permissions and data access.
- **PostgreSQL:** the single source of truth for every record.
- **Redis:** job queues and rate-limit counters. It is never the only copy of business data.
- **Worker:** sends reminders and emails in the background, so users never wait for them.
- **Caddy:** serves everything over HTTPS from one address. The browser sees one site, and `/api` goes to the API.

Everything runs on **one server** at first (D08). That keeps cost low but gives no high-availability guarantee. Hosting has not been selected.

## Key design choices

| Choice | What it means | Why | Decision |
|---|---|---|---|
| Modular monolith | One API application, internally split into modules with strict boundaries | Simple to run and change. A module can be extracted later if a real need appears | D01, D14 |
| One shared database, isolated per workspace | All workspaces share tables; every row carries its workspace and the database refuses cross-workspace access (row-level security) | Affordable and simple, but isolation must be tested rigorously | D01 |
| Contract-first API | Every endpoint is described in OpenAPI YAML before it is built; client types are generated from it | Web and API cannot drift apart; breaking changes are caught in CI | D13 |
| Reliable background work | Side effects (emails, reminders) are saved in the same database transaction as the change that triggers them, then processed by the worker | Nothing is lost if Redis or the worker crashes. Emails may occasionally be sent twice, never silently dropped | D07 |
| Cookie-based sign-in | Secure HttpOnly cookies on the same origin, with short-lived access and rotating refresh tokens | Tokens are not readable by page scripts | D04 |

## Technology

| Layer | Installed today | Planned (milestone or decision) |
|---|---|---|
| Web | Next.js App Router, TypeScript, TanStack Query, React Hook Form, Zod (through `packages/contracts`), token stylesheet `design-system.css` | shadcn/ui (Radix), Lucide and Tailwind mapped to the existing tokens (approved D38, added in M03); openapi-fetch (D13 cutover); `libphonenumber-js` (approved D33, M04) |
| API | NestJS (REST), Drizzle ORM, `pg`, ioredis, Argon2id | OpenAPI runtime validator for tests (D13); `libphonenumber-js` (M04) |
| Data | PostgreSQL 16, Redis 7 | BullMQ (M05–M07) |
| Tooling | pnpm workspaces, Turborepo, Biome, Docker Compose, GitHub Actions, Redocly CLI, openapi-typescript | Container image scanning (M10) |
| Testing | `node:test`, Testcontainers, Playwright (Chromium) | k6 load tests (M09). Vitest and Supertest, listed earlier, are not used |
| Operations | Local only | Pino, OpenTelemetry (M09); Caddy (M03 staging, M10 production), encrypted off-site backups (M10); both blocked on D08. See [deployment](architecture/deployment.md) and [observability](standards/observability.md) |

Versions are pinned in the lockfile (Node 22.15.0, pnpm 12.14.0).

## Modules (bounded contexts)

Each module owns its rules and its tables. Other modules may only call its public interface, never touch its tables. CI enforces this (`pnpm architecture:check`).

| Module | Responsible for | Milestone | Built? |
|---|---|---|---|
| Identity (`auth`) | Accounts, passwords, email verification, sessions | M02 | ✅ |
| Tenancy (`tenancy`) | Workspaces, memberships, teams, invitations, roles and permission decisions | M03 | — |
| Customers (`customers`) | Companies and contacts, normalization, duplicate detection | M04 | — |
| Leads (`leads`) | Lead qualification and conversion | M04–M05 | — |
| Sales (`sales`) | Pipelines, stages, deals, ordering, history | M05 | — |
| Engagement (`engagement`) | Activities, tasks, reminders, onboarding-task rule | M06–M07 | — |
| Analytics (`analytics`) | Search, metrics and reports, built from other modules' authorized data | M08 | — |
| Audit (`audit`) | Append-only, redacted audit trail | M03 | — |
| Health & infrastructure | Health probes; transactions, idempotency, outbox, delivery adapters | M01+ | Health ✅ |

Table ownership is listed in [database-design.md](database-design.md#who-owns-which-tables). Module codes, the dependency order and every inter-module contract are in the [module registry](architecture/module-registry.md); entities, lifecycles and invariants in the [domain model](architecture/domain-model.md); events in the [event catalog](architecture/event-catalog.md). These were accepted on 2026-12-04 (design program Phase 2).

## How a request is handled

Every request passes the same checks in order, and any failure stops it:

1. **Who are you?** Valid session.
2. **Are you an active member of this workspace?**
3. **Does your role allow this action?**
4. **Is the record in this workspace?** Enforced by the database as well as the code.
5. **Do you own it, or does your team?**
6. **Do the business rules allow it?** All changes, audit entries and events are saved in one transaction.
7. **Response:** only explicitly listed fields, with a request ID for tracing.

## The hardest consistency problems

- **Lead conversion (M05).** It must create or reuse the contact, company and deal, mark the lead converted, and write audit and events together, or do none of it. Retrying with the same key returns the same result.
- **Deal board (M05).** Concurrent drags and edits must never corrupt ordering or history. Every deal edit carries a version number; a stale edit gets a 409 conflict.
- **Reminders and email (M07).** A reminder must survive crashes, never fire after it was cancelled, and recheck permission just before sending.

## Rules for engineers

### Module boundaries
- The API is the composition root. Web routes and worker entry points are delivery adapters. HTTP tags can group routes more finely than contexts.
- Context layout: `apps/api/src/<context>/module.ts` for Nest wiring, and `public.ts` only when another context actually needs an operation. Keep DI tokens, command/query DTOs and explicit outcomes small. A consumer depends on the capability it needs; the composition root binds the owner's adapter locally.
- Pass IDs and DTOs across boundaries. Keep ORM rows, repositories, raw transaction handles and HTTP request objects inside adapters.
- A worker needing owner logic shares the owner implementation through a bounded workspace entry point when that worker ships.

### Cross-context consistency
- Use a synchronous local call when a command needs an authoritative decision now. Pass verified actor and tenant context. The callee enforces resource policy, including field visibility on reads.
- **Lead conversion:** Leads locks the lead, checks the idempotency key and calls Customers and Sales under one opaque unit of work. Each owner checks scope and writes its own tables. Infrastructure binds all participants to the same connection and transaction-local tenant context. Result, audit and outbox commit together; any failure rolls back all participants.
- Read-only reports compose narrow authorized aggregates from each owner. A cross-owner SQL projection needs an explicit contract covering columns, visibility, tenant filtering and consistency.
- **Lock order:** lead conversion locks the lead, then resolves customer records. A unique email conflict is handled without silent merge. Pipeline config locks the pipeline, then stages sorted by ID. All deal create/move/reorder/archive operations lock pipeline → sorted stages → deal. Optimistic versions are still required. Kanban order uses integer gaps with transactional rebalance.
- Audit and outbox are written in the same transaction. Retry deadlocks only for safe, bounded operations. No network calls inside a transaction.

### Events
- Persist the event in the source transaction. Version the public contract (for example `deal.won.v1`). Include a stable event ID, occurrence time, tenant ID, source record ID and only the data the consumer needs.
- Validate envelope and payload at delivery. Compatible changes add optional fields; incompatible semantics get a new version, and queued older versions stay replayable during the transition.
- Consumers deduplicate by event ID and handler, atomically with their local effects. They re-read current state and authorization before delivery. External sends are at-least-once.

### Tenant isolation in the database
- For tenant transactions, run `set_config('app.workspace_id', workspaceId, true)` on the same pooled connection. RLS policies use `NULLIF(current_setting('app.workspace_id', true), '')::uuid` in both USING and WITH CHECK.
- The app role is not the table owner and has no BYPASSRLS. Migration runs under a separate role. Workspace creation, listing a user's own memberships and invitation lookup use context-keyed row-level-security policies (D31): no privileged role, function or RLS bypass exists ([Platform §2](modules/platform/specification.md#2-context-and-bootstrap-access-req-plt-002-006)). Test pool reuse.
- A worker takes tenant context from the persisted event, never from a queue payload alone.

### Background jobs
- PostgreSQL is the source of truth. The relay claims bounded rows with `SKIP LOCKED` and an expiring lease, commits, publishes with a stable job ID, and records publication. Unprocessed events are reconciled even after publish. Consumer effects and the processed marker commit atomically.
- Retries use exponential backoff with jitter, max 5 attempts by default. Failed records are visible to operators; replay is authorized.
- Reminder generation increments on every change, so stale jobs do nothing. Revalidate immediately before email; the unavoidable send/cancel race is acknowledged. Use provider idempotency where supported; email is not exactly-once.
- Redis queues use persistence and `noeviction`. No cache may share Redis in a way that can evict queue keys.

### API contracts
Module owners maintain paths and schemas under `docs/openapi/modules/`. Redocly bundles them into `docs/openapi/generated/openapi.json`; openapi-typescript generates `packages/api-client/src/generated/`. Browser-safe input validation stays in `packages/contracts`. Nest owns runtime validation, policy, transactions and persistence. At D13 cutover, Swagger and the client move to the bundle together after parity checks. See [openapi/README.md](openapi/README.md).

### Operations
Bound pool sizes across API and worker; set timeouts and backpressure. If Redis is down, auth rate limits fail closed, the outbox is preserved and optional caches are bypassed. Liveness checks only the process; readiness checks each service's required dependencies. Migrations run in a dedicated job using expand/backfill/contract, lock timeouts, and concurrent indexes outside transactions. Encrypted off-site backups with restore drills. Never deploy without explicit owner approval.

### Configurable data
Typed core entities plus configurable pipelines, a standard-field registry and a safe filter compiler. See [metadata-driven-design.md](metadata-driven-design.md).

### Web client: loading and asynchronous state
The user-facing rules are in [ui-ux.md §10 "Loading state and async UI"](ui-ux.md#loading-state-and-async-ui); this section records the structure behind them (D70, proposed).

- **Start-up.** Pages are client components behind one session gate per area (`SignedIn` in `features/tenancy/session.tsx`; `app/w/layout.tsx` for every workspace page). The server cannot know the session, so the first paint is the area's own skeleton. The gate confirms the identity once, then mounts one TanStack Query client for that identity; an identity this tab already holds renders at once and is re-checked behind the page (D68 R-1). Server-first session resolution would remove the cold-start skeleton; it is a recorded future improvement, not decided.
- **Route boundaries.** `app/w/[workspaceId]/layout.tsx` (the shell) never remounts on navigation inside a workspace. `loading.tsx` sits at the workspace root and in each section (`companies`, `contacts`, `leads`, `deals`, `settings`), so links between sections and from a list to a detail both get an immediate page-area skeleton. Next.js prefetches these boundaries with visible links. A link clicked before its prefetch arrives waits one round trip for the boundary (W-L1). Changing workspace runs as a transition: until the new workspace renders, the old workspace's navigation is `inert`, so neither a click nor a hover prefetch reaches the workspace being left. The page area then remounts (`key={workspaceId}`), and the shell cancels and removes the previous workspace's queries first (AC-TEN-010, TM-14).
- **Queries.** One client per identity: `staleTime` 30 s, no refetch on window focus, one silent retry for network failures only, `networkMode: "always"` so offline is a failure the user sees rather than a silent pause. Keys start `["identity", userId, "workspace", workspaceId, feature, …]`, and a feature owns its keys and invalidation. States: no data → the component's skeleton; data → content, with `keepPreviousData` for list parameters; failure → `failureScope()` (`features/tenancy/api.ts`). Network, 5xx and 429 failures with data shown keep the data and add `RefreshFailure`. Any other status is authoritative and drops it.
- **Mutations.** Never retried automatically (`retry: false`), so a non-idempotent write is never repeated by the client; lead conversion also sends an `Idempotency-Key`, so retrying it on purpose is safe. The control that started a mutation owns its pending state (`Button pending`). Success updates the cache with the server's answer (`setQueryData`), then invalidates the affected lists; that refetch is a background refresh under the rule above. Optimistic updates exist only where the specification requires them (the deal board) and roll back on failure.
- **Session transitions and races.** Session checks share one in-flight request and run under a cross-tab Web Lock; an epoch discards a check overtaken by sign in, sign out or a change announced by another tab, so a late answer cannot restore an identity after sign out. When the identity changes in any tab, the gate cancels queries and clears the cache. When a data request finds the session ended, every tab is sent to sign in (D68 R-1).
- **Shared components.** `components/ui` (`Skeleton`, `Spinner`, `Button` with `pending`) and `components/shared` (`LoadingStatus`, `PageSkeleton`, `ErrorState`, `RefreshFailure`, `SubmitButton`) are presentation only and import no feature. Features compose them into skeletons shaped like their own content. Transport rules (`ApiFailure`, `failureScope`) belong to tenancy's transport and reach other features through `features/tenancy/public.ts`.
- **Trade-offs.** No global loading store: every state lives with its owner, which keeps modules independent but means each view applies the pattern itself (the ui-ux checklist and the browser test guard it). No delayed or minimum-duration indicators: a skeleton is the first paint, so a delay would only add blank time. Back and forward navigation shows cached data at once and refreshes it in the background.

### Extracting a module later (Strangler Fig)
Extract only a context with a measured need and a separable consistency boundary. Capture its API, event and policy behavior in contract tests first. Switch callers through the existing interface, migrate owned data with reconciliation, route writes through one owner, compare scoped reads before switching traffic, and keep a reversible route until verified. A context in an indivisible transaction (such as conversion) stays co-located until an approved consistency redesign exists.
