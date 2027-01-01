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
| MOD-IDN | Identity | `apps/api/src/auth` | MVP | Users, credentials, sessions, verification, recovery; authenticates requests | `users`, `auth_sessions`, `password_reset_tokens`, `email_verification_tokens`, `user_security_events`, `user_mfa`, `mfa_recovery_codes`, `mfa_challenges` | Built (M02); locking, disabling and security events (D211); two-step sign-in (M23-C01) |
| MOD-TEN | Tenancy | `apps/api/src/tenancy` | MVP | Workspaces and settings, memberships and roles, teams, invitations, actor context, visibility policy, workspace erasure | `workspaces`, `workspace_memberships`, `teams`, `team_members`, `invitations` | M03 |
| MOD-AUD | Audit | `apps/api/src/audit` | MVP | Append-only, redacted audit trail and its authorized listing | `audit_logs` | M03 (list M09) |
| MOD-CUS | Customers | `apps/api/src/customers` | MVP | Companies and contacts, normalization, duplicate suggestions | `companies`, `contacts` | M04 |
| MOD-LEA | Leads | `apps/api/src/leads` | MVP | Lead capture, assignment, qualification; orchestrates conversion | `leads` | M04–M05 |
| MOD-SAL | Sales | `apps/api/src/sales` | MVP | Pipelines, stages, deals, deal contacts, board order, append-only deal lifecycle history, currency lock trigger | `pipelines`, `pipeline_stages`, `deals`, `deal_contacts`, `deal_history` | M05 |
| MOD-ENG | Engagement | `apps/api/src/engagement` | MVP | Activities, tasks, reminders, timeline, onboarding-task rule | `activities`, `tasks`, `reminders` | M06–M07 |
| MOD-ANL | Analytics | `apps/api/src/analytics` | MVP | Field registry, filter compiler, search, metrics, reports | None. Reads through owners' query capabilities (Support's too, from M28) or approved read projections | M08 |
| MOD-PLT | Platform reliability | `packages/database`, shared API infrastructure, `apps/worker` | MVP-supporting | Pool and unit of work (D22), idempotency, outbox relay, jobs, delivery adapters (email) | `idempotency_keys`, `outbox_events`, `processed_events`. Key scope and event meaning stay with the command or event owner | M05–M07 |
| MOD-HLT | Health | `apps/api/src/health` | MVP-supporting | Liveness and readiness probes | None | Built (M01) |

Post-MVP and Advanced modules (charter depth only, D15). Codes are reserved now.

