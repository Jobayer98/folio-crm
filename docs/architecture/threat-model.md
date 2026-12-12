# Threat model

Status: Accepted 2026-12-04 (D32) for M03, with proposals P-1 to P-3 applied. Sections 3a (M04) and 3b (M05) accepted 2026-12-04 (D34). Section 3c (M06–M07) accepted 2026-12-04 (D35). Section 3d (M08) accepted 2026-12-04 (D36). Section 3e (workspace erasure) accepted 2026-12-04 (D37). Scope: system trust boundaries and M03 (tenancy, roles, invitations, audit, platform). Later milestones add sections before they start.
Purpose: what could go wrong, how Folio prevents it, how each prevention is tested, and which risks remain. Replaces the `[TODO]` in [security](../security.md).
Depends on: [security](../security.md), [domain model](domain-model.md), [module registry](module-registry.md), [Tenancy](../modules/tenancy/specification.md), [Audit](../modules/audit/specification.md) and [Platform](../modules/platform/specification.md) specifications, decisions D01, D04, D22–D27, D29–D31.
Authoritative for: threat IDs (`TM-*`), accepted residual risks and the security changes this analysis proposes.

## In plain terms

The worst thing that can happen to Folio is one business seeing another's data. Next come a member giving themselves more power than their role allows, someone joining a workspace they weren't invited to, and evidence of changes being lost. Each risk below is matched to the protections in the design and to the test that proves it. Some risks are accepted on purpose; they are listed at the end so the owner can see them. The analysis found three small gaps in the approved Tenancy specification, proposed as additions.

## 1. System and trust boundaries

```mermaid
flowchart LR
  subgraph Internet
    B[Browser]
    X[Attacker]
  end
  subgraph Server["Single server (D08)"]
    C[Caddy<br/>TLS, routing]
    W[Web app]
    A[API]
    K[Worker]
    P[(PostgreSQL<br/>RLS)]
    R[(Redis)]
  end
  M[Email provider]
  O[Operator, CI]
  B -- "TB1 HTTPS" --> C
  X -. "TB1" .-> C
  C --> W
  C -- "TB2 /api" --> A
  A -- "TB3 app role" --> P
  A --> R
  K -- "TB3 app role" --> P
  K --> R
  K -- "TB4" --> M
  O -- "TB5 deploy, migrate, restore" --> Server
```

| Boundary | Crossing | Main controls |
|---|---|---|
| TB1 Internet → proxy | All traffic | HTTPS, HSTS after verification, no other public ports |
| TB2 Proxy → API | API requests | Session cookies, CSRF plus Origin, strict input DTOs, rate limits, trusted-proxy rule (D23) |
| TB3 API or worker → database | Every query | Restricted app role, no `BYPASSRLS`, transaction-local context (D31), composite tenant foreign keys |
| TB4 Worker → email provider | Outbound mail | Secrets minted at send time (D26); no customer data beyond what the message needs |
| TB5 Operator and CI → server | Deploys, migrations, restores | Separate migration role, secrets outside git, owner approval for deploys, erasure ledger re-applied on restore (D25) |

## 2. Assets

| ID | Asset | Why it matters |
|---|---|---|
| AS-1 | Tenant business data (records, members, settings) | Cross-tenant exposure is a critical failure (OBJ-05) |
| AS-2 | Credentials and sessions | Account takeover |
| AS-3 | Invitation, verification and reset secrets | Joining a workspace or taking over an account |
| AS-4 | Roles, memberships and team-manager flags | They decide every other permission |
| AS-5 | Audit trail | Accountability and dispute resolution |
| AS-6 | Availability | A single server with no high availability (D08) |
| AS-7 | Server secrets (database and Redis passwords, provider keys) | Full compromise |

Threat sources: anonymous internet users; members of other workspaces; malicious members of the same workspace (Rep, Manager, Admin); holders of a stolen session; a compromised dependency; operator mistakes.

