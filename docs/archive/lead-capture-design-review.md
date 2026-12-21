# Lead capture integrations: architecture review

> **Archived 2026-12-21 (D149).** Kept as a record. Do not plan or build from it: the [implementation plan](../implementation-plan.md) and the module specifications are current.

Status: Proposed 2026-12-20 (design session P9-S0a, REVIEW). Not approved. Writes no code, migrations or infrastructure. Nothing here changes an approved document; proposed changes are listed in §8.
Purpose: review the [post-MVP architecture](../architecture/post-mvp-architecture.md) against the owner's lead-capture design (Meta, Google Ads, TikTok and custom webhooks, each workspace with its own credentials), resolve the differences, and give one incremental implementation plan.
Depends on: [post-MVP architecture](../architecture/post-mvp-architecture.md) (§2 principles, §4 B1–B8, §7.1 MOD-INT, §8.1 MOD-ACQ, §9.1 routing, §11 sessions), [module registry](../architecture/module-registry.md), [post-MVP charters](../modules/post-mvp-charters.md) (MOD-INT, MOD-ACQ), [leads specification](../modules/leads/specification.md), [WF-04](../workflows/lead-lifecycle.md#wf-04--third-party-lead-ingestion-post-mvp-charter), [Platform §7](../modules/platform/specification.md#7-outbox-relay-and-processed-events-req-plt-010-m05m07), decisions D104–D112.
Authoritative for (once accepted): the lead-capture phase order and the module/table placement in §4–§5. Not for: requirements, HTTP contracts or business rules, which the MOD-INT and MOD-ACQ specifications (sessions S5, S8) own.

## In plain terms

The owner's design and the architecture document agree on the important things: each workspace connects its own accounts, everything from outside is saved before it is processed, provider code sits behind adapters, and a submission is kept apart from the lead it creates.

They differ in four places, and this plan settles each one (with the owner's confirmation where it is a business choice):

1. **Order.** The document builds lead capture in W3, after custom fields and import. The owner's roadmap starts with it. This plan pulls a lead-capture slice forward, because only the custom-field part of mapping needs W1 (§6).
2. **Folders.** The owner sketched a four-layer `modules/` tree. Folio already has `apps/api/src/<context>/`. This plan keeps that and puts provider code in an `adapters/` folder, which the architecture check can enforce (§4).
3. **Leads have no pipeline or stage** in Folio; deals do. "Set pipeline and stage" needs an owner answer (§9, question 2).
4. **Ad platforms that send every customer's events to one Folio address** need a safe way to find the right workspace. The document's per-connection webhook URL does not cover that case (finding F1).

No provider behaviour (Meta, Google, TikTok) is stated as fact here. Each one is checked against official documentation, with links and dates, before its adapter is specified (gate V-1 to V-3).

## 1. Review of the post-MVP architecture

Scope: [post-mvp-architecture.md](../architecture/post-mvp-architecture.md) as a whole, with depth on the parts lead capture touches (§4, §7.1, §8.1, §9.1, §11). Method: reading against the module registry, Leads and Platform specifications, and the owner's design (images 1–6 of the request, 2026-12-20).

### 1.1 What is sound

- **Principles have enforcement** (§2). P2 (adapters only), P4 (inbox first) and P5 (one condition meaning) are the right foundations for lead capture.
- **The building blocks match the owner's pipeline.** B6 is the owner's "webhook gateway", B7 is the "persistent event inbox", B4 and B5 cover outbound calls and credentials, and B1 gives integrations their own audited principal.
- **The dead-letter path already exists.** Platform §7 retries up to 5 times, then writes `event_handler_failures`, and an authorized replay re-runs the job. The owner's "retries and dead-letter queue" is an extension of this, not new infrastructure.
- **Leads stays the only writer of leads** (WF-04, P1), and duplicates are hinted, never merged automatically.

### 1.2 Findings, highest risk first

| # | Risk | Finding | Evidence | Recommendation |
|---|---|---|---|---|
| F1 | High | **Webhook fan-in is not designed.** §7.1 routes intake by `POST /hooks/<provider>/<publicId>`, one URL per connection. An ad platform whose developer app has one callback URL for all its users would send every workspace's events to one Folio address. To route them, Folio must find the workspace from an external ID (a page or advertiser account) *before* it knows the tenant, and RLS does not allow that lookup | §7.1 "Webhook intake"; B7 key `(workspace, source, external_id)`; owner image 1 (one registered app per provider) | Support two intake shapes in B6/B7: **per-connection URL** (custom webhook; providers that allow a URL per subscription) and **per-provider app URL**. For the second, add an `integration_account_routes` lookup `(provider, external_account_id) → workspace, connection`, read through a context-keyed policy like the invitation lookup (D31), never a bypass role. Ledger rows from an app URL are stored first with the workspace still unresolved, then resolved by the job. Which providers need this is gate V-1 to V-3 |
| F2 | High | **Two workspaces can claim the same external account.** An agency may manage a client's page, and the client may also connect it. With fan-in (F1), one event then belongs to two workspaces, or the second connection silently takes it from the first | Owner image 1 (agencies as workspaces); no rule in §7.1 | Owner decision (§9, question 4). The safe default: one active route per `(provider, external_account_id)`; a second workspace's connect attempt fails with a clear message and no tenant information |
| F3 | High | **The default owner of an integration-created lead is undefined.** BR-LEA-016 says an omitted owner means "the creator", but the creator here is an `INTEGRATION` principal, not a member. Leads would end up with no owner or an invalid one | Leads spec BR-LEA-016 and §G `ownerMembershipId`; D105 | Each capture source carries an explicit assignment: a fixed active member or unassigned, until AUT routing exists. Leads' create command must refuse an owner outside the integration's ceiling. This is a rule change, so it needs owner approval (§9, question 3) |
| F4 | Medium | **Lead capture waits until W3** (S8), behind CFG, DAT, FIL, NTF and COM. Only custom-field mapping actually depends on that earlier work | §11 order logic; charter MOD-ACQ "Depends on MOD-CFG" | Pull a lead-capture slice forward (§6). Map to standard lead fields first; add custom fields when S2 is built. This changes D104's build order and needs a decision (§9, question 1) |
| F5 | Medium | **No model for sources, discovery or provider subscriptions.** §8.1 gives ad-platform sync one table row ("notification followed by a fetch … with a backfill job"). It leaves out choosing pages and forms, subscribing and unsubscribing, backfill history and reconciliation | §8.1 "Ad-platform sync" | Adopt the owner's tables with the owners in §5: `capture_sources`, `capture_field_mappings`, `lead_submissions` (ACQ) and `integration_sync_runs` (INT) |
| F6 | Medium | **Raw payload retention is unbounded in practice.** B7 keeps raw payloads "for a short, bounded period", but no period is set. Lead payloads are personal data | §4 B7; W10 (jurisdiction and retention) open | `[OPEN]` retention, owned by W10. Until then the specification must set a maximum, store the payload encrypted or redacted, and include it in erasure through a purger |
| F7 | Medium | **Routing lives in W4** (AUT), but the owner's wizard sets assignment while connecting (wizard step 5) | §9.1 routing; owner image 3 | Split it. A **per-source default** (a fixed member or unassigned) lives in ACQ and is passed to Leads' create command. **Rule-based routing** (round robin, conditions) stays in AUT behind the `assignment-policy` port, and overrides the default once it exists |
| F8 | Medium | **Integration-created leads need a source value.** BR-LEA-012 is a fixed list until CFG option sets exist | Leads spec BR-LEA-012; §6.1 option sets | Until S2, each capture source maps to a fixed value (`ADVERTISING`, `SOCIAL_MEDIA` or `WEBSITE`) and keeps the precise platform, form and campaign in `lead_submissions`. Migrate to option-set keys when S2 lands; nothing has to be rewritten |
| F9 | Medium | **Replay is operator-only.** Platform §7 replay is an audited CLI. The owner's phase 5 wants an integration dashboard, which implies a workspace Admin may replay a failed submission | Platform §7 "Retries and failures"; owner roadmap 05 | `[OPEN]` whether workspace Admins may replay. If yes: an audited, permission-checked command that re-queues a ledger row, never edits it |
| F10 | Low | **TikTok is not in the scope document.** CAP-063 says "ad-platform lead sync" without naming platforms, so a TikTok adapter fits the capability, but the charters list it only as unverified | Charters "In plain terms"; scope CAP-063 | Treat TikTok as one more CAP-063 adapter behind gate V-3. No new capability is needed |
| F11 | Low | **Test leads would pollute reports.** Wizard step 6 sends a test lead | Owner image 3 | `[OPEN]` whether test submissions create real leads. Proposal: mark the submission `is_test`, keep it out of attribution reads, and let the member archive the lead |
| F12 | Low | **The module tree conflicts with the code layout.** The proposed `modules/<name>/{domain,application,infrastructure,presentation}` does not match `apps/api/src/<context>/` or the architecture check | CLAUDE.md conventions; module registry "Code location" | Keep the existing layout and add `adapters/` (§4). P2 already names `adapters/` as the only place provider code may live |

### 1.3 Matches and conflicts with the owner's design

| Owner's design | Post-MVP architecture | Verdict | Resolution |
|---|---|---|---|
| One registered app per provider; workspaces connect their own accounts with independent credentials (image 1) | Connections per workspace, sealed by B5 (§7.1) | Match, with a gap | Add provider-app configuration (Folio-level client ID and secret from deployment config, never in the database per workspace) and fan-in routing (F1, F2) |
| Webhook gateway: verification, authentication, receipt (image 2) | B6 plus `WebhookVerifier` (§4, §7.1) | Match | — |
| Persistent event inbox (image 2) | B7 inbound ledger | Match | The owner's `webhook_events` **is** B7; one generic Platform table, not one per module |
| Job queue with retries and dead-letter (image 2) | Outbox, BullMQ, `event_handler_failures` (Platform §7) | Match | Reuse it; add a separate queue per provider (P10) |
| Provider adapter layer (image 2) | Ports and adapters, ACL (P2, P3) | Match | — |
| Normalization: mapping, validation, deduplication (image 2) | Declarative mapping, closed transforms, duplicate hints from Leads (§8.1) | Match | Dedup means linking a submission to an existing lead or flagging it, never merging (§9, question 5) |
| CRM lead management: create, assign owner, **set pipeline and stage** (image 2) | Leads' public create command; leads have status, no pipeline | **Conflict** | §9, question 2 |
| Notifications, automation, analytics downstream (image 2) | NTF (W2), AUT (W4), ANL attribution (§8.1) | Match | Through events with named consumers (D28) |
| Integrations page with Connect or Manage and a 7-step Meta wizard (image 3) | Not designed (UI belongs to specifications) | Gap | Adopt as the UX outline for S5 and S8; follow ui-ux.md |
| Tables `integration_connections`, `integration_credentials`, `integration_sources`, `field_mappings`, `webhook_events`, `lead_submissions`, `integration_sync_runs` (images 4–5) | Connections and vault (INT), ledger (B7), mappings and attributions (ACQ) | Match, with naming and ownership changes | §5 |
| `lead_submissions` separate from `leads` (image 5) | `lead_attributions` written once at creation (§8.1) | Compatible, owner's is better | `lead_submissions` replaces `lead_attributions`: one row per submission, so a repeat enquiry keeps its attribution without a second lead |
| `routing/` inside lead-capture (tree) | Routing in AUT (§9.1) | Partial conflict | F7 |
| Roadmap: foundation → custom webhook → Google → mapping and routing → reliability → Meta → TikTok → hardening (image 6) | W1 → W4 with INT in S5 and ACQ in S8 | **Conflict in order** | §6 |
| "Baseline durability, security and idempotency from the first webhook milestone" (image 6) | P4, P9 and B6/B7 before any intake | Match | Phase 2's exit criteria require it (§6) |

## 2. Pipeline

```mermaid
flowchart TB
  SRC[Meta · Google · TikTok · Custom webhook · Web form] -->|HTTPS| GW
  subgraph PLT[Platform]
    GW[B6 Public endpoint guard: size cap, raw body, rate limit]
    LED[(B7 inbound_deliveries)]
  end
  subgraph INT[MOD-INT integrations]
    VER[Adapter WebhookVerifier: signature, replay window]
    RT[Resolve workspace: per-connection URL or account route]
    FETCH[Adapter LeadSource.fetch via B4, credentials via B5]
  end
  subgraph ACQ[MOD-ACQ acquisition]
    MAP[Map answers to lead fields: closed transforms]
    DUP[Duplicate verdict from Leads]
    SUB[(lead_submissions)]
  end
  LEA[MOD-LEA createLead as INTEGRATION principal]
  GW --> VER --> RT --> LED
  LED -->|ack 2xx, then outbox event| FETCH
  FETCH --> MAP --> DUP
  DUP -->|new person| LEA
  DUP -->|known lead| SUB
  LEA --> SUB
  SUB -->|EVT acquisition.lead-captured| DOWN[NTF · AUT routing · ANL attribution]
```

Rules on this path:

- The HTTP request does only steps up to the ledger insert, then acknowledges. No provider call and no lead creation happens in the request.
- The fetch to the provider runs **outside** any transaction (BR-PLT-002). Mapping, the Leads call and the `lead_submissions` insert run in **one** unit of work.
- `lead_submissions` is unique on `(workspace_id, source_id, external_lead_id)`. A repeated delivery or backfill finds the row and changes nothing (P4).
- If the provider's notification already contains the full lead (to verify per provider), the fetch step is skipped; the adapter decides that, not ACQ.

## 3. Ports (shape only)

```ts
// Owned by MOD-INT; implemented per provider in integrations/adapters/<provider>/.
interface ProviderDescriptor { code: string; capabilities: Capability[]; allowedHosts: string[]; intake: "PER_CONNECTION" | "PER_APP"; verifiedOn: string; docsUrl: string; }
interface Authorizer { begin(ctx): AuthRedirect; complete(ctx, callback): Promise<GrantedCredentials>; refresh?(sealed): Promise<GrantedCredentials>; revoke?(sealed): Promise<void>; }
interface AccountDiscovery { listAccounts(conn): AsyncIterable<ExternalAccount>; listForms(conn, accountId): AsyncIterable<ExternalForm>; }
interface Subscriptions { subscribe(conn, accountId): Promise<void>; unsubscribe(conn, accountId): Promise<void>; }
interface WebhookVerifier { verify(rawBody: Uint8Array, headers: Headers, secret?: Uint8Array): VerifiedDelivery; } // constant time, replay window
interface LeadSource { parse(delivery: VerifiedDelivery): LeadNotice[]; fetch(conn, notice: LeadNotice): Promise<NormalizedLeadSubmission>; backfill(conn, formId, since): AsyncIterable<NormalizedLeadSubmission>; }

// Provider-neutral shape that leaves the adapter. No provider type crosses a public.ts (P3).
interface NormalizedLeadSubmission {
  externalLeadId: string; externalAccountId: string; externalFormId: string; submittedAt: Date;
  answers: { key: string; label: string; value: string }[];          // keys are opaque strings, mapped by ACQ
  attribution: { campaign?: string; adSet?: string; ad?: string; landingUrl?: string };
  consent?: { textRef?: string };
}
```

A provider implements only the ports it supports (interface segregation). The custom-webhook provider implements `WebhookVerifier` and `LeadSource.parse` and nothing else. Every adapter, and a fake, runs the same **port contract test suite** (P3).

## 4. Module layout

The owner's tree mapped to Folio's code layout. One context folder per module, as today; the layers become files and an `adapters/` folder, so the architecture check can enforce "only `adapters/` imports provider code or the HTTP client" (P2).

| Owner's folder | Folio location | Module |
|---|---|---|
| `integrations/domain`, `application` | `apps/api/src/integrations/` (`connections.ts`, `credentials.ts`, `registry.ts`, `discovery.ts`, `public.ts`) | MOD-INT |
| `integrations/infrastructure/providers/{meta,google,tiktok,custom-webhook}` | `apps/api/src/integrations/adapters/<provider>/` (`descriptor.ts`, `verifier.ts`, `source.ts`, `authorizer.ts`) | MOD-INT |
| `integrations/infrastructure/persistence` | `packages/database/src/schema/integrations.ts` and repositories in the context | MOD-INT |
| `integrations/infrastructure/jobs` | `apps/api/src/integrations/jobs.ts` (refresh, subscription, backfill, health), run by `apps/worker` | MOD-INT |
| `integrations/presentation` | `apps/api/src/integrations/controller.ts` (settings, OAuth callback) and `hooks.controller.ts` (public intake through B6); web: `apps/web/app/w/[workspaceId]/settings/integrations/`, `apps/web/features/integrations/` | MOD-INT |
| `lead-capture/{normalization,field-mapping,deduplication,routing}` | `apps/api/src/acquisition/` (`sources.ts`, `mapping.ts`, `transforms.ts`, `submissions.ts`, `assignment.ts`, `public.ts`); schema `packages/database/src/schema/acquisition.ts` | MOD-ACQ (the registry's code for "lead capture") |
| `leads/` | `apps/api/src/leads/` (exists) | MOD-LEA |
| `automation/` | `apps/api/src/automation/` (W4) | MOD-AUT |
| `notifications/` | `apps/api/src/notifications/` (W2) | MOD-NTF |
| Inbound ledger, guard, safe HTTP client, vault | `apps/api/src/platform/` (`inbound.ts`, `public-guard.ts`, `safe-http.ts`, `vault.ts`) | MOD-PLT (B4–B7) |

Dependency order (unchanged rule, nothing points upward): PLT → TEN → … → LEA → INT → ACQ → AUT. INT never calls ACQ: it emits `EVT-integrations.delivery-received.v1` and ACQ consumes it. Deduplication is a call from ACQ down to Leads' `findDuplicateLeads` as a system lookup; it never reads the `leads` table.

## 5. Tables and owners

Every table has `workspace_id`, RLS and composite foreign keys `(workspace_id, id)`. The exception is the account route lookup, read through a context-keyed policy (F1).

```mermaid
erDiagram
  workspaces ||--o{ integration_connections : has
  integration_connections ||--|| integration_credentials : "sealed by B5"
  integration_connections ||--o{ integration_account_routes : "fan-in lookup"
  integration_connections ||--o{ integration_sync_runs : "backfill, reconcile"
  integration_connections ||--o{ capture_sources : "page + form"
  capture_sources ||--o{ capture_field_mappings : "versioned"
  capture_sources ||--o{ lead_submissions : receives
  inbound_deliveries ||--o| lead_submissions : "processed into"
  leads ||--o{ lead_submissions : "attributed to"
```

| Table | Owner | Responsibility | Key constraints |
|---|---|---|---|
| `integration_connections` | INT | One connected provider account per workspace: provider, scope, external account, granted scopes, status machine (`ACTIVE`, `NEEDS_REAUTH`, `ERROR`, `SUSPENDED`, `REVOKED`), health | Unique `(workspace_id, provider, external_account_id)` |
| `integration_credentials` | INT | Sealed tokens and webhook secrets, key version. Separate table so grants and queries that list connections never touch secret columns | 1:1 with a connection; never in events, audit or logs (D110) |
| `integration_account_routes` | INT | `(provider, external_account_id) → workspace, connection` for per-app intake | Unique on `(provider, external_account_id)` where active (F2, pending question 4) |
| `integration_sync_runs` | INT | Backfill and reconciliation history: kind, cursor, counts, status | Resumable from cursor |
| `inbound_deliveries` (owner's `webhook_events`) | PLT (B7) | Raw delivery, external key, status `RECEIVED → PROCESSED / REJECTED / FAILED`, attempts | Unique `(source, external_id)`, with workspace once resolved; payload retention F6 |
| `capture_sources` (owner's `integration_sources`) | ACQ | Chosen page and form (or custom endpoint), default lead source value, default assignment, status, `is_test` support | Unique `(workspace_id, connection_id, external_form_id)` |
| `capture_field_mappings` (owner's `field_mappings`) | ACQ | Versioned list of `{from: answer key, to: lead field descriptor, transforms[]}` | Target must be a descriptor the Leads module exposes; custom-field targets after S2 |
| `lead_submissions` | ACQ | One row per external submission: external lead ID, source, submitted time, attribution, consent text version, resulting `lead_id`, duplicate verdict, `is_test` | Unique `(workspace_id, source_id, external_lead_id)`; composite FK to `leads` |
| `leads` | LEA (exists) | The CRM lead. Unchanged except an optional `created_via_submission_id` if the specification needs it | — |
| `audit_logs` | AUD (exists) | Connect, disconnect, mapping change, activation, replay; actor kind `MEMBER` or `INTEGRATION` (D105) | No secrets or payloads |

ACQ references `integration_connections` by composite foreign key. That gives integrity, not access: ACQ reads connections only through INT's `public.ts` (P1).

## 6. Implementation plan

The owner's eight-step roadmap, placed against the specification sessions. A **specification** step writes documents only and stops for owner approval (D15). A **build** step is a set of chores in `prompt.md`, with one chore per turn as AGENTS.md requires.

Order (owner decision D117): S1 (platform pieces used here) → S5 (INT) → S8a (ACQ core) are specified **before** W1's S2 and S3. Phase 4's custom-field mapping waits for S2. W1 to W4 otherwise keep their order.

| Phase | Owner roadmap | Specification first | Build scope | Building blocks | Exit criteria (all must be shown by a test or a recorded run) |
|---|---|---|---|---|---|
| 0 | — | Owner answers §9 questions 1–4; S-D key source (doc §13 Q4); verification notes V-1 (Google), V-2 (Meta), V-3 (TikTok) started in parallel, because provider app approval can take a long time (to verify) | None | — | Decisions recorded; each verification note has official links and dates |
| 1 | 01 Integration foundation | S1 (B1, B4, B5, B6, B7 only) and S5 (MOD-INT core) | `INTEGRATION` principal and audit; safe HTTP client; vault; public endpoint guard; inbound ledger; provider registry; connections and credentials tables with RLS; permissions `integrations.read` and `integrations.manage` (names `[OPEN]` until S5); Integrations settings page (list, status) | B1, B4, B5, B6, B7 | RLS tests per table; cross-workspace read and write refused; secret never in logs, audit, events or API responses (test greps them); SSRF tests (private, loopback and metadata IPs, redirects); port contract suite runs against a fake provider |
| 2 | 02 Custom webhook | S8a (MOD-ACQ core: sources, mapping to standard lead fields, submissions, per-source assignment) | Per-connection intake URL with a per-endpoint signing secret; ledger → event → ACQ handler → Leads create as `INTEGRATION`; `lead_submissions`; duplicate verdict; mapping tested against a sample payload before activation | B6, B7, outbox | Same delivery twice → one lead; forged or stale signature → rejected with a uniform error; oversize body → rejected before parsing; handler failure → retried, then a failure row; replay → exactly one lead; no lead created when mapping fails validation (row `REJECTED` with an error code) |
| 3 | 03 Google Ads | Adapter specification after V-1 | Google adapter: verifier, parse, fetch if needed; Connect flow per V-1 | B4, B5 | Contract suite passes for Google; fake-provider server tests for valid, forged and repeated deliveries; one manual end-to-end with a real test account, recorded |
| 4 | 04 Dynamic mapping and routing | S2 (CFG) for custom-field targets and option-set sources; S9 for rule-based routing | Mapping UI (wizard step 4); custom-field targets; source option-set keys; per-source default owner (fixed member or unassigned); pipeline/stage per question 2 | B8 (later, with AUT) | Mapping to every field type tested; an assignee outside the integration's ceiling refused; a deactivated default owner → lead created unassigned and the source flagged (rule `[OPEN]`, question 3) |
| 5 | 05 Reliability and observability | Part of S5/S8a, extended | Integrations dashboard: connection health, last success, error codes, delivery counts; replay (§9, question 7); `integration_sync_runs`; reconciliation job; per-provider queues and circuit breakers | B4 (breaker), P10 | Stalled fake provider does not delay reminders or sign-in (load test); reconciliation finds and fills a missed lead; metrics per provider visible |
| 6 | 06 Meta | Adapter specification after V-2 | OAuth (state, PKCE where supported); page and form discovery; subscribe/unsubscribe; per-app intake with account routes (F1, F2); lead fetch; backfill; the 7-step wizard | B4, B5, B6, B7 | OAuth state bound to member, workspace and session (replay and swap tests); route lookup cannot reveal another workspace; disconnect unsubscribes and revokes, best effort, without blocking |
| 7 | 07 TikTok | Adapter specification after V-3 | Same ports as Meta where they apply | Same | Contract suite passes; nothing outside the adapter changes (if it has to, the ports are wrong and are fixed first) |
| 8 | 08 Production hardening | Threat-model sections per boundary (doc §10); S11 consistency review | Independent security review; abuse tests per public endpoint; load test; OpenAPI per module | All | Security review findings closed or accepted by the owner; budgets met from measurement (P12) |

Phase 2 deliberately carries durability, signatures, idempotency and tenant isolation, as the owner's roadmap requires. Phase 5 adds visibility and recovery tools on top; it introduces none of these for the first time.

### Spikes and gates

| ID | Question | Exit | Blocks |
|---|---|---|---|
| S-D | Where the key-encryption key lives (doc §13 Q4) | Owner answer; vault port works with the chosen source | Phase 1 |
| S-F | Per-app intake: route lookup under a context-keyed RLS policy | Lookup returns only the route for the presented external ID; no other workspace data is reachable; cost measured | Phase 6 |
| V-1 to V-3 | Official documentation for Google, Meta and TikTok: delivery shape, signature method, whether the notice carries the lead, rate limits, app review, token lifetime | A verification note per provider, with links and dates, referenced from the descriptor (`verifiedOn`, `docsUrl`) | Phases 3, 6, 7 |

## 7. Testing approach

- **Port contract suite** per port, run against a fake adapter and every real adapter.
- **Fake provider server** for each provider in CI: valid, forged, replayed, out-of-order, oversize and slow deliveries. Never a real account in CI.
- **Idempotency:** each intake gets the same delivery twice, and the same lead through a webhook and then a backfill.
- **Tenancy:** for every new table, workspace A cannot read or write workspace B's rows, including through foreign keys.
- **Resumability:** kill a backfill mid-run and resume it from its cursor.
- **Negative paths:** mapping errors, inactive owners, revoked connections, expired tokens, circuit open.

## 8. Proposed changes to approved and proposed documents (not applied)

| Document | Change |
|---|---|
| [post-MVP architecture](../architecture/post-mvp-architecture.md) | §4 B6/B7: two intake shapes and unresolved-workspace ledger rows (F1). §7.1: provider-app configuration, `integration_credentials`, `integration_account_routes`, `integration_sync_runs`. §8.1: `capture_sources`, `capture_field_mappings` and `lead_submissions` replace `lead_attributions`; per-source default assignment. §11: S8 split into S8a (ACQ core, early) and S8b (forms, public API, scoring); new order |
| [module registry](../architecture/module-registry.md) | MOD-INT code location `apps/api/src/integrations`; MOD-ACQ `apps/api/src/acquisition`; ACQ owned tables as in §5 |
| [leads specification](../modules/leads/specification.md) | BR-LEA-016: the owner of a lead created by an `INTEGRATION` principal (F3); create refuses an owner outside the ceiling |
| [scope](../product/scope.md) | Name TikTok under CAP-063 as an adapter candidate (F10) |
| [decisions](../decisions.md) | New decisions, to append when the owner accepts this plan: lead-capture slice ordering (question 1); module layout with `adapters/` (F12); table ownership (§5); per-app intake routing (F1, F2); submissions separate from leads (§1.3) |

## 9. Open questions for the owner

| # | Question | Recommendation | Blocks |
|---|---|---|---|
| 1 | Build the lead-capture slice (S1 subset, S5, S8a) **before** W1, changing D104's order? | **Answered (D117): yes**, lead capture first | — |
| 2 | "Set pipeline and stage" for a captured lead | **Answered (D121): status `NEW` only**, no deal, pipeline or stage | — |
| 3 | Owner of an integration-created lead | **Answered (D121):** a default owner per source or none; inactive → unassigned and flagged | — |
| 4 | May two workspaces connect the same page or ad account? | **Answered (D119): no**, one active route per external account | — |
| 5 | A repeat enquiry from a known person | **Answered (D121):** a new lead with recorded duplicates | — |
| 6 | Do test leads (wizard step 6) create real leads? | **Answered (D121):** mapping tests store nothing; real provider test leads are processed | — |
| 7 | May workspace Admins replay failed deliveries from the dashboard? | **Answered (D119): yes**, audited | — |
| 8 | Raw payload retention and consent wording (W10) | Shortest period that allows replay; set with W10 | Phase 2 |
| 9 | Which provider first after the custom webhook: Google (owner's roadmap) or Meta (likely the higher customer demand)? | Keep the owner's order: Google first has fewer moving parts, and Meta needs an app review that can start early in phase 0 | Phase 3 |
| 10 | Limits: endpoints per workspace, submissions per minute per source, mapping size | Set in S8a from measurement; none are invented here | Phase 2 |