| Code | Module | Capabilities | Will own (candidate) | Depends on |
|---|---|---|---|---|
| MOD-DAT | Data transfer | CAP-030 import, CAP-031 export | Proposed (D130): `apps/api/src/data-transfer`; owns `import_jobs`, `import_rows`, `export_jobs`, export files ([specification](../modules/data-transfer/specification.md)) | ANL, CFG, TEN, AUD, PLT; owners through B2 `import` and `export` participants |
| MOD-CFG | Customization | CAP-040 custom fields, CAP-041 saved views, CAP-033 tags | Proposed (D129): `apps/api/src/customization`; owns `option_sets`, `option_set_options`, `custom_field_definitions`, `tags`, `saved_views`, `member_view_defaults`; values stay on owners (D107) ([specification](../modules/customization/specification.md)) | TEN, AUD, PLT. Called by CUS, LEA, SAL, ANL; calls none of them |
| MOD-FIL | Files | CAP-035 attachments | Built (D199): `apps/api/src/files`; owns `files` and Blob store objects ([specification](../modules/files/specification.md)) | CUS, LEA, SAL (`assertVisible`), TEN, AUD, PLT; COM and SOP through B2 `file-parent` |
| MOD-NTF | Notifications | CAP-036 in-app notifications | Built (D132, D172): `apps/api/src/notifications`; owns `notifications`, `notification_preferences` ([specification](../modules/notifications/specification.md)) | Events; B2 `notification-subject`; TEN, PLT §20 |
| MOD-INT | Integrations | CAP-050 platform, CAP-062 API keys | Built (M13, M19-C01): `apps/api/src/integrations`; owns `integration_connections`, `integration_credentials`, `integration_account_routes`, `integration_oauth_states`, `integration_sync_runs`, `api_keys`, `webhook_subscriptions`, `webhook_deliveries` ([specification](../modules/integrations/specification.md)) | TEN, AUD, PLT |
| — | Public API | CAP-062 public API v1 | Built (D182): `apps/api/src/public-api`; owns no tables. It authenticates an API key and calls the owners' own commands as the key ([Integrations BR-INT-016](../modules/integrations/specification.md)) | INT, LEA, CUS, TEN, PLT |
| MOD-COM | Conversations | CAP-051–CAP-054 | Built (D133, D173 to D180, D200): `apps/api/src/communication`; mailbox accounts and inboxes (M18-C01), inbound sync, conversations and links (M18-C02), conversation scope, assignment, notes and the inbox (M18-C03), sending and templates (M18-C04) the Gmail and Microsoft 365 adapters (M18-C05, C06), and email HTML, merge, the record tab, timeline and search (M18-C07) and attachments through Files; provider adapters register as `MailboxAdapters`; owns channel accounts, inboxes, conversations, messages, templates, sync states and channel consents ([specification](../modules/conversations/specification.md)) | INT, FIL, LEA, CUS, ENG (timeline port), CFG, TEN, AUD, PLT |
| MOD-ACQ | Acquisition | CAP-060, CAP-061, CAP-063, CAP-064 | Core specified (D121): `apps/api/src/acquisition`; owns `capture_sources`, `capture_field_mappings`, `lead_submissions` ([specification](../modules/acquisition/specification.md)); forms (`capture_forms`, `capture_form_versions`) and the lead sources report proposed (D134) | INT, LEA, CUS, TEN, AUD, PLT; CFG from S2 |
| MOD-AUT | Automation | CAP-070, CAP-071 | Built (D135, D186 to D189): `apps/api/src/automation`; owns rules, versions, runs, steps, schedule marks, routing rules and states ([specification](../modules/automation/specification.md)) | Events; owners public commands; NTF, COM, ACQ, LEA, SAL, CUS, ENG, CFG, TEN, AUD, PLT |
| MOD-BIL | Billing | CAP-080 | Built (M24; D191, D194, D195): `apps/api/src/billing`, `apps/web/features/billing`; owns `billing_plans`, `billing_plan_versions`, `billing_addons`, `billing_coupons`, `billing_coupon_plans`, `billing_redemptions`, `subscriptions`, `subscription_addons`, `usage_meters`, `billing_events`, `billing_invoices`, `billing_payments`, `billing_refunds`, `billing_disputes`, `billing_erased_revenue`, `subscription_events` ([specification](../modules/billing/specification.md)) | TEN, PLT; implements the Platform `entitlements` port; built right after M12 (D149) |
| MOD-SOP | Sales operations | CAP-090–CAP-094 | Built (M21; D196 to D198, D201): `apps/api/src/sales-operations`, `apps/web/features/sales-operations`; owns `products`, `quotes`, `quote_lines`, `quote_share_links`, `quote_number_sequences`, `sales_targets` ([specification](../modules/sales-operations/specification.md)); invoices stay after W4 | SAL, CUS, FIL, TEN, AUD, PLT |
| MOD-SUP | Support | CAP-100 | Built (M28; D245 to D248): `apps/api/src/support`, `apps/web/features/tickets`; owns `tickets`, `ticket_events`, `sla_policies`, `business_hours` ([specification](../modules/support/specification.md)) | COM, CUS, CFG, NTF, PLT |
| MOD-CAL | Calendar | CAP-055 | Built (M26; D142): `apps/api/src/calendar`, `apps/web/features/calendar`; owns `meetings`, `meeting_attendees`, `availability`, `calendar_links`, `calendar_events`, `busy_blocks`, `booking_addresses`, `booking_pages`, `booking_links` ([specification](../modules/calendar/specification.md)) | ENG, LEA, CUS, SAL, NTF, TEN, AUD, PLT, INT, ACQ, CFG |
| MOD-MKT | Marketing | CAP-066 | In progress (M27; D143): `apps/api/src/marketing`, `apps/web/features/segments`; built: `segments` (M27-C01); to come: campaigns, recipients, links, suppressions ([specification](../modules/marketing/specification.md)) | COM, CUS, LEA, CFG, PLT |
| MOD-AIA | Assistant | CAP-120 | Proposed (D147): `apps/api/src/assistant`; owns `assistant_settings`, `assistant_requests` ([specification](../modules/assistant/specification.md)) | Public reads and commands of LEA, CUS, SAL, ENG, COM, SUP, CAL, CFG; PLT |
| MOD-SIT | Sites | CAP-128 | Proposed (D148): `apps/api/src/sites`; owns sites, pages, versions, assets, domains, funnels, daily visits ([specification](../modules/sites/specification.md)) | ACQ, CAL, FIL, PLT |
| MOD-OPS | Operator console | CAP-037 | In progress (M34; D205, D206): `apps/api/src/operator-console`, `apps/admin`; built: operators, roles, sessions, links, operator log, the web app with sign-in, audit log and My account (D207), administrators and roles (D208), system health, jobs and webhook logs (D209), businesses with daily statistics (D210), users (D211), overview, notices and search (D212), the billing pages (D217 to D223), modules and feature flags (D224), integration providers (D225), system emails (D226), announcements (D227), support tickets (D228), support access (BR-OPS-040), platform settings (BR-OPS-042); owns operators, roles, sessions, operator log, notifications, announcements, support requests and access, workspace and subscription statistics ([specification](../modules/operator-console/specification.md)). Plan versions and coupons stay with BIL, flags and settings with PLT, suspension with TEN, user status with IDN | TEN, IDN, BIL, INT, PLT; one count each from CUS, LEA, SAL, FIL, AUT; pipeline and stage names from SAL, for approved access; time of the last entry from AUD |