## 3. Threats in M03 scope

STRIDE: **S** spoofing, **T** tampering, **R** repudiation, **I** information disclosure, **D** denial of service, **E** elevation of privilege.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-01 | I | A member of A requests B's records by guessing or reusing IDs (IDOR) | Membership resolved per request; RLS on every tenant table; hidden looks like missing (404) | AC-TEN-020, AC-TEN-021 | Low |
| TM-02 | I, T | A code path runs SQL without tenant context and reads or writes everything | Policies deny when context is absent; app role has no `BYPASSRLS`; only the unit of work sets context; no module creates its own pool (BR-PLT-001, enforced by the architecture gate) | AC-PLT-003, AC-TEN-022 | Low |
| TM-03 | I | A pooled connection keeps workspace A's context for the next request | Context is transaction-local (`set_config(..., true)`) | AC-PLT-002, AC-TEN-023 | Low |
| TM-04 | I | Pre-membership policies over-reach: a user reads others' memberships, or an invitation lookup reads other invitations | Policies keyed to the user's own ID or the exact token hash; settings used only for those three operations (D31) | AC-PLT-005, AC-PLT-006 | Low (D31 accepted) |
| TM-05 | E | An Admin makes someone Owner or Admin, changes another Admin, or a Rep promotes themselves | Server-side role matrix, deny by default (BR-TEN-030) | AC-TEN-019, AC-TEN-026, AC-TEN-027 | Low |
| TM-06 | E, T | Mass assignment: the client sends `workspaceId`, `role`, owner or audit fields in a body | Strict DTOs reject unknown fields; workspace from the path and actor context only | AC-TEN-021, validation standards | Low |
| TM-07 | S | Someone uses a forwarded, intercepted or leaked invitation link | Verified email must match; single use; secret only in the URL fragment; 7-day expiry; revocation; resend invalidates | AC-TEN-031, AC-TEN-033, AC-TEN-037, AC-TEN-038 | Low |
| TM-08 | I | The wrong person learns which workspace invited an address | Preview requires the matching signed-in user; the mismatch message masks the invited address | AC-TEN-031 | Low |
| TM-09 | D, E | The last Owner is demoted, or two Owners demote each other at once, leaving no Owner | Owner set locked and re-checked in one transaction (BR-TEN-001) | AC-TEN-028, AC-TEN-029 | Low. A malicious Owner can still remove other Owners: accepted (§5) |
| TM-10 | T | Audit entries are skipped, edited or deleted | Written in the change's transaction; app role has no UPDATE or DELETE | AC-AUD-001–004 | A database administrator can still alter rows: accepted (§5) |
| TM-11 | R | An Admin denies having changed a role or deactivated someone | Audit entry with actor and request ID | AC-AUD-001, AC-PLT-013 | Low |
| TM-12 | D | Mass workspace creation, or invitations used to send unwanted email to third parties | Fail-closed rate limits; ownership cap (W3); invitations only from verified users | AC-TEN-006, AC-TEN-034 | Low after P-3: invitations also limited per inviting user (BR-TEN-024) |
| TM-13 | S, T | A malicious site makes a signed-in member's browser call a Tenancy operation (CSRF) | CSRF token plus exact Origin on every unsafe request, as built for Identity | AC-TEN-050 (P-1) | Low |
| TM-14 | I | After switching workspaces or being deactivated, cached data from the old workspace stays on screen | Scoped query keys; cancel and clear on switch ([ui-design](../ui-ux.md#api-integration)) | AC-TEN-010 | Low |
| TM-15 | E | A deactivated member keeps working with a still-valid session | Membership checked on every request, never cached | AC-TEN-017, AC-TEN-042 | Low |
| TM-16 | I | Errors or logs reveal SQL, emails, tokens or cookies | Generic errors with request IDs; redaction rules; tokens never logged | AC-PLT-013; Identity tests | Medium until structured logging and its redaction tests (M09-C02) |
| TM-17 | T | A client forges `X-Request-Id` to confuse logs and audit | Adopted only from a trusted proxy and a safe pattern | AC-PLT-014 | Low |
| TM-18 | D | A stolen Owner session erases the workspace | Password re-entry, typed name, waiting period with cancel, notice email (W10) | WF-17.AC1–AC4 (erasure chore) | Low once built; not in M03 |
| TM-19 | T | Currency changed after deals exist, corrupting amounts | Currency lock set in the first deal's transaction (D27) | AC-TEN-012 | Low |
| TM-20 | I | Reps harvest member email addresses | Emails visible to Owner and Admin only (REQ-TEN-011) | AC-TEN-015 | Low |
| TM-21 | I, E | Script in a workspace, team or member name runs in another member's browser (stored XSS) | React escaping, no raw HTML rendering, CSP with a nonce per page ([security](../security.md#input-and-output), D95) | AC-TEN-051 (P-2); `security-browser` | Low |
| TM-22 | T, E | A compromised or vulnerable dependency | Pinned lockfile, `pnpm audit` and secret scanning in CI, reviewed upgrades | CI | Medium: 5 moderate advisories open ([progress](../progress.md#known-limitations-today)) |

## 3a. Threats in M04 scope

Customers and Leads ([specifications](../modules/README.md)).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-23 | I | A Rep reads, filters or pages to another member's contacts, companies or leads | Scope applied in every query before filters; no total counts returned | AC-CUS-010, AC-CUS-014, AC-LEA-018 | Low |
| TM-24 | I | Duplicate hints reveal records the member cannot see | Hints filtered by scope; at most 5 results; rate-limited | AC-CUS-023, AC-LEA-016 | Low |
| TM-25 | I | Unique contact emails reveal that an invisible contact exists (create, edit, restore, conversion) | Conflict body carries no details | AC-CUS-008, AC-CUS-021, AC-LEA-026 | Accepted (W8, §5) |
| TM-26 | E | An Owner or Admin claims unassigned leads or records for themselves | BR-LEA-016 and the Customers reassign rule | AC-LEA-011, AC-CUS-017 | Low |
| TM-27 | T, I | A contact is linked to a company in another workspace or one the member cannot see | Composite foreign key plus `assertVisible` | AC-CUS-011, AC-CUS-012 | Low |
| TM-28 | D | Text search with wildcards or very long strings forces expensive scans | Wildcards escaped; 100-character limit; cursor paging; general rate limit | AC-CUS-024 | Low at the target size: at most 268 ms at the 95th percentile with 100,000 records (D94) |
| TM-29 | I, E | Stored script in names, job titles, addresses, reasons or website links | Rendered as text; only http and https links, with `noopener` | AC-CUS-006, AC-CUS-026, AC-LEA-031 | Low |
| TM-30 | T | A finished lead is edited to rewrite history | BR-LEA-015 | AC-LEA-013 | Low |
| TM-31 | I | Free-text reasons and addresses copied into the audit trail keep personal text for the workspace's life | Recorded as changed without values (BR-AUD-003) | AC-CUS-029, AC-LEA-032 | Low |

## 3b. Threats in M05 scope

Sales and lead conversion ([Sales](../modules/sales/specification.md), [Leads](../modules/leads/specification.md)).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-32 | T | Concurrent conversions or retries create two contacts or deals from one lead | Lead row lock, status check, scoped idempotency key | AC-LEA-019, AC-LEA-020 | Low |
| TM-33 | T | A partial conversion leaves a contact without a converted lead, or an audit gap | One unit of work across Leads, Customers and Sales | AC-LEA-024, AC-SAL-032 | Low |
| TM-34 | T | Concurrent moves or reorders corrupt history or board order | Lock order, version and neighbour checks, rebalance under lock | AC-SAL-020, AC-SAL-022, AC-SAL-023 | Low |
| TM-35 | D | Lock contention or deadlocks on a busy pipeline block every member | Fixed lock order; bounded retry for safe operations; short lock timeout | AC-SAL-024; load-tested in M09 (D100): 20 people moving deals on one board, no deadlock | Low |
| TM-36 | T | A deal is pointed at another pipeline's stage, or a stage's category is changed to rewrite deal states | Composite foreign key; category immutable | AC-SAL-021, AC-SAL-004 | Low |
| TM-37 | E | A Rep or Manager changes stage probabilities to inflate the forecast | `pipelines.manage` for Owner and Admin only | AC-SAL-005 | Low |
| TM-38 | I | Board counts and sums reveal deals outside the viewer's scope | Aggregates over visible deals only | AC-SAL-027 | Low |
| TM-39 | I | The idempotency store returns a stored conversion result to a member who lost access | Access re-checked before replay ([Platform §4](../modules/platform/specification.md#4-idempotency-req-plt-004)) | AC-PLT-010 | Low |
| TM-40 | T | Money rounded or overflowed through floating point or exponent input | Decimal strings, scale checked before SQL, database bounds | AC-SAL-012 | Low |
| TM-41 | D | A `deal-won` event is lost between close and onboarding task | Outbox row in the closing transaction | AC-SAL-030, AC-SAL-031 | Low |

## 3c. Threats in M06–M07 scope

Engagement and background processing ([Engagement](../modules/engagement/specification.md), [Platform §7–9](../modules/platform/specification.md)).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-42 | I | Timelines show activities of related records the viewer cannot see | Each item's own target checked; bounded composition | AC-ENG-010, AC-ENG-011, AC-ENG-012 | Low |
| TM-43 | E | Tasks assigned to members outside scope, or who cannot see the record | Assignee policy and visibility check | AC-ENG-016, AC-ENG-017 | Low |
| TM-44 | I | A reminder reaches someone who has since lost access, or carries customer data | Pre-send re-check; minimal email content | AC-ENG-027, AC-ENG-028, AC-ENG-031 | Low |
| TM-45 | T, I | A tampered queue job acts in another workspace | Tenant context from the persisted outbox row under RLS | AC-PLT-019 | Low |
| TM-46 | E | The relay role reads business data | Role limited to three platform tables | AC-PLT-023 | Low |
| TM-47 | D | A failing handler retries forever, or a crash loses events | Bounded retries, failure rows, reconciliation, durable Redis | AC-PLT-016, AC-PLT-017, AC-PLT-020, AC-PLT-022 | Low |
| TM-48 | T | Duplicate events create duplicate tasks or reminders | Processed markers; unique source deal; reminder generations | AC-PLT-018, AC-ENG-033, AC-ENG-025 | Low |
| TM-49 | S | An unauthorized person replays failed jobs | Operator-only CLI, audited as a system action | AC-PLT-021 | Medium until the operator access model is defined (CAP-037) |
| TM-50 | I | Email templates inject HTML from user text | Variables escaped in HTML parts | AC-PLT-025, AC-ENG-036 | Low |
| TM-51 | R | A duplicate reminder or invitation email is sent after a crash | Accepted at-least-once delivery (D07, D26) | — | Accepted (§5) |

## 3d. Threats in M08 scope

Filters, search and reports ([Analytics](../modules/analytics/specification.md)).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-52 | I | A nested OR, or a filter on owner or company, widens results beyond scope | Scope ANDed outside the user's tree by the shared compiler | AC-ANL-010, AC-ANL-011 | Low |
| TM-53 | T, I | Field names, operators or values inject SQL | Allowlisted descriptors; parameters only; no raw SQL accepted | AC-ANL-005, AC-ANL-006 | Low |
| TM-54 | I | A tampered or replayed cursor reaches another workspace or filter | Cursor bound to workspace and fingerprint; scope re-applied each page | AC-ANL-012 | Low |
| TM-55 | I | Search or report totals reveal hidden records | Owners apply scope; no counts in search; metrics over scope only | AC-ANL-016, AC-ANL-024 | Low |
| TM-56 | E | A Manager reports on members outside their scope | Owner parameter checked against scope | AC-ANL-025 | Low |
| TM-57 | D | Expensive filters, searches or long-period reports exhaust the server | Structural limits, 366-day periods, report rate limit, statement timeout | AC-ANL-003, AC-ANL-029, AC-ANL-030; load-tested in M09 (D100) | Low; measured again on the production server |
| TM-58 | I | A shared filter link shows the recipient someone else's data | Links carry the filter only; results use the recipient's scope | AC-ANL-013 | Low |

## 3e. Threats to workspace erasure

[Platform §10](../modules/platform/specification.md#10-workspace-erasure-runner-req-plt-013-pre-customer-chore), [WF-17](../workflows/workspace-lifecycle.md#wf-17--workspace-suspension-and-erasure).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-59 | D | A stolen Owner session erases the workspace | Password re-entry, typed name, waiting period, confirmation email, cancel until start | WF-17.AC4, AC-PLT-029 | Low; depends on the waiting-period length (W10) |
| TM-60 | I | Erasure stops halfway and leaves customer data | Resumable ordered purges; final verification counts | AC-PLT-027, AC-PLT-028 | Low |
| TM-61 | I | A restore brings erased data back | Ledger copy outside the database; mandatory re-application before traffic | AC-PLT-030, AC-PLT-031 | Low once the backup location exists (D08) |
| TM-62 | E | The erasure role is misused to delete another workspace | Separate credentials used only by the runner; tenant context set per step; ledger and logs record every run | AC-PLT-032 | Medium until operator access is formalized (CAP-037) |
| TM-63 | T | Cancel and start race, leaving a half-erased but "active" workspace | Start and cancel both lock the workspace row; start sets `erasure_started_at` first | AC-PLT-029 | Low |
| TM-64 | D | Erasing a large workspace slows everyone | 1,000-row batches per transaction | AC-PLT-034 | Low |

## 4. Proposals from this analysis

All three were approved on 2026-12-04 (D32) and applied to the [Tenancy specification](../modules/tenancy/specification.md).

| # | Proposal | Closes |
|---|---|---|
| P-1 | Add **AC-TEN-050**: for every unsafe Tenancy operation, a request without the CSRF token, with a wrong token, or with a foreign `Origin` returns 403 and changes nothing | TM-13 |
| P-2 | Add **AC-TEN-051**: a workspace, team or member name containing `<script>` or HTML renders as plain text everywhere it appears | TM-21 |
| P-3 | Add **BR-TEN-024**: invitations are also limited per inviting user across all workspaces (initial value: the same 50 per hour), alongside the per-workspace limit | TM-12 |

## 5. Accepted risks

Listed so they are deliberate, not accidental.

| Risk | Why accepted | Revisit |
|---|---|---|
| A malicious Owner can do anything in their workspace, including removing other Owners | Owners are the business's own top authority (D02) | Custom roles (CAP-042) |
| A database administrator can alter audit rows | MVP has no tamper-evident log | CAP-123 |
| Workspace-wide email uniqueness reveals that a contact address is in use (W8) | Needed for D03; reveals existence only | If D03 changes |
| Registration reveals whether an address has an account (Identity I-1) | **Not yet accepted**: owner decision due before production | Identity I-1 |
| A single server is a single point of failure | Cost (D08) | CAP-125 |
| An email (reminder, invitation, verification) may occasionally be sent twice after a crash | Exactly-once delivery is not achievable with external email (D07, D26) | Provider idempotency where supported |

## 6. Later milestones (outline, completed before each starts)

| Milestone | Threats to analyse |
|---|---|
| M10 | TLS, headers, backups, restore and erasure ledger, secrets handling, exposed ports |
