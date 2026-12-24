# Post-MVP architecture (waves W1–W4)

Status: Proposed 2026-12-20 (design session P9-S0, REVIEW). D104, D105 (D115), D113 and D114 accepted by the owner; the document as a whole is not yet approved. Nothing here is implemented, and no module in it may be built before its own specification is approved (D15).
Purpose: one architecture for everything after the MVP, so that the four waves share the same foundations instead of each inventing its own. It fixes principles, shared platform pieces, module boundaries, dependency order and the sequence of specification sessions.
Depends on: [scope](../product/scope.md) (CAP-030 to CAP-101), [post-MVP charters](../modules/post-mvp-charters.md), [module registry](module-registry.md), [domain model](domain-model.md), [event catalog](event-catalog.md), [platform specification](../modules/platform/specification.md), [metadata design](../metadata-driven-design.md), [threat model](threat-model.md), decisions D01, D07, D14, D22, D27, D28 and the new D104 to D112.
Authoritative for (once accepted): the Post-MVP principles, the platform extensions (§4), the module layering (§5) and the specification program (§11). Not for: requirements, schemas, HTTP contracts or business rules, which the module specifications own.

## In plain terms

The owner wants waves W1 to W4 (data in and out, communication, acquisition, automation and selling) built before real customers arrive. These waves add about ten modules. Built one at a time, each would bring its own way to store credentials, call outside services, accept public requests, run in the background and decide who may do what. That is how a CRM turns into something nobody can change safely.

This document avoids that with **eight shared building blocks** (§4) that every later module reuses, and with a small set of rules (§2):

- Every outside service sits behind a narrow interface (a **port**) with a replaceable **adapter**. Provider-specific data never reaches the rest of Folio.
- Everything that enters from outside (webhooks, forms, API calls, mailbox syncs) is **saved first, processed second**, and is safe to receive twice.
- There is **one meaning of a condition** (the existing filter tree), used for saved views, automation rules, lead scoring and routing. No second rule language.
- Configuration is **data from a closed list** (field types, transforms, actions). Nothing a customer configures can run code.
- Every actor is explicit: a member, the system, an integration or an automation rule. Each is audited as itself.

The result is that adding a Gmail adapter, a new ad platform, a new automation action or a new custom field type means adding one registered piece, not changing the core.

## 1. What the owner asked for

On 2026-12-20 the owner instructed that W1 to W4 are needed for the real-customer release, and asked for a design session with clean, scalable architecture and proper design patterns and principles (recorded as D104).

Consequences, for the owner to confirm:

| Topic | Before | With this instruction |
|---|---|---|
| Real-customer release | After M10 and M11 (D41) | After M10, M11 and W1 to W4 |
| Order of waves | W1 → W2 → W3 → W4, each released first | Same build order. Whether each wave is released to customers on the way is **[OPEN]** (§13, question 1) |
| Charter depth (D15) | Boundary charters only | Each module gets a full specification before its wave starts |
| Scope document | Post-MVP is "not built without separate approval" | The approval is this program, applied wave by wave, after each specification is accepted |
| MVP | Unchanged | Unchanged. M10-C04 (deployment) and M11 stay as planned |