Extensions inside existing modules: departments, custom roles, sharing (CAP-042) and bulk reassignment (CAP-043) in TEN, proposed D131; merge (CAP-034) in CUS, proposed D131; lifecycle stages (CAP-101) as a CFG option set used by CUS, proposed D129; rule-based scoring (CAP-065) in LEA, proposed D134; the signal stream (B9) in PLT, proposed D132; usage analytics (CAP-038) in ANL or OPS, decided in its charter. Expansion (D138): MFA in IDN (D139); WhatsApp and channel consent in COM (D141); invoices and payments in SOP (D145); team report in ANL and outbound webhooks in INT (D146).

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

Layer order, lowest first: Platform → Identity, Audit → Tenancy → Customers → Sales → Leads → Engagement → Conversations → Analytics. A module may depend only on modules below it. Sales, Leads and Engagement also call Audit; those arrows are omitted.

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
| 22 | All modules with tenant tables → PLT | Register purgers; Tenancy also registers the target (which workspaces are due, start, completion) | Purger port (Platform §10) | Registration at start-up | — | Erasure fails closed |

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

## 6. Participant kinds (D106, from M12)

A lower module defines a kind; higher modules register implementations at start-up ([Platform §13](../modules/platform/specification.md#13-participant-registry-b2-req-plt-021)). Dependencies still point downward. Kinds accepted so far: `purge` (PLT), `principal-resolver` (TEN), `sealed-secret-holder` (PLT). Kinds named for later sessions: `merge` (CUS), `reassign` (TEN), `import` (DAT), `timeline-source` (ENG), `assignment-policy` (LEA; built, D189). A kind whose participants join the caller's unit of work (merge, reassign, import) is added to the list of sanctioned cross-module writes under §3, with its failure behaviour, when its session is accepted.
