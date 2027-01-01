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
| TB-P Internet → public endpoints (from M12) | Webhooks, forms, API keys, OAuth callbacks | Public endpoint guard ([Platform §17](../modules/platform/specification.md#17-public-endpoint-guard-b6-req-plt-025)): limits before body, body cap, opaque targets, identical errors, no cookies; inbound ledger (§18) |
| TB-O API or worker → provider APIs (from M12) | Outbound calls to providers | Safe HTTP client (§15): code-declared hosts, address checks, pinning, limits, breaker; secrets sealed by the vault (§16) |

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

## 3f. Threats to the post-MVP building blocks

[Platform §12–§19](../modules/platform/specification.md#12-principal-kinds-b1-req-plt-020) (D116, D117). Boundaries TB-P and TB-O.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-65 | E | An integration or rule acts beyond what its creator could do | Ceiling ⊆ delegable ∩ creator's permissions; recheck in every unit of work; member-only functions unreachable by type; an import and the undo of a merge ask again at each step | AC-PLT-035, AC-PLT-036 | Low; an API key outlives its creator's role (D202, owner decision) |
| TM-66 | R | Changes by integrations are indistinguishable from people's | Actor kind, ID and label on every audit entry and event | AC-PLT-037 | Low |
| TM-67 | S | A principal is forged through a header, body or job payload | Principals only from verified credentials or rows read under RLS (BR-PLT-005) | AC-PLT-035 | Low |
| TM-68 | I | SSRF to internal services or the cloud metadata endpoint | Code-declared hosts; address checks on every answer; pinned connection; no redirects; proxies ignored | AC-PLT-041, AC-PLT-042 | Low |
| TM-69 | D | A slow or failing provider exhausts workers | Timeouts, response caps, circuit breaker, per-provider queues (P10) | AC-PLT-043 | Low |
| TM-70 | I | A database copy or backup reveals provider tokens | Envelope encryption; key only in the environment; binding in associated data | AC-PLT-044, AC-PLT-045 | Medium: environment and database together still reveal secrets (D115, accepted) |
| TM-71 | T | A sealed secret is moved to another workspace or record to be opened there | Associated data binds workspace, purpose, record and key version | AC-PLT-045 | Low |
| TM-72 | I | Public endpoints reveal which workspaces or targets exist | Random public IDs; identical 404 for unknown, inactive and bad-signature targets | AC-PLT-047 | Low |
| TM-73 | D | Floods or oversized bodies on public endpoints | Address limit before reading; streamed body cap; target limit; Caddy ceiling; fail closed; a deadline and a cap per address on unfinished bodies; Caddy passes no page request with a body | AC-PLT-046 | Medium until real traffic is measured |
| TM-74 | T | A forged or replayed webhook creates data | Owner verifier with constant-time comparison and replay window; ledger uniqueness | AC-PLT-048, AC-PLT-049 | Low; a copied custom-webhook request under another delivery ID counts again for 5 minutes (D202) |
| TM-75 | I | An unresolved ledger row is read across tenants | Context-keyed policy on one delivery ID; no bypass role | AC-PLT-050 | Low |
| TM-76 | T | A blob path escapes its workspace prefix | Platform-built keys only; resolved-path check; no symlinks | AC-PLT-039 | Low |
| TM-77 | I | Erasure leaves files behind | Prefix purge participant; verification counts files too | AC-PLT-040 | Low |
| TM-78 | E | A late registration or a missing participant skips a module's data | Registry frozen after start-up; `expect` fails start-up | AC-PLT-038 | Low |
| TM-79 | I | A stored condition leaks records after a permission change | Mandatory scope from the principal at evaluation time; revalidation | AC-PLT-051 | Low |
| TM-200 | D | Requests that never finish their body fill the memory before anybody is signed in | 15 seconds for a body (408); at most 30 unfinished per address (429); uploads are streamed after sign-in | `body-guard.test.mjs` | Medium: many addresses at once still can |
| TM-201 | D | The web server reads public pages under one address, so one visitor uses up everybody's limit | It passes the visitor's address on; the API believes it only from the addresses of Caddy and the web server | `quote-documents-browser.test.mjs` | Low |
| TM-202 | D | One connection's delivery ID hides another's | Uniqueness per workspace, source and target | `integrations-webhook.test.mjs` | Low |
| TM-203 | I | A workspace that waits for its erasure goes on reading and sending mail | One hold, asked by mail, rules, imports and intake before each step | `communication-inbound`, `communication-sending`, `inbound`, `data-transfer-commit` tests | Low |

## 3g. Threats to integrations

[Integrations specification](../modules/integrations/specification.md) (D118, D119). Boundaries TB-P and TB-O.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-80 | S | An attacker completes an OAuth flow into a victim's workspace (login CSRF, state swap) | State bound to member, session and workspace; single use; 10-minute expiry; PKCE | AC-INT-004, AC-INT-005 | Low |
| TM-81 | I | Open redirect through the callback | Fixed redirect paths from stored IDs only | AC-INT-006 | Low |
| TM-82 | E | A Manager or Rep connects a provider or reads its settings | `integrations.*` for Owner and Admin only; non-delegable | AC-INT-001 | Low |
| TM-83 | S | Forged custom-webhook deliveries create leads | HMAC over timestamp and body; constant-time comparison; 5-minute window; secret shown once | AC-INT-009, AC-INT-010 | Low; a leaked secret is valid until rotated |
| TM-84 | T | A delivery for workspace A is routed to workspace B | One active route per external account; route lookup by hash setting only | AC-INT-012, AC-INT-013 | Low |
| TM-85 | I | A second workspace learns that an account is connected elsewhere | `EXTERNAL_ACCOUNT_IN_USE` names no workspace; the check runs only after the connecting member has proved access at the provider | AC-INT-012 | Low: reveals only that the account they control is in use |
| TM-86 | I | Tokens leak through the API, logs or audit | Separate credentials table; sealed values; nothing returned after creation | AC-INT-008, AC-PLT-044 | Low |
| TM-87 | T | Two refreshes race and store an outdated token | Single-flight lock and compare-and-set | AC-INT-014 | Low |
| TM-88 | D | A provider stays down and intake stops silently | `ERROR` and `NEEDS_REAUTH` shown on the page and in the list's attention count | AC-INT-015 | Medium until notifications (S6) |
| TM-89 | R | Nobody can tell who connected or disconnected a provider | Audited actions with the member | AC-INT-002 | Low |
| TM-90 | E | A connection acts beyond lead capture | Ceiling from the capability ∩ creator; visibility `NONE` | AC-INT-016 | Low |
| TM-91 | I | A revoked connection keeps receiving or calling | Status checked at intake, at hand-off and before every call | AC-INT-011 | Low |

## 3h. Threats to lead capture

[Acquisition specification](../modules/acquisition/specification.md) (D120, D121).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-92 | T | A mapping is used to run code or queries | Closed grammar; paths and fixed transforms only; nothing evaluated | AC-ACQ-004 | Low |
| TM-93 | T | A source or mapping is attached to another workspace's connection | Composite foreign keys; connection read through Integrations under RLS | AC-ACQ-001 | Low |
| TM-94 | D | A flood of deliveries creates thousands of leads | Signed intake and target limits (B6); the source can be paused; `MAPPING_REJECTS` attention | AC-ACQ-012 | Medium: a compromised sender with a valid secret can still create leads until the secret is rotated |
| TM-95 | T | A replay or backfill duplicates leads | Unique submission ID per source; concurrent duplicates resolved by the constraint | AC-ACQ-008 | Low |
| TM-96 | I | Duplicate hints reveal leads or contacts the viewer cannot see | IDs stored, filtered by the viewer's visibility at read | AC-ACQ-010 | Low |
| TM-97 | I | Personal data kept beyond need in failed submissions | Codes only, no values; raw delivery only in the ledger for its retention | AC-ACQ-007 | Low; retention `[OPEN]` (W10) |
| TM-98 | E | An integration assigns leads to someone unexpected | Owner chosen by an Owner or Admin; must be active at creation; `leads.assign` in the ceiling | AC-ACQ-009 | Low |
| TM-99 | I | The mapping test leaks or stores customer data | Nothing stored; rate limited; Owner and Admin only | AC-ACQ-005 | Low |

## 3i. Threats to customization

**Proposed (written under D128; not accepted).** [Customization specification](../modules/customization/specification.md) (D129). No new trust boundary: configuration is written by Owners and Admins and read through the one query compiler.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-100 | T | A custom field key or value is used to inject SQL through the compiler | Keys from a strict pattern, referenced by field ID; casts generated from the validated type; values always parameters | AC-CFG-009 | Low |
| TM-101 | I | A saved view shows records the viewer may not see | View filter ANDed with mandatory conditions; shared views store filters, not results; revalidated at use | AC-CFG-012 | Low |
| TM-102 | E | A Rep shares a view with the whole workspace or a team they are not in | `views.share` and `customization.manage`; team membership checked at creation and at use | AC-CFG-011 | Low |
| TM-103 | D | Huge custom values or thousands of fields slow every list | 64 KiB per record, per-type lengths, 100 fields per entity, 20 tags per record | AC-CFG-006 | Low |
| TM-104 | T | An option, tag or view of another workspace is referenced | Composite foreign keys; lookups under RLS | AC-CFG-004 | Low |
| TM-105 | I | Custom values leak into audit rows or events | Audit stores field keys only; events carry IDs | AC-CFG-007 | Low |

## 3j. Threats to data transfer

**Proposed (written under D128; not accepted).** [Data transfer specification](../modules/data-transfer/specification.md) (D130). New boundary: an uploaded file parsed by the server, and files leaving the system as exports.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-106 | T | A spreadsheet formula in an exported cell runs when the file is opened | Neutralization of every leading `=`, `+`, `-`, `@`, tab and carriage return | AC-DAT-014 | Low |
| TM-107 | I | Export used to take records or fields the member cannot see | Compiled list query with mandatory conditions; columns from visible descriptors; permission; audit | AC-DAT-012 | Low |
| TM-108 | I | A stored export is reached by someone else | No bearer link; creator-only authorized download; expiry; Blob keys built by Platform | AC-DAT-015 | Low |
| TM-109 | D | A crafted CSV exhausts memory or CPU | Streaming parser with size, row, column and cell limits before staging; one job per workspace at a time | AC-DAT-001 | Low |
| TM-110 | E | An import assigns records to members outside the importer's scope or creates records the importer could not | Runs as the importing member through owners' commands; owner column checked per row; the right to import and to create the records is asked for at every step and batch | AC-DAT-006 | Low; the dry run tells that a hidden record exists (BR-DAT-007, D202, owner decision) |
| TM-111 | I | Staged personal data kept indefinitely | Cells purged 7 days after the job ends; file bytes never stored | AC-DAT-011 | Low; retention `[OPEN]` (W10) |
| TM-112 | T | Another workspace's job, row or export is read or committed | Composite keys, RLS, creator checks | AC-DAT-002 | Low |

## 3k. Threats to merge, reassignment and organization

**Proposed (written under D128; not accepted).** [Tenancy](../modules/tenancy/specification.md#post-mvp-w1-extensions-proposed-d131-session-s4) and [Customers](../modules/customers/specification.md#post-mvp-w1-extensions-proposed-d131-session-s4) W1 extensions (D131). CAP-042 changes the visibility policy every list relies on and needs an independent security review before acceptance.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-113 | E | An Admin creates or assigns a custom role stronger than their own, or holds Owner-only permissions through it | BR-TEN-035: allow-list, ceiling at create, update and assignment, no self-change, Owner/Admin only | AC-TEN-064, AC-TEN-072 | Medium until M16-C04 is verified |
| TM-114 | I | A share, department or custom scope leaks records through lists, search, reports, exports or timelines | One scope description per entity and access, one compiler, no role-name branches (BR-TEN-038); permission tests per operation and entity; independent review done (D167) | AC-TEN-067, AC-TEN-068, AC-TEN-073 | Low: verified by TC-TEN-014 (D170) |
| TM-115 | E | A share is used to archive, reassign or re-share | Shares carry only read and edit; those commands check the role, not the share | AC-TEN-066 | Low |
| TM-116 | T | Bulk reassignment moves records outside the actor's scope or to an ineligible member | Target and records checked per batch against the actor's scope | AC-TEN-058 | Low |
| TM-117 | D | A reassignment of a large book blocks other work | Batches of 200 on their own queue; one job per source member | AC-TEN-060 | Low |
| TM-198 | I | A share outlives the reason for it (reassignment, sharer leaving) or revives on restore | BR-TEN-037 end conditions; record lock on share | AC-TEN-067 | Low |
| TM-199 | I | A combined read (search, dashboard, timeline) returns an entity whose read permission the role lacks | Per-entity scope "none" (BR-TEN-038) | AC-TEN-073 | Low |
| TM-118 | E | A merge moves records the actor cannot see into a record they can, exposing them | Both records must be editable by the actor; moved rows keep their own owners and visibility | AC-CUS-034 | Low |
| TM-119 | T | A partial merge leaves references split between two records | Process manager with per-participant cursors and an idempotent move list; resume | AC-CUS-036 | Low |
| TM-120 | R | A merge cannot be explained later | Audit on both records with field choices; tombstone with `merged_into_id` | AC-CUS-037 | Low |

## 3l. Threats to files, notifications and the signal stream

**Accepted (D150). TM-121 to TM-125 are built in M17-C02 (D199).** [Files](../modules/files/specification.md), [Notifications](../modules/notifications/specification.md) and [Platform §20](../modules/platform/specification.md#20-signal-stream-b9-req-plt-028-proposed-d132) (D132). New boundaries: files uploaded by members and downloaded by colleagues; a long-lived streaming connection per signed-in page.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-121 | T | Malware uploaded and downloaded by colleagues | Mandatory scan; download only when `CLEAN`; infected bytes deleted; a file the scanner did not read to its end is not `CLEAN` | AC-FIL-004 | Medium: scanners miss new malware; ClamAV reads the first 100 MB of a packed part and does not say so |
| TM-122 | T | A file runs script in Folio's origin (HTML, SVG, sniffed content) | Allowlist without HTML or SVG; attachment disposition; `nosniff`; never inline | AC-FIL-006 | Low |
| TM-123 | I | A file of a record the member cannot see is downloaded by ID | Parent visibility rechecked on every download; 404 for invisible and missing alike | AC-FIL-005 | Low |
| TM-124 | D | Uploads exhaust disk | Per-file cap on the stream, workspace quota under a lock, file count per parent | AC-FIL-002 | Low |
| TM-125 | S | A file named `.pdf` is something else | Type from content signature; mismatch refused; macro containers refused | AC-FIL-001 | Low |
| TM-126 | I | A notification reveals the name of a record the reader may no longer see | Composition at read through the owner's visibility; hidden and not counted | AC-NTF-004 | Low |
| TM-127 | I | One member reads another's notifications | Recipient policy in RLS plus the API's own-only scope | AC-NTF-003 | Low |
| TM-128 | D | A bulk operation floods a member with thousands of rows | Collapsing per job and kind (BR-NTF-002) | AC-NTF-002 | Low |
| TM-129 | I | A real-time signal reaches another member or workspace, or carries record content | Signals published per membership after commit; topic and IDs only; membership checked at open and every 5 minutes; refetch through authorized APIs | AC-PLT-053 | Low |

## 3m. Threats to conversations

**Proposed (written under D128; not accepted).** [Conversations specification](../modules/conversations/specification.md) (D133). New boundaries: mailbox providers sending notifications and content, members connecting personal mailboxes, untrusted HTML shown to members, outbound email.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-130 | I | A member's private mail is stored in the shared CRM | Matched-only on personal accounts; unmatched discarded before any write; ledger row only for its retention | AC-COM-004, 033, 034 | Low (D203): only records the mailbox's owner can see match, and an existing conversation is never linked by itself |
| TM-131 | I | A conversation is seen by a member outside its inbox and links | One conversation scope in every list, count, search, timeline and signal | AC-COM-008, AC-COM-009 | **High until decided (D202)**: creating a record with someone's address links its owner to that conversation |
| TM-132 | T | Script in an email body runs in Folio | Allowlist sanitization on write, sandboxed frame without scripts, CSP, remote images blocked | AC-COM-018 | Low |
| TM-133 | I | Remote images or links track readers | Images blocked until allowed per message; no tracking of our own sends | AC-COM-018 | Low |
| TM-134 | T | An internal note is sent to a customer | Separate command with no send path; the send job refuses `INTERNAL` | AC-COM-013 | Low |
| TM-135 | E | A member sends as a shared address or another member's mailbox they may not use | From-account checked against inbox membership or personal ownership at queue and send time | AC-COM-011 | Low |
| TM-136 | S | Forged mailbox notifications inject messages | Provider verifier on intake; messages always fetched from the provider by the adapter, never taken from the notification; a quoted name is never read as the sender; mail from outside in the mailbox's own name is not "sent" | AC-COM-005 | Low; anyone can still forge a sender that their mail provider lets through |
| TM-137 | T | Template merge fields inject content or read other records | Closed list, values escaped, resolved only from records the sender can see | AC-COM-014 | Low |
| TM-138 | D | A huge mailbox or message floods storage or the queue | History window, body cap, per-provider queues and breakers | AC-COM-019 | Medium until the limits are measured |

## 3n. Threats to forms, the public API and scoring

**Proposed (written under D128; not accepted).** [Acquisition](../modules/acquisition/specification.md#s8b-extensions-proposed-d134), [Integrations](../modules/integrations/specification.md#s8b-extensions-proposed-d134) and [Leads](../modules/leads/specification.md#s8b-extensions-proposed-d134) S8b extensions (D134). New boundaries: anonymous visitors on hosted forms; outside systems holding API keys.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-139 | D | Bots flood a form with fake leads | Honeypot, time token, B6 limits, length caps, same response for spam, pause | AC-ACQ-018 | Medium: a determined human-paced attack passes until a challenge exists |
| TM-140 | T | The form page is framed by a hostile site for clickjacking or used to phish | `frame-ancestors` from the allowed origins only; Folio domain and workspace name shown; no cookies | AC-ACQ-019 | Low |
| TM-141 | I | The public address reveals the workspace or other forms | Random rotatable public ID; identical 404 for unknown and inactive | AC-ACQ-019 | Low |
| TM-142 | T | A redirect URL turns the form into an open redirect | `https` on an allowed origin only, validated on save | AC-ACQ-016 | Low |
| TM-143 | S | A leaked API key is used by someone else | Expiry, revocation, last-used shown, minimal ceiling, audit by key | AC-INT-023 | Medium until revoked |
| TM-144 | E | A key reads or changes more than intended | Ceiling ⊆ creator's delegable permissions; visibility `NONE` by default; the same owner rules apply | AC-INT-024 | Low |
| TM-145 | D | A key floods the API | Per-key and per-address limits (B6) | AC-INT-025 | Low |
| TM-146 | I | A member sees another member's personal mailbox connection | Personal connections listed to their owner and to Owners and Admins only | AC-INT-027 | Low |
| TM-147 | D | A model with many costly conditions slows the workspace | 50 rules; debounced per-lead jobs; batch rescoring on its own queue | AC-LEA-038 | Low |
| TM-148 | T | A condition is used to inject queries | Filter trees through the one compiler (P5) | AC-LEA-036 | Low |

## 3o. Threats to automation and routing

**Accepted (D150). TM-149 to TM-152 built in M20-C01 (D186), TM-153 in M20-C03 (D188), TM-154 in M20-C04 (D189).** [Automation specification](../modules/automation/specification.md) (D135, with D111). No new external boundary; a new internal actor (the `AUTOMATION` principal) that acts without a person present.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-149 | E | A rule does more than its author could | Ceiling ⊆ delegable ∩ author's permissions, fixed per version, checked per step; pause on author change | AC-AUT-008 | Low |
| TM-150 | D | Rules trigger each other in a loop or fire on every update | Depth limit, cooldown, budget, auto-pause, notification; a schedule takes a record once a day whatever its version; workspaces take turns | AC-AUT-009 | Low |
| TM-151 | T | A rule configuration runs code or queries | Closed triggers and actions; parameter schemas; conditions through the one compiler | AC-AUT-001 | Low |
| TM-152 | R | Nobody can tell which rule changed a record | Audit by owners with actor kind `AUTOMATION`, rule ID and run ID; run history | AC-AUT-011 | Low |
| TM-153 | I | A dry run reveals records the caller cannot see | Dry run only on records visible to the caller | AC-AUT-010 | Low |
| TM-154 | T | Concurrent routing gives two leads the same turn or a lead to an inactive member | Locked round-robin row; eligibility checked inside Leads' unit of work | AC-AUT-014 | Low |

## 3p. Threats to sales operations

**Proposed (written under D128; not accepted).** [Sales operations specification](../modules/sales-operations/specification.md) (D136). New boundary: view-only quote links opened by people outside the workspace.

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-155 | I | A share link exposes other quotes, the deal or the workspace | Token per quote, hash stored, only the quote's own fields, identical 404s, expiry, revoke, B6 limits | AC-SOP-010 | Low |
| TM-156 | T | A sent quote is changed after the customer saw it | Immutability in the domain and a database check on lines of non-draft quotes; revisions are new versions | AC-SOP-005 | Low |
| TM-157 | T | Values injected into the PDF template run or mislead | Fixed template, escaped values, no customer HTML, rendering without network access | AC-SOP-008 | Low |
| TM-158 | T | Money totals drift or differ between screen and PDF | Exact decimals, one rounding rule in one domain service used by both | AC-SOP-003 | Low |
| TM-159 | D | PDF rendering exhausts the small host | One PDF at a time in its own process, 30-second limit, at most 200 lines, worker limited to 448 MiB; measured by S-B (D201) | AC-SOP-008 | Low |

## 3q. Threats to multi-factor authentication

**Proposed (expansion batch D138; not accepted).** [Identity, MFA](../modules/identity/specification.md#expansion-multi-factor-authentication-proposed-d139) (D139).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-160 | S | Stolen password signs in | Second factor before any session | AC-IDN-012 | Low |
| TM-161 | S | Code guessed by brute force | 5 attempts per challenge, sign-in limiter | AC-IDN-013 | Low |
| TM-162 | S | Code replayed within its window | Last accepted step stored | AC-IDN-014 | Low |
| TM-163 | I | MFA secrets leak from a database copy | Encrypted with the vault key | AC-IDN-011 | Low |

## 3r. Threats to billing

**Proposed (expansion batch D138; not accepted).** [Billing](../modules/billing/specification.md) (D140).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-164 | S | Forged webhook unlocks a workspace | Provider signature, ledger, state re-read from provider | AC-BIL-005 | Low |
| TM-165 | E | Admin or Rep changes plan or cancels | `billing.manage` Owner only | AC-BIL-012 | Low |
| TM-166 | T | Concurrent actions pass a limit | Meter row lock in the action's unit of work | AC-BIL-008 | Low |
| TM-167 | I | Card data reaches Folio | Hosted checkout and portal only; no card fields in Folio | AC-BIL-003 | Low |

## 3s. Threats to WhatsApp

**Proposed (expansion batch D138; not accepted).** [Conversations, WhatsApp](../modules/conversations/specification.md#expansion-whatsapp-channel-and-templates-proposed-d141) (D141).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-168 | S | Forged webhook injects messages | Provider signature, inbound ledger, idempotent by message ID | AC-COM-024 | Low |
| TM-169 | R | Messages sent to people who said stop | Consent checked at send; STOP keyword handling | AC-COM-030 | Low |
| TM-170 | T | Malicious media reaches members | Files scan and types | AC-COM-026 | Medium |
| TM-171 | I | Unmatched numbers expose private chats | Business numbers only (shared); unmatched list limited to inbox members | AC-COM-025 | Low |

## 3t. Threats to calendar and booking pages

**Proposed (expansion batch D138; not accepted).** [Calendar](../modules/calendar/specification.md) (D142).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-172 | I | Personal calendar contents stored in Folio | Google: free/busy scope only. Microsoft: the scope is wider, only times are asked for; only times stored; deleted after they pass | AC-CAL-006 | Low |
| TM-173 | D | Bots fill booking pages | B6 limits, honeypot, time token | AC-CAL-009 | Medium |
| TM-174 | T | Two visitors book one slot | Lock and recheck in one unit of work | AC-CAL-008 | Low; a meeting a member makes by hand does not take the lock and can overlap a booking made at the same moment |
| TM-175 | I | Booking page leaks other members' schedules | Only free slots of the page's owners are returned, never titles | AC-CAL-007 | Low; a visitor's details stand in the meeting's notes, which every attendee can read (D246, open) |

## 3u. Threats to marketing campaigns

**Proposed (expansion batch D138; not accepted).** [Marketing](../modules/marketing/specification.md) (D143).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-176 | I | A campaign reaches people the author cannot see | Recipients resolved with the author's visibility | AC-MKT-002 | Low |
| TM-177 | R | People who unsubscribed keep getting mail | Consent checked per recipient at send; suppression list | AC-MKT-008 | Low |
| TM-178 | T | Click redirect used for phishing | Redirect only to URLs stored on the campaign; signed token | AC-MKT-010 | Low |
| TM-179 | D | Spam complaints damage Folio's sending reputation | Separate domain and stream; complaint suppression; limits | AC-MKT-009 | Medium |

## 3v. Threats to support tickets

**Proposed (expansion batch D138; not accepted).** [Support](../modules/support/specification.md) (D144).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-180 | I | A rep reads tickets of customers they cannot see | One ticket scope used by lists, counts and reports | AC-SUP-008 | Low |
| TM-181 | T | SLA breach hidden by editing timestamps | Clock fields server-owned; breaches append-only | AC-SUP-006 | Low |
| TM-182 | D | A support inbox flood creates thousands of tickets | One open ticket per conversation; inbound ledger limits | AC-SUP-002 | Low |

## 3w. Threats to invoices, payments and outbound webhooks

**Proposed (expansion batch D138; not accepted).** [Sales operations and Integrations](../modules/sales-operations/specification.md#expansion-invoices-and-payments-proposed-d145) (D145, D146).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-183 | T | An issued invoice is changed after sending | Frozen at issue; void only, audited | AC-SOP-018 | Low |
| TM-184 | S | Forged payment webhook marks an invoice paid | Provider signature, ledger, amount checked against provider | AC-SOP-021 | Low |
| TM-185 | T | Two issues create duplicate or skipped numbers | Sequence row lock in the issuing unit of work | AC-SOP-019 | Low |
| TM-186 | I | Webhook URL points at internal services (SSRF) | B4 safe HTTP: HTTPS only, private ranges blocked after DNS resolution, no redirects | AC-INT-029 | Low |
| TM-187 | S | Receivers accept forged Folio messages | HMAC signature with timestamp | AC-INT-030 | Low |
| TM-188 | I | Webhooks leak data beyond the workspace's choices | Closed event list; Owner or Admin only; audited | AC-INT-028 | Low |

## 3x. Threats to the assistant and public sites

**Proposed (expansion batch D138; not accepted).** [Assistant and Sites](../modules/assistant/specification.md) (D147, D148).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-189 | E | Prompt injection in an email makes the assistant act | Closed action list; actions only on the record in view; member confirms each; no tool or URL access | AC-AIA-007 | Medium: a misleading draft is still possible |
| TM-190 | I | Assistant reveals records the member cannot see | Context from public reads with the member's principal | AC-AIA-003 | Low |
| TM-191 | I | Customer data kept or used for training by the provider | Zero-retention terms required before release; no content stored in Folio | AC-AIA-010 | Medium until terms are signed |
| TM-192 | E | A confirmed action exceeds the member's rights | Executed through the owner's command with its normal checks | AC-AIA-006 | Low |
| TM-193 | D | One member burns the workspace's credits | Per-member rate limit; usage view | AC-AIA-009 | Low |
| TM-194 | T | A page runs script against visitors or Folio users | No HTML input; own templates; separate cookie-less origin; strict CSP | AC-SIT-001 | Low |
| TM-195 | S | Someone claims a domain they do not own | DNS TXT proof before serving | AC-SIT-008 | Low |
| TM-196 | I | Visit counting tracks people | Daily salted hash, discarded; counts only | AC-SIT-010 | Low |
| TM-197 | T | Phishing pages hosted on Folio | Publishing needs `sites.publish`; abuse report link in footer; operator takedown | AC-SIT-005 | Medium |

## 3y. Threats to the operator console

**Accepted (D205).** [Operator console](../modules/operator-console/specification.md).

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-204 | S | Someone signs in with a stolen operator password | Mandatory code, used once; lock after failures; optional network list; short sessions | AC-OPS-002, AC-OPS-003 | Medium: a code can be phished; security keys would close it |
| TM-205 | E | A CRM user reaches operator operations, or the reverse | Own accounts, cookies, address and session table | AC-OPS-006 | Low |
| TM-206 | E | An operator does more than their role allows | Permission checked on the server for each operation; a test over the whole contract | AC-OPS-007 | Low |
| TM-207 | I | An operator, or a fault in the portal, reads customer records | Own database role without rights on them; counts only | AC-OPS-008, AC-OPS-009, AC-OPS-093 | Low |
| TM-208 | R | An operator denies or hides an action | Log in the same transaction, insert only | AC-OPS-010, AC-OPS-011 | Medium: a database administrator can still alter it (CAP-123) |
| TM-209 | D | The last Super Admin is removed, by accident or on purpose | Locked count of active holders; server command for recovery | AC-OPS-020 | Low |
| TM-210 | S | A caller persuades an operator to reset another's code | Reason with how identity was confirmed; notice to the owner of the account; no self-reset | AC-OPS-022 | Medium: depends on people |
| TM-211 | T | A refund or charge is made twice or above the payment | Idempotency key, row lock, amount checked against Stripe | AC-OPS-057, AC-OPS-058 | Low |
| TM-212 | I | Secrets or customer data appear in jobs, webhooks, logs or exports | Allowlist of fields; secrets can only be written | AC-OPS-012, AC-OPS-040, AC-OPS-073 | Low |
| TM-213 | E | Support access is used without or beyond the Owner's approval | Owner decides in the CRM; closed scopes; end time checked on each request; views listed | AC-OPS-089 to AC-OPS-091, AC-OPS-094 | Low |
| TM-214 | S | A false support email makes an Owner approve | The email only links to the page in the CRM | AC-OPS-095 | Low |
| TM-215 | T | An announcement or system email carries script or a false link | Plain text, values escaped; `action.url` made by the server and the only link; draft and publish; logged | AC-OPS-077, AC-OPS-083 | Low |
| TM-216 | D | A stranger locks users out with wrong passwords | Rate limit first; a password reset unlocks | AC-OPS-034 | Low |
| TM-217 | D | A setting or flag stops the CRM for everybody | Preview of the effect, reason, typed word; a test before a new email or provider setting is used; safe default when a flag cannot be read | AC-OPS-072, AC-OPS-074, AC-OPS-097, AC-OPS-098 | Medium: maintenance mode is meant to do this |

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