Not changed by this document: "Outside the product boundary" (accounting, payment processing, bulk email infrastructure, telephony, e-signature), and CAP-080 billing, CAP-092 to CAP-093 invoices and payments, CAP-100 support, CAP-110 mobile and every Advanced item. They stay after W4, as in the [roadmap](../product/scope.md#post-mvp-roadmap).

## 2. Principles

Each principle says how it is enforced, because a principle nobody checks is a wish.

| # | Principle | Enforced by |
|---|---|---|
| P1 | **A module owns its writes.** Others call its `public.ts`. Foreign keys give integrity, never access (existing, D14) | `pnpm architecture:check`; one exception list in the module registry |
| P2 | **Ports and adapters at every external edge.** A module defines the port it needs; an adapter implements it. Domain code never imports a provider SDK or `fetch` | Architecture check: only `adapters/` folders may import provider code; only `platform/safe-http.ts` opens outbound HTTP connections (BR-PLT-009) |
| P3 | **Anti-corruption layer.** An adapter translates between the provider's model and Folio's. Provider payloads, IDs and error codes stop at the adapter. Provider IDs are stored only as external references | Port contract tests; no provider type in any `public.ts` |
| P4 | **Inbound first, process later (inbox pattern).** Anything from outside is authenticated, size-limited, saved with its external ID under a unique constraint, acknowledged, then processed by a job. A repeat changes nothing | Shared inbound ledger (§4, B7); a test per intake that sends the same delivery twice |
| P5 | **One meaning of a condition.** Every "does this record match?" question is a filter tree compiled by the one query compiler (REQ-PLT-014) with the mandatory workspace and visibility conditions ANDed outside it | Views, rules, scoring and routing import the compiler; no second evaluator exists |
| P6 | **Closed vocabularies, no executable configuration.** Field types, mapping transforms, automation actions, triggers and template merge fields are lists in code. A customer picks from them and parameterizes them. Nothing is evaluated as code, SQL or a template language | Zod schemas per vocabulary entry; rejection tests for unknown entries |
| P7 | **Explicit principals.** Every command runs as a named actor kind with a permission ceiling (D105). The audit trail says which kind acted and, for rules and integrations, which one | `AuditActor` union; no code path acts without one |
| P8 | **Registries over inheritance and over reverse calls.** A lower module that must involve higher ones (merge, reassign, purge, import, timeline, routing) defines the port and the higher modules register participants at start-up. Dependencies still point only downward (D106) | Registry pattern already used for purgers (matrix row 22) |
| P9 | **Fail closed, least privilege.** Missing context denies. Integrations and keys carry the smallest scope that works. Every new table has RLS. New public endpoints reject by default | RLS tests per table; permission tests per operation (existing gates) |
| P10 | **Bulkheads for outside dependencies.** A slow or failing provider must not delay reminders or sign-in. Separate queues, concurrency limits and circuit breakers per provider | Queue-per-concern; load test with a stalled fake provider |
| P11 | **Reversible by construction.** Expand then contract migrations; irreversible actions (merge, erase) keep an audit trail and, where cheap, a tombstone; every long operation is resumable | Migration review; resumability tests |
| P12 | **Measure before optimizing, spike before committing.** Choices that depend on performance or on a provider's real behaviour have a named spike with an exit number (§11) | Specification cannot be accepted while its spike is open |

SOLID in this design, concretely: single responsibility is the module boundary and the one-purpose port; open/closed is "add an adapter, action, transform or field type by registering it"; Liskov is the **port contract test suite**, which runs against every adapter and a fake, so any adapter can replace another; interface segregation is small ports (a mailbox adapter is `InboundSync`, `OutboundSend` and `WebhookVerifier`, not one provider interface); dependency inversion is the port living with the module that needs it.

## 3. Pattern map

| Problem | Pattern | Where | Why this and not the obvious alternative |
|---|---|---|---|
| Talk to Gmail, Meta, a payment host | Adapter behind a port, with a registry of providers | MOD-INT and each consumer module | A switch on provider name in domain code spreads provider knowledge everywhere |
| Provider payloads vary and change | Anti-corruption layer | Inside each adapter | Keeps schema drift out of Folio's tables |
| Webhooks arrive twice, late or forged | Idempotent receiver, inbox ledger, signature strategy per provider | Inbound ledger (B7) | Processing inline loses data when a handler fails |
| Filtering, views, scoring, routing, rules | Specification pattern: the filter tree is the specification; one compiler interprets it | Query compiler | An in-memory evaluator would drift from the SQL one and give two answers |
| Add a field type or an action without touching core | Strategy registry | Field types (CFG), actions and routing strategies (AUT), transforms (ACQ) | Class hierarchies and `if` ladders force edits to core for every addition |
| Lower module involves higher modules (merge, reassign, import, timeline, purge) | Participant registry (dependency inversion) | Platform registry; participants register at start-up | A lower module calling a higher one creates a dependency loop (D27) |
| Long operation across many records | Process manager with persisted state, resumable, idempotent per step | Import commit, reassignment, merge re-pointing, rescoring, backfills | One giant transaction blocks and fails as a whole; cursor-based batches resume |
| Workflow with a visible history | State machine with an append-only history | Import jobs, connections, conversations, quotes, automation runs | Status flags without allowed transitions drift into impossible states |
| Reacting to changes | Domain events through the existing outbox, idempotent consumers | Notifications, automation, scoring | Direct calls from owners into higher modules |
| Slow outside service | Circuit breaker, timeout, per-connection throttle, bulkhead queue | Safe HTTP client (B4) and provider queues | Retries without a breaker amplify an outage |
| Secrets for outside accounts | Envelope encryption: a data key per connection, wrapped by a key kept outside the database | Secret vault (B5) | A database copy alone must not reveal tokens |
| Customer-supplied templates and mappings | Closed grammar, escape on output | Templates (COM), mappings (ACQ), quotes (SOP) | A template language is an injection surface |
| Merge and erasure of records | Tombstone plus redirect for merge; ledger for erasure | CUS merge; Platform erasure (existing) | Silent deletion cannot be explained to a user or an auditor |
| Concurrent edits | Optimistic concurrency with `expectedVersion` (existing) | All editable aggregates | Locks held across user think time |
| Money | Value object: exact decimal, workspace currency, one rounding policy | Catalog and quotes | Floating-point money drifts |

## 4. Shared platform extensions

Eight building blocks, now specified in [Platform §12–§19](../modules/platform/specification.md#12-principal-kinds-b1-req-plt-020) (D116, D117). They contain **no business rules** (as the Platform specification requires) and live with Platform or, where noted, in MOD-INT. Each is specified once, in session S1 (§11), and consumed by later modules. **First wave** says when the first consumer needs it, which sets the build order inside the program.

| # | Block | What it is | First wave |
|---|---|---|---|
| B1 | **Principal kinds** | The actor union grows from `MEMBER` and `SYSTEM` to also `INTEGRATION` (a connection or API key) and `AUTOMATION` (a rule). Each carries a workspace, an identifier and a permission ceiling. Tenancy's pipeline resolves it; Audit records `actor_type` and `actor_id` (D105) | W1 (import runs as the importing member; merge and reassign as members), required by W2 |
| B2 | **Participant registry** | Generalizes the purger registration (Platform §10) to several kinds: `purge`, `merge`, `reassign`, `import`, `timeline-source`, `assignment-policy`. A kind is an interface owned by the lower module; higher modules register implementations at start-up (D106) | W1 |
| B3 | **Blob store** | Port `BlobStore { put, getStream, delete, deletePrefix }` with a local-disk adapter and an S3-compatible adapter. Objects are keyed `workspaces/<id>/<kind>/<uuid>`; one prefix deletion serves erasure. Introduced in W1 for exports and import files so W2's attachments reuse it (D109) | W1 |
| B4 | **Safe HTTP client** | The only way Folio calls an outside URL: HTTPS only; hosts from the provider descriptor, never from user input; DNS resolved and the IP checked against private, loopback, link-local and metadata ranges, then connected by that IP; no cross-host redirects; timeouts; response size cap; per-connection throttling honouring provider back-off; circuit breaker per provider (D110) | W2 |
| B5 | **Secret vault** | `SecretVault { seal, open, rotate }` using envelope encryption. The key-encryption key comes from configuration or a key service through a port. Records carry a key version so rotation re-wraps without downtime. Secrets are never logged, returned, audited or placed in events (D110). Key source is **[OPEN]** (§13, question 4) | W2 |
| B6 | **Public endpoint guard** | One filter for every unauthenticated or key-authenticated entry (forms, webhooks, API keys, share links, OAuth callbacks): body size cap, raw-body capture for signatures, per-address and per-key rate limits (existing limiter), origin checks where a browser calls, uniform error shape, no tenant information in errors | W2 (webhooks), W3 (forms, API) |
| B7 | **Inbound ledger** | Table and service implementing P4: `(workspace, source, external_id)` unique, raw payload kept for a short, bounded period, status machine `RECEIVED → PROCESSED / REJECTED / FAILED`, linked to the outbox event that triggers processing. Used by webhooks, forms, ad-platform leads and mailbox sync | W2 |
| B8 | **Condition engine** | A thin Platform service over the query compiler: `matches(actor, entity, recordId, filter)` and `select(actor, entity, filter, cursor)`. It adds `id = :recordId` to the mandatory scope, so single-record evaluation and list filtering share one implementation (D108) | W1 (saved views), used by W3 scoring and W4 rules |

Contract sketches (shape only; exact signatures belong to the specification):

```ts
// B2: the interface belongs to the lower module; the higher module implements and registers it.
interface MergeParticipant {
  entity: "CONTACT" | "COMPANY";
  repoint(uow: Transaction, actor: Actor, loserId: string, survivorId: string): Promise<{ moved: number }>;
}
// B5
interface SecretVault {
  seal(workspaceId: string, purpose: string, plaintext: Uint8Array): Promise<SealedSecret>;
  open(workspaceId: string, sealed: SealedSecret): Promise<Uint8Array>; // only in worker and API processes
}
// Mailbox provider ports (ISP): a provider implements the ones it supports.
interface InboundSync { initial(conn, cursor): AsyncIterable<NormalizedMessage>; incremental(conn, cursor): AsyncIterable<NormalizedMessage>; }
interface OutboundSend { send(conn, message: NormalizedOutbound): Promise<{ externalId: string }>; }
interface WebhookVerifier { verify(rawBody: Uint8Array, headers: Headers): VerifiedDelivery; } // constant-time, replay window
```

## 5. Module map and dependency order

Rule unchanged: a module depends only on modules below it. New modules slot into the layers below; the registry gets the proposed changes in §12.

```mermaid
flowchart BT
  PLT[Platform + B1..B8]
  IDN[IDN] --> PLT
  AUD[AUD] --> PLT
  TEN[TEN + CAP-042, CAP-043] --> IDN
  TEN --> AUD
  CFG[CFG option sets, custom fields, tags, views] --> TEN
  CUS[CUS + merge, lifecycle] --> CFG
  SAL[SAL] --> CUS
  LEA[LEA + sources, scoring] --> SAL
  ENG[ENG] --> LEA
  ANL[ANL + attribution, targets reads] --> ENG
  INT[INT connections, vault, webhooks, API keys] --> TEN
  FIL[FIL attachments] --> CUS
  DAT[DAT import, export] --> ANL
  NTF[NTF notifications] --> ENG
  COM[COM conversations] --> INT
  COM --> FIL
  COM --> LEA
  ACQ[ACQ forms, ingestion, ad sync] --> INT
  ACQ --> LEA
  SOP[SOP catalog, quotes, targets] --> SAL
  SOP --> FIL
  AUT[AUT rules, routing, actions] --> NTF
  AUT --> COM
  AUT --> ACQ
```

Reading the layers, lowest first: Platform → Identity, Audit → Tenancy → **Customization** → Customers → Sales → Leads → Engagement → Analytics → **Integrations, Files** → **Data transfer, Notifications, Conversations, Acquisition, Sales operations** → **Automation**.

Why Customization sits right above Tenancy: owners (Customers, Leads, Sales) call it to validate custom values and to read option sets, so it must be below them. It never calls them: it holds definitions, not records. Why Integrations and Files sit above the owners: Files checks that a parent record is visible by calling the owner's `assertVisible`; the owners never call Files, because attachments are listed by Files for a record reference. Where an owner must consult a higher module (routing at lead creation, merge, timeline), P8 applies: the owner defines the port, the higher module registers.

## 6. Wave W1: data in, data out, organization

### 6.1 MOD-CFG Customization (CAP-040, 041, 033, 101)

One idea carries all of it: **records carry their own configurable attributes; configuration lives in CFG.**

| Concept | Design |
|---|---|
| **Option set** | A named list with stable keys, mutable labels, an order and an archived flag. One mechanism serves custom SELECT fields, **lead sources** (replacing the fixed list of BR-LEA-012, seeded with its ten values so nothing migrates), **lifecycle stages** (CAP-101) and similar pick lists. Built-in keys that code depends on are protected from archive |
| **Custom field definition** | `workspace, entity (COMPANY, CONTACT, LEAD, DEAL), key (immutable), label, type, options?, required, archived, position`. Types are a closed vocabulary: text, long text, number, money (workspace currency), date, boolean, single select, multi select, URL, email, phone. **A type never changes** once the field has data; "change type" is create-new and migrate through a resumable job |
| **Values** | A `custom_values` JSONB column on each owner's table, keyed by field ID, written **only by the owner** in its own unit of work after `CustomFields.validate(actor, entity, input)` returns normalized values (D107). Unknown keys are rejected; archived fields stay readable and read-only. "Required" is enforced on write, never retroactively on stored records |
| **Querying** | Definitions become query descriptors (source `CUSTOM`) in the same envelope the standard fields use. The compiler generates a typed expression from the validated type, so a cast is safe by construction. One GIN index per owner table serves equality and containment; ranges rely on the workspace prefix. **Spike S-A** measures this on 100,000 records in one workspace before D107 is accepted; the escape hatch is a typed side table owned by CFG behind the same descriptor boundary |
| **Tags** | A `tag_ids` array on owner tables with a GIN index; tag definitions in CFG (stable ID, mutable name, archive, never delete). Same ownership story as custom values |
| **Saved views** | `entity, filter tree, columns, sort`, visibility private, team or workspace. Stores the tree, never SQL. Revalidated against the viewer's permissions and current fields on every use; a view that references a removed field is shown as "needs attention", not as an error page |
| **Dynamic forms** | The UI renders from descriptors (already the rule). No form builder in W1; the same descriptors feed public forms in W3 |
| **Limits** | Per-workspace counts of fields, options and views are **[OPEN]**; values are proposed in §13 |

Rejected: one table of typed value rows per field (EAV) as the first choice, because it makes CFG write into other modules' records and needs a polymorphic reference with no foreign key. It indexes better across tenants, which is why it stays as the escape hatch.

### 6.2 MOD-DAT Data transfer (CAP-030, 031)

**Import** is a process manager with persisted state, reading owners' import ports registered through B2.

```mermaid
stateDiagram-v2
  [*] --> UPLOADED: file parsed, rows staged
  UPLOADED --> MAPPED: columns mapped to descriptors
  MAPPED --> VALIDATED: dry run per row
  VALIDATED --> COMMITTING: member confirms
  COMMITTING --> COMPLETED
  COMMITTING --> FAILED: infrastructure error, resumable
  UPLOADED --> CANCELLED
  MAPPED --> CANCELLED
  VALIDATED --> CANCELLED
  COMPLETED --> [*]
```

- **Staging, not storage.** The upload is parsed in the request into `import_rows (job, row_no, raw, status, error_code, target_id)` and the file is discarded. No object storage is needed for import.
- **Owners decide.** Each owner exposes `describeImportFields`, `validateRow` (returns errors and a duplicate verdict) and `createRow` (joins the batch's unit of work). DAT never writes an owner table (P1); this is the cross-module write that D106 adds to the exception list, in bounded batches with per-row error capture.
- **Idempotent and resumable.** Commit works in batches of rows; `(job, row_no)` is unique; a restart skips rows with a `target_id`.
- **Duplicates.** Default is skip and report. "Update existing" is **[OPEN]**; if allowed it only fills empty fields and never overwrites with blanks.
- **Provenance.** Created records carry the import job as their source so a whole import can be reviewed or archived by filter.
- **Import runs as the importing member** (B1), so ownership and visibility rules apply to every created record.
- **Hard limits** on file size, rows and columns, and rate limits per workspace are proposed in §13.

**Export** is a read through the same compiler as the list (so the workspace and visibility conditions apply, P5), with columns chosen from the descriptors the member may see, never "all columns".

- Needs its own permission, is audited with the filter and row count, is rate limited, and neutralizes spreadsheet formulas on output (cells beginning `=`, `+`, `-`, `@`, tab or carriage return are prefixed).
- Small exports stream directly. Larger ones run as a job that writes the file to the **Blob store** (B3) and notifies the member; the download is an authorized API call, **never a bearer link**, and the file expires.

### 6.3 Extensions inside existing modules

| Capability | Design |
|---|---|
| **CAP-034 Merge** (CUS orchestrates, B2 `merge` participants) | Survivor and loser chosen by a member; field-by-field resolution in the dialog. Each module that references a contact or company registers a participant that re-points its rows. The loser is archived with `merged_into_id` (tombstone and redirect), so links and the audit trail still resolve. Runs as a process manager (resumable, each participant idempotent). Whether and for how long a merge can be undone is **[OPEN]** (§13) |
| **CAP-043 Bulk reassignment** (TEN orchestrates, B2 `reassign` participants) | Moves a departing member's records and open tasks to another member within the actor's scope. Each owner implements `reassign(uow, actor, from, to, cursor)`. Progress, partial completion and resume are visible in a `reassignment_jobs` record |
| **CAP-042 Departments, custom roles, sharing** (TEN) | The most dangerous item in W1, because it changes the policy every list and search relies on. Design rule: `visibilityScope(actor)` returns a **scope description** consumed by the compiler and by `assertVisible`; sharing and departments extend that one description and nothing else. The **permission catalogue stays in code**; custom roles are data rows choosing from the catalogue. RLS stays tenant-level. It is scheduled **last in W1** and needs an independent security review before acceptance (§11). Share semantics (read or edit, who may share) are **[OPEN]** |
| **CAP-101 Lifecycle stages** (CUS) | An option set (§6.1) referenced by contacts and companies; no stored "customer" flag exists to migrate (domain model §10) |

## 7. Wave W2: communication

### 7.1 MOD-INT Integrations platform (CAP-050; API keys CAP-062 designed here, built in W3)

| Piece | Design |
|---|---|
| **Provider registry** | Code-level registry: provider code → descriptor (capabilities, allowed hosts, required scopes, rate-limit profile, `verified_on` and documentation link) → adapter. A provider cannot be registered without its verification note (the rule in the design program) |
| **Connection** | `workspace, provider, scope (PERSONAL by one member, or WORKSPACE), external_account_id, granted_scopes, status, last_health_at, last_error_code`. States: `ACTIVE`, `NEEDS_REAUTH`, `ERROR`, `SUSPENDED`, `REVOKED`; transitions recorded |
| **Credentials** | Sealed by B5. Token refresh is a single-flight job per connection (a lock prevents two refreshes racing). Disconnect and erasure call the provider's revoke where one exists; a failed revoke is logged and does not block erasure |
| **OAuth flow** | One-time `state` bound to member, workspace and session; PKCE where the provider supports it; exact redirect URI; minimal scopes shown to the member before consent; the callback is an authenticated request. Never an open redirect |
| **Webhook intake** | `POST /hooks/<provider>/<publicId>` through B6: raw body kept, signature verified by the provider's `WebhookVerifier` (constant time, replay window), written to the inbound ledger (B7), acknowledged, processed by a job. The public ID resolves the connection; the response is identical for unknown and invalid targets |
| **Outbound calls** | Only through B4. Adapters cannot import `fetch` |
| **Health** | Per-connection last success, last error, lag; surfaced to the connection's owner and to Admins; metrics per provider (extends M09 observability) |
| **API keys** | `prefix` (shown), random 256-bit secret stored as a hash, scopes, expiry, last used, revoked. Principal kind `INTEGRATION` with the key's scope as ceiling (B1). The public API is a **curated subset** of operations in its own contract bundle with a stability promise, not a window onto the internal API |

### 7.2 MOD-FIL Files (CAP-035)

- Metadata in FIL (`workspace, owner record reference, name, size, detected type, status, uploaded_by`); bytes in the Blob store (B3).
- Upload streams through the API with a size cap, checks content type by signature (not by the client's header or extension), allows only an allowlisted set of types, and enforces a per-workspace quota.
- **Scan states** `PENDING → CLEAN / INFECTED / FAILED`. Download only when `CLEAN`. The scanner is a port (`MalwareScanner`) so a local daemon, a sidecar or an outside service can be used. Sizing matters: a local scanner daemon typically needs more memory than a small server has (to be measured; D08 and D102 describe a single small host). **[OPEN]** (§13, question 5).
- Download is an authorized API call that rechecks visibility of the parent record through the owner's `assertVisible`, sends `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`, and is served from a separate origin if previews ever arrive. No public links.
- A purger deletes the workspace prefix (B2 `purge`), so erasure covers the objects.

### 7.3 MOD-NTF Notifications (CAP-036)

- A consumer of domain events (D28: each event now has a named consumer, so each is promoted from "candidate" to emitted). Fan-out on write to `notifications (membership, kind, subject ref, read_at)`.
- **Visibility is rechecked at read.** A notification never reveals a record the member can no longer see; the text is built from ids and rendered at read time.
- Delivery: Server-Sent Events carry "changed" signals with IDs only, and the client refetches; polling with a `since` cursor stays as the fallback behind the same endpoint (**D113**). Connection limits are set in this module's specification.
- Preferences per member and kind; email digests are not in W2.

### 7.4 MOD-COM Conversations (CAP-051 to 054)

```mermaid
flowchart LR
  P[Provider] -->|webhook or poll| IN[Inbound ledger B7]
  IN --> AD[Adapter: normalize]
  AD --> M{Match sender}
  M -->|known contact or lead| C[Conversation + message]
  M -->|unknown, shared inbox| Q[Unmatched queue]
  M -->|unknown, personal mailbox| X[Dropped, never stored]
  C --> R[Route to inbox, team or member]
  R --> U[Member replies]
  U --> O[Outbound: QUEUED → SENT → DELIVERED or FAILED]
  O -->|job, no transaction held| P
```

- **Channel-neutral model.** `communication_accounts` (on a connection), `inboxes`, `conversations` (a thread with status, assignee), append-only `messages` (direction, external id, normalized participants, sanitized body), `conversation_links` (to contact, lead or company; automatic or manual). A **capability descriptor** per channel (threads, HTML, attachments, delivery receipts, restrictions on free-form replies) lets the UI and rules adapt without email-shaped assumptions leaking in.
- **Privacy posture (decided, D113).** A personal mailbox syncs **matched-only**: a message is kept only if a participant is a known contact or lead address (or the member shares the thread by hand). Everything else is classified and discarded without being stored, so private mail never enters a shared CRM. Shared inboxes (for example a sales address) ingest everything and use the unmatched queue. The alternative, mirroring whole mailboxes, is a far larger privacy and storage commitment. **[OPEN]** (§13, question 3).
- **Matching** is exact normalized address (or phone) against active contacts and leads, by a system lookup that ignores visibility for a shared mailbox and sees only the owner's records for a personal one (D203); visibility applies on read. A domain match only **suggests** a company. Nothing is created silently. A lead from an unknown sender is created only when a member chooses "Create lead" on an unmatched conversation (D114).
- **Visibility** (decided, D113): a conversation is visible to the members of its inbox **or** to anyone who can see a linked record, through one conversation scope. A personal-mailbox conversation is visible through its linked records, not to the whole workspace. There are no private inboxes (D114).
- **Threading** by RFC headers with the provider's thread id as fallback. Body HTML is sanitized on write with an allowlist, external images are blocked by default, and rendering is in a sandboxed frame.
- **Sending** is a state machine on the message row. The job sends outside any transaction (BR-PLT-002), with an idempotency key; failures stay visible with a retry. Delivery states come from the provider, **not** from tracking pixels or link rewriting (consistent with CAP-021); open and click tracking is **[OPEN]** and not proposed.
- **Templates** (CAP-053): subject and body with merge fields from a closed list drawn from descriptors, escaped on output, no logic.
- **Reliability.** Cursor per account, push where offered plus polling fallback, periodic reconciliation, and visible connection health. History import depth is **[OPEN]**.
- **Timeline.** Messages stay separate from activities. ENG's timeline composes its feed from registered `timeline-source` participants (B2), and COM registers one, so ENG stays below COM.
- No provider behaviour is asserted in this document. Gmail, Outlook, other mail providers, WhatsApp and Messenger are each verified against official documentation, with links and dates, in session S7 before any adapter contract is written.

## 8. Wave W3: acquisition

### 8.1 MOD-ACQ (CAP-060 to 064) and CAP-065 in LEA

| Piece | Design |
|---|---|
| **Capture forms** | `public_id` (random), status, field list chosen from lead descriptors (including custom fields), consent text, success message, allowed origins, default source, spam settings. **Hosted page first** (our domain, embeddable in a frame or linked); a script snippet that injects code into customer websites is not proposed, because it is a new cross-site risk |
| **Spam defence** | Honeypot field, signed time-to-submit token issued with the form, per-address and per-form limits (B6), strict length limits, optional challenge through a `ChallengeVerifier` port. The provider is **[OPEN]** (§13, question 6) |
| **Submission path** | Public endpoint → inbound ledger (B7) → mapper → Leads' public create command as principal `INTEGRATION` → duplicate hints from Leads (never auto-merge) → routing (W4) → notification |
| **Webhook and API ingestion** | An ingestion endpoint per mapping, signed with a per-endpoint secret; payload mapped by a **declarative mapping**: `[{from: path, to: leadField, transforms: [...]}]`. Paths are plain dotted paths; transforms are a closed list (trim, lowercase, normalize phone, split name, map value, default). No expressions. The mapping is versioned and testable against a sample payload before activation |
| **Ad-platform sync** | Adapters through INT (B4, B5, B7). Typically a notification followed by a fetch by lead id, de-duplicated by the external lead id in the ledger, with a backfill job. Provider facts are verified in session S8 |
| **Attribution** | Immutable `lead_attributions` (source option, medium, campaign, landing URL, referrer, captured time) written at creation, plus simple `campaigns`. Analytics gains group-by-source and by-campaign reads. Sources are option-set keys (§6.1) |
| **Public API** | Built on INT's API keys (§7.1). Curated subset: leads, contacts, companies first. Cursor pagination, idempotency keys, per-key limits, audit as `INTEGRATION` |
| **Consent** | Forms and ingestion record the consent text version shown. Legal meaning depends on jurisdiction, which is open (W10) |

### 8.2 Lead scoring (CAP-065, in MOD-LEA)

- A versioned `scoring_model`: ordered rules of `{condition: filter tree, points, label}` and thresholds. Evaluation is B8, so the meaning of a condition is the one the list filter has.
- Stored on the lead as `score` and a `score_breakdown` (which rules fired), so the number is **explainable** in the UI.
- Recomputed on lead events; changing the model runs a cursor-based rescoring job per workspace. Scores are bounded and integers. Scoring never reads data the model's author could not see.

## 9. Wave W4: automation and selling

### 9.1 MOD-AUT Automation and routing (CAP-070, 071)

```mermaid
flowchart LR
  EV[Domain event via outbox] --> D[Dispatcher: rules for workspace + trigger]
  D --> RUN[Run row: unique per rule version + event]
  RUN --> C{Conditions via B8 on current state}
  C -->|no| SKIP[Run: SKIPPED]
  C -->|yes| ST[Steps one by one, each in its own unit of work]
  ST --> A[Action handler → owner public command as AUTOMATION principal]
  A -->|emits event, depth + 1| EV
```

- **Rule model.** `automation_rules` with immutable `automation_rule_versions` (`trigger`, `condition`, `actions[]`). Editing creates a version; runs in flight finish on theirs. Status `DRAFT`, `ACTIVE`, `PAUSED`, `DISABLED`.
- **Triggers** (closed): a named domain event, optionally with a "field changed" filter; or a **schedule** ("every day", "N days before or after a date field") that selects records in batches through the compiler.
- **Conditions** are a filter tree (P5, B8), evaluated against current state, which also meets the existing rule that consumers re-read state before acting. Events therefore carry only IDs and minimal change facts (for example the previous and new stage), as the event catalog requires.
- **Actions** are Strategy objects in a registry. Each declares an ID, a parameter schema, the permission it needs, the owner command it calls and how it derives its idempotency key (`run, step`). Initial catalogue (closed, to be confirmed in S10): create task, assign owner, add or remove tag, set an allowlisted field, create a note activity, notify a member. Stage moves and outbound email are **[OPEN]** because they are visible to customers or change reports.
- **Execution.** A run is a process manager: steps in order, each idempotent, a failed step stops the run and is visible; there are no automatic compensations (stated in the UI).
- **Runaway control.** Events carry `causationDepth` and `originRunId`. Refuse above a depth (proposed 3), a cooldown per rule and record, a per-workspace budget of runs per hour, and automatic pause of a rule that exceeds it, with a notification to Admins. **Dry run**: evaluate a rule against a chosen record and show the planned actions without effects.
- **Authority (D111).** A rule runs as principal `AUTOMATION` with a permission ceiling set by the **rule's author at creation**, who must be an Owner or Admin; actions beyond the ceiling are refused at run time; if the author is deactivated or loses the role, the rule pauses. Every effect is audited with the rule and run IDs.
- **Routing (CAP-070).** Ordered rules with a condition, a **strategy** (fixed member, round robin, least open leads, team pool), a target set and a fallback. Round-robin state is a row locked during assignment, so concurrent leads do not pick the same member. Eligible members must be active and within the rule author's scope. Because a lead should be **born assigned**, Leads defines an `assignment-policy` port (B2) which AUT registers; Leads calls it inside its own unit of work and still performs the assignment itself. No async gap, and Leads stays below AUT.

### 9.2 MOD-SOP Sales operations (CAP-090, 091, 094 in W4)

| Piece | Design |
|---|---|
| **Catalog** | `products` with a unique SKU per workspace, name, unit, exact-decimal price in the workspace currency, active and archive flags. Price lists and tax classes are **[OPEN]** |
| **Quote** | An aggregate with lines. Lines **snapshot** name, description and price when added, so later catalog edits never change a quote. Statuses `DRAFT → SENT → ACCEPTED / DECLINED / EXPIRED` with `SUPERSEDED` for revisions. A sent quote is immutable; a change makes a new version linked to the old. Linked to a deal (and a contact). Totals come from one domain service using exact decimals and one rounding rule; tax and numbering rules depend on the jurisdiction and are **[OPEN]** |
| **Document** | Rendered in the worker from a sanitized template to a PDF stored through B3. The rendering engine adds weight to the production image, so it is a named spike (S-B) |
| **Sharing** | Read-only share link: random token stored as a hash, expiry, revocation, view count, rate limited (B6). **Acceptance by the customer through the link is not proposed** (a new trust boundary); a member records acceptance. **[OPEN]** (§13) |
| **Targets (CAP-094)** | Amount per member or team per period for a closed metric list (won value, won count). Attainment is computed by Analytics reads of Sales data at view time, not stored |

## 10. Cross-cutting rules for every new module

| Area | Rule |
|---|---|
| **New trust boundaries** | Public form, webhook, ingestion endpoint, API key, share link, OAuth callback, file download. Each gets its own threat-model section before its specification is accepted, and B6 in front |
| **Tenancy** | Every table has `workspace_id`, RLS and composite foreign keys. Public lookups use context-keyed policies like the invitation lookup (D31), never a bypass role |
| **Audit** | Every state-changing command appends an audit entry with its principal kind. Secrets, tokens, raw payloads and message bodies never enter audit rows or events |
| **Events** | Payloads are IDs and minimal facts. New events are promoted only with a named consumer (D28) and a fixture per version |
| **Erasure** | Each module registers a purger for every table and every object prefix (B2). Provider connections are revoked on a best-effort basis. The purge order in Platform §10 is extended, not replaced |
| **Background work** | A queue per concern with concurrency limits (P10); jobs are idempotent and carry only IDs; no transaction is held across a network call (BR-PLT-002) |
| **Observability** | Per-provider and per-connection metrics, run history for automation and imports, correlation IDs through events (extends M09) |
| **Migrations** | Expand then contract; existing data never rewritten in a way an old version cannot read; each module's migration reviewed with its specification |
| **Testing** | Port contract suites run against a fake and every adapter; adapters are tested against a **fake provider server**, never a real account in CI; injection and abuse tests per public endpoint; resumability tests per process manager; simulation tests for automation |
| **Performance** | Budgets are set per module in its specification from measurements (P12). Numbers here are proposals, not commitments |

## 11. Specification program

Each session is one unit (design program working protocol): it writes the module specification, its acceptance criteria, the threat-model section, the OpenAPI plan (YAML is written at chore time), the roadmap and `implementation-plan.md` entries and the traceability rows, appends decisions and a review-log entry, and **stops for owner approval**. A spike is a time-boxed measurement whose result is recorded; it writes no product code (a throwaway benchmark script is not product code and is not committed unless the owner asks).

| Session | Output | Depends on | Spike or verification gate |
|---|---|---|---|
| **S1** | Platform extensions B1 to B8: specification, acceptance criteria, threat-model section. Participant registry kinds and Principal kinds applied to Tenancy and Audit as proposed changes | This document | S-D key management option (needs owner answer, question 4) |
| **S2** | MOD-CFG: option sets, custom fields, tags, views, lifecycle stages; LEA source change | S1 | **S-A** custom-value benchmark on 100,000 records; exit: p95 for the standard filter set within the M08 budget |
| **S3** | MOD-DAT: import, export | S1, S2 | — |
| **S4** | W1 extensions: CAP-034 merge, CAP-043 reassign; CAP-042 departments, roles, sharing (own session if large) | S1, S2 | Independent security review of CAP-042 |
| **S5** | MOD-INT: registry, connections, vault use, OAuth, webhook intake, API keys | S1 | Verification note format for providers |
| **S6** | MOD-FIL and MOD-NTF | S1, S5 | S-E scanner sizing on the target host |
| **S7** | MOD-COM: model, matching, privacy, sending, templates, first channel | S5, S6, S2 | **Official-documentation verification** of the first provider(s) (links and dates) |
| **S8** | MOD-ACQ, lead scoring, public API | S2, S5 | Verification of the first ad platform(s); challenge provider choice |
| **S9** | MOD-AUT: automation and routing | S2, S8 | Event promotion list approved |
| **S10** | MOD-SOP: catalog, quotes, targets | S6, S9 | S-B PDF engine; jurisdiction answer for numbering and tax |
| **S11** | Consistency review: contracts, FKs, events, workflows, glossary, traceability, threat model; revised roadmap and release plan | S1 to S10 | — |

**Order chosen by the owner (D117): lead capture first.** S1 → S5 → S8a (acquisition core) → S2 → S3 → S4 → S6 → S7 → S8b (forms, public API, scoring) → S9 → S10 → S11. The reasoning below describes the original dependency order, which still holds inside each step.

Order logic: S1 first because every other session consumes it; S2 before S3 and S8 because import and forms map to descriptors; S5 before S6, S7 and S8; S9 after S8 so that routing and automation can use real ingestion events; S10 last because quotes need files and, for tax, a jurisdiction. S3 and S5 are independent of each other and could run in either order.

## 12. Proposed changes to approved documents (not applied)

Per [change management](../governance/change-management.md#3-changing-an-approved-document), these wait for approval and are applied in dependency order.

| Document | Proposed change |
|---|---|
| [scope](../product/scope.md) | State the real-customer gate as M10, M11 and W1 to W4 (D104); record each wave's exit criteria once its specifications are accepted |
| [module registry](module-registry.md) | Add layers and the rows of §5; add the participant-registry kinds (B2) to the contract list; add the D106 exception to "only cross-module writes"; record `INTEGRATION` and `AUTOMATION` principals |
| [event catalog](event-catalog.md) | Promote candidate events with named consumers in S6, S8 and S9; add `actorKind` and `causationDepth` to the envelope |
| [threat model](threat-model.md) | New sections per module for the boundaries listed in §10 |
| [platform specification](../modules/platform/specification.md) | Sections for B1 to B8; extend the erasure order |
| [leads specification](../modules/leads/specification.md) | BR-LEA-012: fixed source list becomes an option set seeded with the same ten values (a behaviour change, so its own decision when S2 is accepted) |
| [post-MVP charters](../modules/post-mvp-charters.md) | Each charter points to its specification once accepted |
| [glossary](../product/glossary.md) | Option set, principal, participant, inbound ledger, connection, conversation |

## 13. Open questions for the owner

Each blocks the session named. Numbers marked "proposed" are starting points to confirm, not rules.

| # | Question | Recommendation | Blocks |
|---|---|---|---|
| 1 | Are waves released to real customers as they finish, or only after W4? | Build in order; decide at each wave's end. This document is neutral | S11 (release plan) |
| 2 | Which customer segments come first (D20)? It decides which messaging channel follows email and which fields matter. **Channel order answered (D113): email first**, messaging next, live chat last | Messaging channel by first segment (D24 G8) | S7 (messaging channel) |
| 3 | ~~Mailbox privacy~~ **Answered (D113): matched-only** for personal mailboxes; shared inboxes ingest everything | — | — |
| 4 | Where does the key-encryption key live (hosting, D08)? | **Answered (D115): environment-held key** behind the `SecretVault` port, with key versions; a key service later | — |
| 5 | Malware scanning: local daemon, an outside service, or no attachments in W2? Memory on the target host decides | Decide after S-E; do not ship attachments without scanning | S6 |
| 6 | Challenge provider for public forms, or honeypot and rate limits only at first | Honeypot, time token and limits first; add a challenge behind the port if abuse appears | S8 |
| 7 | Which jurisdiction(s) for quote numbering, tax display and consent wording (W10)? | Quotes without tax calculation until answered; consent text is the customer's, versioned by Folio | S8, S10 |
| 8 | May import update existing records? May a merge be undone, and for how long? | Import: skip only. Merge: undo within a short window using the move list | S3, S4 |
| 9 | Limits (proposed): import 10,000 rows and 5 MiB per file; 100 custom fields per entity; 50 saved views per member; 200 automation rules per workspace | Confirm or change | S2, S3, S9 |
| 10 | Is CAP-042 (departments, custom roles, sharing) required for the release, given its risk? | Keep in W1 as the last item, with an independent security review; drop to later if no first customer needs it | S4 |
| 11 | Automation catalogue: may rules move deal stages or send customer email? | Not in the first release of AUT | S9 |
| 12 | Customer acceptance through a quote link, or recorded by a member? | Recorded by a member | S10 |

## 14. Risks

| Risk | Why it matters | Mitigation |
|---|---|---|
| Scope: W1 to W4 is a large program with several XL items | A long wait with no customer feedback; a late discovery of a wrong assumption | One specification per session, each reviewed; spikes first; wave-end checkpoint (question 1) |
| Custom fields change the meaning of every list, report and import | Slow queries, surprising filters | Descriptors as the single boundary; spike S-A; type immutability |
| Provider facts are not verified | A design built on a wrong API assumption | No provider claim here; verification gate in S7 and S8 |
| Privacy of synced mail | Legal and trust damage | Matched-only default, sanitization, retention rules, visibility by linked record |
| Runaway automation | Customer-visible damage, load | Depth limit, cooldown, budgets, pause, dry run, closed action list |
| Single small server (D08, D102) | Scanner, PDF engine and more workers compete for memory | Sizing spikes S-B and S-E; bulkhead queues; honest minimum host size in the deployment guide |
| CAP-042 changes the visibility policy | A leak across members or teams | One scope description, independent security review, permission tests per operation and entity |
| Public attack surface grows from none to six boundaries | Spam, enumeration, SSRF, forged webhooks | B4, B6, B7, per-boundary threat sections and abuse tests |
| Reverse dependencies creep back (a lower module wanting to call a higher one) | Dependency loops | P8 registries; architecture check extended to the new layers |
