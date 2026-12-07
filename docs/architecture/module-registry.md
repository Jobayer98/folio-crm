# Module registry and dependency matrix

Status: Accepted 2026-12-04 (design program Phase 2). `[OPEN]` items are resolved in the owning module specifications.
Purpose: the one list of modules (`MOD-*`), what each owns, how they may depend on each other, and what is forbidden.
Depends on: [domain model](domain-model.md), [architecture](../architecture.md) (D01, D14), [database design](../database-design.md#who-owns-which-tables), [scope](../product/scope.md) (D24), [event catalog](event-catalog.md).
Authoritative for: module codes, module ownership, dependency direction and the inter-module contract list. Table-level detail stays in [database design](../database-design.md); HTTP contracts stay in [OpenAPI](../openapi/README.md).

## In plain terms

The MVP has eight business modules and two technical ones. Each owns its own data. They depend on each other in one direction only, so no two modules call each other in a loop. Phase 2 found two loops that the current documents would have created, and proposes how to break them (D27). Later modules (Post-MVP) are listed with their codes and intended owners so nobody re-uses a name or grabs another module's data.

## 1. Registry

| Code | Module | Code location | Release | Responsibility | Owned data | Status |
|---|---|---|---|---|---|---|
| MOD-IDN | Identity | `apps/api/src/auth` | MVP | Users, credentials, sessions, verification, recovery; authenticates requests | `users`, `auth_sessions`, `password_reset_tokens`, `email_verification_tokens` | Built (M02) |
| MOD-TEN | Tenancy | `apps/api/src/tenancy` | MVP | Workspaces and settings, memberships and roles, teams, invitations, actor context, visibility policy, workspace erasure | `workspaces`, `workspace_memberships`, `teams`, `team_members`, `invitations` | M03 |
| MOD-AUD | Audit | `apps/api/src/audit` | MVP | Append-only, redacted audit trail and its authorized listing | `audit_logs` | M03 (list M09) |
| MOD-CUS | Customers | `apps/api/src/customers` | MVP | Companies and contacts, normalization, duplicate suggestions | `companies`, `contacts` | M04 |
| MOD-LEA | Leads | `apps/api/src/leads` | MVP | Lead capture, assignment, qualification; orchestrates conversion | `leads` | M04–M05 |
| MOD-SAL | Sales | `apps/api/src/sales` | MVP | Pipelines, stages, deals, deal contacts, board order, append-only deal lifecycle history, currency lock trigger | `pipelines`, `pipeline_stages`, `deals`, `deal_contacts`, `deal_history` | M05 |
| MOD-ENG | Engagement | `apps/api/src/engagement` | MVP | Activities, tasks, reminders, timeline, onboarding-task rule | `activities`, `tasks`, `reminders` | M06–M07 |
| MOD-ANL | Analytics | `apps/api/src/analytics` | MVP | Field registry, filter compiler, search, metrics, reports | None. Reads through owners' query capabilities or approved read projections | M08 |
| MOD-PLT | Platform reliability | `packages/database`, shared API infrastructure, `apps/worker` | MVP-supporting | Pool and unit of work (D22), idempotency, outbox relay, jobs, delivery adapters (email) | `idempotency_keys`, `outbox_events`, `processed_events`. Key scope and event meaning stay with the command or event owner | M05–M07 |
| MOD-HLT | Health | `apps/api/src/health` | MVP-supporting | Liveness and readiness probes | None | Built (M01) |

Post-MVP and Advanced modules (charter depth only, D15). Codes are reserved now.

| Code | Module | Capabilities | Will own (candidate) | Depends on |
|---|---|---|---|---|
| MOD-DAT | Data transfer | CAP-030 import, CAP-031 export | Import and export jobs, files | Owners' public commands and queries, PLT |
| MOD-CFG | Customization | CAP-040 custom fields, CAP-041 saved views, CAP-033 tags | Field definitions, values, views, tags | TEN, owners via registry |
| MOD-FIL | Files | CAP-035 attachments | File metadata; object storage | TEN, owners |
| MOD-NTF | Notifications | CAP-036 in-app notifications | Notifications, preferences | TEN, events |
| MOD-INT | Integrations | CAP-050 platform, CAP-062 API keys | Connections, encrypted credentials, webhook intake | TEN, PLT |
| MOD-COM | Conversations | CAP-051–CAP-054 | Communication accounts, inboxes, conversations, messages | INT, TEN, CUS, LEA |
| MOD-ACQ | Acquisition | CAP-060, CAP-061, CAP-063, CAP-064 | Forms, mappings, sources, campaigns | INT, LEA, CFG |
| MOD-AUT | Automation | CAP-070, CAP-071 | Rules, runs | Events, owners' public commands |
| MOD-BIL | Billing | CAP-080 | Plans, subscriptions, entitlements | TEN, INT |
| MOD-SOP | Sales operations | CAP-090–CAP-094 | Catalog, quotes, invoices, targets | SAL, CUS, FIL |
| MOD-SUP | Support | CAP-100 | Tickets | COM, CUS |
| MOD-OPS | Operator console | CAP-037 | Operator accounts and actions | TEN, AUD |

Extensions inside existing modules: departments, custom roles and sharing (CAP-042) in TEN; merge (CAP-034) and lifecycle stages (CAP-101) in CUS; rule-based scoring (CAP-065) in LEA; usage analytics (CAP-038) in ANL or OPS, decided in its charter.

## 2. Dependency order (MVP)

Arrows mean "depends on". Every MVP module may use Platform (PLT); those arrows are omitted.

```mermaid
flowchart BT
  IDN[MOD-IDN Identity]
  AUD[MOD-AUD Audit]
  TEN[MOD-TEN Tenancy] --> IDN
  TEN --> AUD
  CUS[MOD-CUS Customers] --> TEN
  CUS --> AUD
  SAL[MOD-SAL Sales] --> CUS
  SAL --> TEN
  LEA[MOD-LEA Leads] --> SAL
  LEA --> CUS
  LEA --> TEN
  ENG[MOD-ENG Engagement] --> LEA
  ENG --> SAL
  ENG --> CUS
  ENG -. "EVT deal-won (event contract only)" .-> SAL
  ANL[MOD-ANL Analytics] --> ENG
  ANL --> LEA
  ANL --> SAL
  ANL --> CUS
```

Layer order, lowest first: Platform → Identity, Audit → Tenancy → Customers → Sales → Leads → Engagement → Analytics. A module may depend only on modules below it. Sales, Leads and Engagement also call Audit; those arrows are omitted.

### Loops found and how they are broken (D27, proposed)

| Loop the documents implied | Why it appears | Resolution |
|---|---|---|
| Tenancy ↔ Audit | Tenancy writes audit entries for membership changes; listing audit needs Tenancy's role check | The request pipeline (authenticate → active membership → role permission) runs before every controller and hands each module a verified **actor context**. Audit only needs that context's type, so Audit depends on nothing. Tenancy depends on Audit's append capability |
| Tenancy ↔ Sales | Tenancy must refuse a currency change after the first deal, which only Sales knows | Tenancy owns a `currency_locked_at` flag on the workspace. Sales calls Tenancy's `lockCurrency` in the transaction that creates the first deal. Tenancy never asks Sales anything |

## 3. Dependency matrix (MVP)

Mechanism: **Pipeline** = request pipeline step; **Call** = synchronous in-process call to the target's `public.ts`; **UoW** = call joined to the caller's unit of work (same connection and transaction); **Event** = outbox event consumed asynchronously; **Job** = scheduled background work. The target owns the data in every row.

| # | From → To | Purpose | Contract (planned name) | Mechanism | Consistency | Failure behaviour |
|---|---|---|---|---|---|---|
| 1 | Pipeline → IDN | Authenticate the session | `authenticate(accessToken)` | Pipeline | Strong | 401, no further steps |
| 2 | Pipeline → TEN | Resolve active membership and role; check role permission | `resolveActor(userId, workspaceId)`, `can(actor, permission)` | Pipeline | Strong | 403, or 404 for a workspace the user cannot see |
| 3 | CUS, LEA, SAL, ENG, ANL → TEN | Visibility scope; active-member check for owners and assignees | `visibilityScope(actor)`, `assertActiveMember(actor, membershipId)` | UoW | Strong, same transaction | Deny (404 for records, 400 for an invalid owner) |
| 4 | TEN → IDN | Find a user by email for invitations; member display names | `findUserByEmail`, `describeUsers(ids)` | Call | Read committed | Invitation proceeds as for an unknown address |
| 5 | TEN, CUS, LEA, SAL, ENG → AUD | Record the change | `append(entry)` | UoW | Atomic with the change | Whole command rolls back |
| 6 | LEA → CUS | Create or reuse contact and company during conversion | `createForConversion`, `assertReusable` | UoW | Atomic (BR-LEA-003) | Whole conversion rolls back |
| 7 | LEA → SAL | Create the optional deal with its first history entry | `createDealForConversion` | UoW | Atomic | Whole conversion rolls back |
| 8 | SAL → CUS | Check the company and contacts exist and are visible | `assertVisible(actor, refs)` | UoW | Strong | 400 or 404 |
| 9 | SAL → TEN | Lock the workspace currency at the first deal | `lockCurrency(workspaceId)` | UoW | Atomic | Deal creation rolls back |
| 10 | ENG → CUS, LEA, SAL | Check an activity or task target exists and is visible | `assertVisible(actor, target)` | UoW | Strong | 404 |
| 11 | ENG → LEA | List leads converted into a record, for its timeline | `convertedLeadsFor(record)` | Call | Read committed | Timeline loads without lead history and says so |
| 12 | SAL ⇒ ENG | Create the onboarding task when a deal is first won | `EVT-sales.deal-won.v1` | Event | Eventual, at least once, deduplicated | Retry with backoff; failed events visible and replayable |
| 13 | ENG → PLT | Schedule and deliver reminders | Reminder job, email delivery | Job | Eventual | Retry; recheck before send |
| 14 | TEN ⇒ PLT | Send invitation email | `EVT-tenancy.invitation-issued.v1` (D26) | Event | Eventual | Retry; member can resend |
| 15 | IDN → PLT | Verification and reset email | Post-commit direct send today (D11); event at M07 (D26) | Call, then Event | Best effort, then eventual | 503 or silent per the existing contract |
| 16 | ANL → CUS, LEA, SAL, ENG | Lists, search, metrics | Owner query capabilities or approved read projections | Call | Snapshot per query | 503 |
| 17 | HLT → PLT | Database and Redis readiness | `ping()` | Call | — | 503 |
| 18 | ENG → CUS, SAL | Related contacts and deals of a company, for timelines | `contactIdsForCompany`, `dealIdsFor` (TA-2) | Call | Read committed | Timeline notes missing history |
| 19 | ANL → CUS, LEA, SAL | Filters, search, report aggregates | `query`, `search`, `reportAggregates`, `funnel`, `stageDurations`, `conversionCohort` (D36) | Call | Snapshot per query | 503 |
| 20 | ENG, ANL, SAL, CUS → TEN | Workspace time zone, currency and phone region | `workspaceSettings` (V-05) | Call | Read committed | 503 |
| 21 | Delivery handlers → TEN | Assignee email for reminders | `deliveryAddress` (V-06) | Call | Read committed | Reminder retried |
| 22 | TEN, CUS, LEA, SAL, ENG, AUD → PLT | Register purgers and the erasure-completion callback | Purger port (Platform §10) | Registration at start-up | — | Erasure fails closed |

Rows 6, 7 and 9 are the only cross-module writes in one transaction. Any new one needs a decision record (D14).

## 4. Prohibited

- Reading or writing another module's tables, directly or through raw SQL. Foreign keys grant integrity, never access ([database design](../database-design.md#ownership-in-code)).
- Importing anything from another module except its `public.ts`, or its `module.ts` for Nest wiring.
- Calling a module above you in the layer order. Use an event, or move the orchestration to the higher module.
- Passing ORM rows, repositories, transaction handles or HTTP request objects across a module boundary.
- Trusting a role, workspace or owner value from a client or a queue payload.
- Adding a cross-module event without a named consumer (D28) or a synchronous call where the matrix says event.

## 5. Contract versioning

- In-process contracts (`public.ts`) change with their callers in the same change. Breaking changes are allowed but must update every caller and its tests together.
- Events are versioned (`.v1`). A new incompatible version runs alongside the old one until queued old events are drained ([event catalog](event-catalog.md)).
- HTTP contracts follow D13 and the [OpenAPI workflow](../openapi/README.md).
