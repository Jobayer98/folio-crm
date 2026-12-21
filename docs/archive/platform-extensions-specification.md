# MOD-PLT platform extensions B1–B8: specification

> **Archived 2026-12-21 (D149).** Kept as a record. Do not plan or build from it: the [implementation plan](../implementation-plan.md) and the module specifications are current.

Status: **Accepted 2026-12-20 (D117) and applied. Historical record only: not authoritative.** Sections 12–19 now live in the [Platform specification](../modules/platform/specification.md#12-principal-kinds-b1-req-plt-020), the criteria in [Platform acceptance criteria](../modules/platform/acceptance-criteria.md#post-mvp-foundation-m12-d117), the threats in the [threat model](../architecture/threat-model.md#3f-threats-to-the-post-mvp-building-blocks) and the chores in the [roadmap](../implementation-plan.md#m12--post-mvp-foundation). Where this file and those differ, they win: this file keeps the proposal wording ("proposed" numbers and the open delegable list) that D117 settled.
Purpose: the eight shared building blocks that every post-MVP module reuses, specified once: who may act (B1), how lower modules involve higher ones (B2), where files go (B3), how Folio calls outside services (B4), how secrets are stored (B5), how public endpoints are guarded (B6), how inbound deliveries are made safe to receive twice (B7), and how one record is checked against a condition (B8).
Depends on: [post-MVP architecture](../architecture/post-mvp-architecture.md) §2–§4 and §10, [Platform specification](../modules/platform/specification.md) §1–§11, [Tenancy specification](../modules/tenancy/specification.md) (actor pipeline, permission matrix), [Audit specification](../modules/audit/specification.md), [event catalog](../architecture/event-catalog.md), [threat model](../architecture/threat-model.md), decisions D31, D104–D111, D115.
Authoritative for (once accepted): `REQ-PLT-020` to `REQ-PLT-027`, `BR-PLT-005` to `BR-PLT-014`, the principal, participant, blob, safe-HTTP, vault, public-guard, inbound-ledger and condition-engine contracts. Not for: any business rule. Which permissions an API key may hold, which providers exist and what an automation may do belong to S5, S8 and S9.

## In plain terms

Today only people (members) and a few named background jobs change data. After the MVP, integrations and automation rules will too, outside services will be called, secrets will be stored, and the internet will be able to post to Folio without signing in. This specification makes each of those safe once, in Platform, so later modules don't each invent their own version.

- **B1** gives every actor a kind (member, system, integration, automation) and a **permission ceiling**. An integration can never do more than the person who set it up could, and the audit log says exactly which integration or rule acted.
- **B2** lets a lower module ask higher modules to take part in an operation (erasure, merge, reassignment) without depending on them.
- **B3** stores files under one folder per workspace, so erasing a workspace removes its files too.
- **B4** is the only way Folio calls an outside address. It refuses internal addresses, so nobody can trick Folio into reaching its own database or the cloud's metadata service.
- **B5** encrypts tokens and webhook secrets with a key that is never in the database (D115).
- **B6** is a gate in front of every endpoint that accepts requests without a sign-in. It caps size, limits rate and gives the same answer whether a target exists or not.
- **B7** saves every inbound delivery before processing it, so a repeated delivery changes nothing.
- **B8** answers "does this record match this condition?" with the same filter compiler the lists use, so views, scoring and automation agree.

**Nothing is built before it is needed.** Each block is built in the chore before its first consumer (§M), so the program adds no unused code (AGENTS.md: no speculative abstractions).

## A. Overview

| | |
|---|---|
| Module | MOD-PLT, with changes in MOD-TEN (principal resolution, permission matrix) and MOD-AUD (actor kinds) |
| Release | Post-MVP. Each block ships with its first consumer: B1, B2, B8 with W1 (or with lead capture if moved first); B4, B5, B6, B7 with S5's first provider; B3 with the first export or attachment |
| In scope | Principal union and ceilings; participant registry; blob store port and local-disk adapter; safe HTTP client; secret vault with envelope encryption; public endpoint guard; inbound ledger; condition engine |
| Out of scope | Provider adapters, API keys and connections (S5); custom fields (S2); automation rules (S9); an S3-compatible blob adapter and a key service (wait on hosting, D08); malware scanning (S6) |
| Owned data (new) | `inbound_deliveries`. Columns added to `audit_logs` (owned by AUD) and `outbox_events`. No table for blobs or secrets: owners store sealed values and blob metadata in their own tables |
| New dependencies | None. Everything uses Node 22 built-ins (`node:crypto`, `node:https`, `node:dns`, `node:fs`) and the existing PostgreSQL, Redis and BullMQ |

## B. Requirements

| ID | Requirement | Block |
|---|---|---|
| REQ-PLT-020 | Every command runs as a principal of kind `MEMBER`, `SYSTEM`, `INTEGRATION` or `AUTOMATION`, with a workspace, an identifier and, for the last two, a permission ceiling and a visibility kind; audit entries and events record the kind and identifier (D105) | B1 |
| REQ-PLT-021 | A lower module defines a participant kind; higher modules register implementations at start-up; start-up fails when an expected participant is missing; the purger registration moves onto it (D106) | B2 |
| REQ-PLT-022 | A blob store port with workspace-prefixed keys, a local-disk adapter, and prefix deletion for erasure (D109) | B3 |
| REQ-PLT-023 | The only outbound HTTP path: HTTPS, hosts from code-declared descriptors, address checks after DNS with the connection pinned to the checked address, no cross-host redirects, timeouts, response caps, per-connection throttling and a per-provider circuit breaker (D110) | B4 |
| REQ-PLT-024 | A secret vault that seals and opens secrets with per-secret data keys wrapped by a versioned key-encryption key from the environment, bound to workspace and purpose, with rotation by re-wrapping (D110, D115) | B5 |
| REQ-PLT-025 | One guard for every unauthenticated or key-authenticated endpoint: rate limits before reading the body, body cap, raw-body capture, opaque target resolution, a uniform error shape that does not reveal whether a target exists, and no ambient authentication (D110) | B6 |
| REQ-PLT-026 | An inbound ledger: each delivery is stored with its source and external ID under a unique constraint, acknowledged, then processed by an outbox-driven job; a repeat changes nothing; unresolved deliveries are readable only by key (P4) | B7 |
| REQ-PLT-027 | A condition engine that evaluates a filter tree against one record or selects matching records in batches through the query compiler, with the principal's mandatory conditions outside the tree (D108) | B8 |

## E. Rules

| ID | Rule |
|---|---|
| BR-PLT-005 | A principal is never taken from a request body, header claim or queue payload. Members come from the session pipeline; integrations from a verified credential or a persisted row read under RLS; automation from a persisted rule version; system principals only from named jobs in code |
| BR-PLT-006 | A non-member principal's ceiling is a subset of the **delegable** permissions (§12) and of its creator's permissions at creation. It is rechecked inside every command's unit of work: a revoked, paused or deleted principal acts on nothing |
| BR-PLT-007 | Participant registration happens only during start-up; the registry is frozen before the first request or job. A duplicate participant name fails start-up |
| BR-PLT-008 | Blob keys are built only by Platform from a workspace ID, a kind from a closed list and a generated UUID. No caller-supplied text becomes part of a path |
| BR-PLT-009 | No code outside `apps/api/src/platform/safe-http.ts` opens an outbound HTTP connection. The email adapter (Platform §8) is the one listed exception: its host comes from deployment configuration, never from a user |
| BR-PLT-010 | Secrets are never logged, audited, placed in events, returned by an API, or stored unsealed. Opened plaintext lives only in the API and worker processes, for the duration of one call |
| BR-PLT-011 | A public endpoint never reads the session cookie, never sets one, and answers an unknown target, an inactive target and a failed signature with the same status and body |
| BR-PLT-012 | Every inbound delivery is committed to the ledger before it is acknowledged; no provider call and no business write happens in the receiving request |
| BR-PLT-013 | A condition is only ever a filter tree compiled by the query compiler. There is no second evaluator |
| BR-PLT-014 | A block is built in the chore before its first consumer, never ahead of it |

## 12. Principal kinds (B1, REQ-PLT-020)

**Contract** (shape; Tenancy owns it because it resolves actors today):

```ts
type Principal =
  | { kind: "MEMBER"; workspaceId: string; membershipId: string; userId: string; role: WorkspaceRole } // = today's ActorContext
  | { kind: "SYSTEM"; workspaceId: string; job: SystemJobName }
  | { kind: "INTEGRATION"; workspaceId: string; id: string; source: "CONNECTION" | "API_KEY"; ceiling: ReadonlySet<Permission>; visibility: "WORKSPACE" | "NONE"; label: string }
  | { kind: "AUTOMATION"; workspaceId: string; id: string; ruleVersionId: string; runId: string; ceiling: ReadonlySet<Permission>; visibility: "WORKSPACE" | "NONE"; label: string };
```

- **Expand, don't rewrite.** `ActorContext` stays as the `MEMBER` variant, so the existing call sites do not change. Only commands that a non-member may call (named in S5, S8 and S9; the first is Leads' create command) accept `Principal`. A function that accepts only `ActorContext` cannot be reached by an integration, and the type checker enforces it.
- **Authorization.** `can(principal, permission)`: `MEMBER` uses the role matrix, unchanged. `INTEGRATION` and `AUTOMATION`: allowed only when the permission is in the ceiling **and** is delegable. `SYSTEM` is never checked through `can`: system jobs call functions written for them, as today.
- **Delegable permissions (proposed, owner to confirm).** A new column in the Tenancy permission matrix. Proposed delegable: create, read and update of leads, contacts, companies, deals, activities and tasks, and lead assignment. Never delegable: workspace settings, members, roles, teams, invitations, erasure, audit reading, integration management, export and any future permission unless its specification says so. `[OPEN]` until the owner confirms the list.
- **Ceiling at creation.** The module that creates a non-member principal (INT for connections and keys, AUT for rules) sets its ceiling. It must be a subset of the creator's own permissions at that moment, and `visibility: "WORKSPACE"` may only be granted by a creator whose own visibility is workspace-wide (Owner or Admin). This is the rule D111 states for automation, applied to integrations too.
- **Visibility.** `visibilityScope(principal)` returns the existing scope description for members. For non-members it returns workspace-wide or none. `NONE` lets a principal create records and read nothing it did not create in the same command (enough for lead capture).
- **Owner of created records.** A non-member principal never owns a record. A command called by one must receive an explicit owner or leave the record unassigned; which applies is the owning specification's rule (lead-capture plan F3).
- **Resolution and recheck.** Tenancy defines a participant kind `principal-resolver` (B2). INT registers one for API keys and connections; AUT for rule versions. Each offers `resolve(tx, credentialOrRow)` and `reconfirm(tx, principal)`. Every command reconfirms the principal in its unit of work, as `reconfirmActor` does for members.
- **Audit (AUD change).** `audit_logs.actor_type` accepts `INTEGRATION` and `AUTOMATION`. New nullable columns `actor_id uuid` (the connection, key or rule ID; no foreign key, so an entry outlives its actor, as for `entity_id`) and `actor_label text` (at most 100 characters, a snapshot such as "Meta Lead Ads · Page Acme", never a secret). Checks: `actor_membership_id` set exactly for `MEMBER`; `actor_id` and `actor_label` set exactly for `INTEGRATION` and `AUTOMATION`. For automation, `request_id` carries the run ID as correlation. The `AuditActor` union gains the two kinds.
- **Events (envelope change).** `outbox_events` gains `actor_kind text not null` (backfilled: `MEMBER` where `actor_membership_id` is set, else `SYSTEM`), `actor_id uuid null`, `causation_depth smallint not null default 0` and `origin_run_id uuid null`. The envelope adds `actorKind`, `actorId`, `causationDepth` and `originRunId`. This is additive: consumers ignore fields they don't use, and no event version changes.
- **Rate limits.** Requests authenticated by an API key are limited per key, with the limit set in S5. The general per-user limit (Platform §5) is unchanged for members.

**Migration (expand only).** Add the nullable columns; backfill `actor_kind` in batches of 10,000 rows; then set it `NOT NULL`. Replace the `audit_logs_actor_type` and `audit_logs_actor` checks by adding the new ones `NOT VALID`, validating them (validation takes a `SHARE UPDATE EXCLUSIVE` lock and does not block writes), then dropping the old ones. Nothing is dropped or renamed. Rollback is a forward migration that stops writing the new kinds; old code ignores the new columns.

## 13. Participant registry (B2, REQ-PLT-021)

```ts
// Defined by the lower module; Platform provides only the mechanism.
const MergeParticipants = defineKind<MergeParticipant>("merge", { owner: "customers" });
// Registered by higher modules at start-up.
registry.register(MergeParticipants, { name: "sales.deal-contacts", impl });
registry.expect(MergeParticipants, ["sales.deal-contacts", "engagement.activities", /* … */]); // start-up check
```

- Kinds proposed now: `purge` (PLT; the existing `Purges` and erasure purgers move onto it), `principal-resolver` (TEN), `merge` (CUS), `reassign` (TEN), `import` (DAT), `timeline-source` (ENG), `assignment-policy` (LEA), `sealed-secret-holder` (PLT, §16). Each kind's interface is specified in the session of the module that owns it; S1 specifies only the mechanism.
- **Ordering.** A participant may declare `after: [names]`. The registry sorts topologically at start-up and refuses cycles. Erasure's purge order (Platform §10) is expressed this way, not as a hand-written list.
- **Transactions.** Participants of `merge`, `reassign` and `import` join the caller's unit of work and work in bounded batches. Each such kind is added to the module registry's list of sanctioned cross-module writes, with its failure behaviour, when its session is accepted (D106). Participants never open their own transaction and never make network calls.
- **Frozen.** `register` after start-up throws (BR-PLT-007). `expect` lists come from the owning module's `public.ts`, so a missing participant fails start-up instead of silently skipping a module's data.

## 14. Blob store (B3, REQ-PLT-022)

```ts
interface BlobStore {
  put(key: BlobKey, body: Readable, opts: { contentType: string; maxBytes: number }): Promise<{ bytes: number; sha256: string }>;
  getStream(key: BlobKey): Promise<Readable>; // throws BlobNotFound
  delete(key: BlobKey): Promise<void>;          // idempotent
  deletePrefix(workspaceId: string): Promise<number>; // erasure only
}
blobKey(workspaceId, kind: "export" | "attachment" | "document", id = randomUUID()): BlobKey; // workspaces/<id>/<kind>/<uuid>
```

- **Local-disk adapter.** Root from `BLOB_DIR` (validated at start-up: absolute, exists, writable, not inside the repository or the web root). Writes go to a temporary file in the same directory, are fsynced, then renamed, so a reader never sees half a file. Size is counted while streaming, and `put` aborts and deletes the file past `maxBytes`. Paths are resolved and must stay under the root (BR-PLT-008). Files are created with mode `0600`; symbolic links are not followed.
- **Metadata belongs to the owner.** The owner (DAT exports, FIL attachments, SOP documents) inserts its metadata row with status `PENDING` in a transaction, then calls `put` outside it, then marks the row `READY`. A daily owner sweep deletes `PENDING` rows older than one day and their blobs, so a crash leaves no permanent orphan.
- **Erasure.** A `purge` participant deletes the prefix `workspaces/<id>/` after the database purgers that reference blobs.
- **Backups and encryption.** `BLOB_DIR` joins the backup scope in the deployment guide. Encryption at rest relies on the volume. Whether files also need application-level encryption is `[OPEN]` and depends on hosting (D08).
- **S3-compatible adapter.** Same port. Its provider is `[OPEN]` (D08). It needs no schema change.

## 15. Safe HTTP client (B4, REQ-PLT-023)

```ts
interface ProviderEndpoint { provider: string; allowedHosts: readonly string[]; maxResponseBytes?: number; timeoutMs?: number; followSameHostRedirects?: boolean; }
safeHttp.request(endpoint, { connectionId?, method, url, headers?, body? }): Promise<{ status; headers; body: Buffer }>;
```

| Check | Behaviour |
|---|---|
| Scheme and host | `https:` only. The host must equal an entry in `allowedHosts`, which is declared in code. A leading `*.` matches exactly one subdomain level. Never a host from user input (BR-PLT-009) |
| Address | Resolve every A and AAAA record. Refuse if **any** is in a denied range: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `224.0.0.0/4`, `240.0.0.0/4`, `::/128`, `::1/128`, `fc00::/7`, `fe80::/10`, `ff00::/8`, and IPv4-mapped or NAT64 (`64:ff9b::/96`) forms of the IPv4 ranges |
| Pinning | Connect to the checked address, with TLS SNI and `Host` set to the hostname, through `node:https` with a custom `lookup`. A DNS answer that changes between check and connect cannot redirect the request (no rebinding) |
| Redirects | Not followed. If `followSameHostRedirects` is set: at most 3, same scheme and host, each re-checked |
| Proxies | Environment proxy variables are ignored. A central egress proxy is `[OPEN]` (hosting, D08) |
| Limits (proposed) | Connect timeout 5 s; total timeout 15 s by default, 30 s maximum; response cap 1 MiB by default, 25 MiB maximum per endpoint. Exceeding a cap aborts with `RESPONSE_TOO_LARGE` |
| Headers | Callers set only their own headers. Incoming request headers are never forwarded. `User-Agent: Folio`. Hop-by-hop headers are stripped |
| Throttle | Token bucket per `(provider, connectionId)` in Redis. A `429` or `503` with `Retry-After` pauses that connection until the time given (capped at 1 hour) |
| Circuit breaker (proposed) | Per provider: open after 10 failures (timeouts, connection errors, 5xx) within 60 s; refuse calls for 30 s; then let one trial call through. State is in Redis, shared by every process |
| Logging and metrics | Provider, method, host, status, duration and a path with IDs replaced by `:id`. Never query strings, bodies or authorization headers |

Errors are typed (`HOST_NOT_ALLOWED`, `ADDRESS_DENIED`, `TIMEOUT`, `RESPONSE_TOO_LARGE`, `CIRCUIT_OPEN`, `THROTTLED`, `UPSTREAM_ERROR`), so adapters map them without parsing messages. `CIRCUIT_OPEN` and `THROTTLED` delay the job without counting an attempt. A call never runs inside a unit of work (BR-PLT-002).

**Enforcement.** The architecture check forbids `fetch`, `node:http`, `node:https`, `node:net`, `node:tls` and HTTP client packages everywhere except `platform/safe-http.ts` and the email adapter.

## 16. Secret vault (B5, REQ-PLT-024)

```ts
interface SealedSecret { keyVersion: number; wrappedKey: Buffer; nonce: Buffer; ciphertext: Buffer; } // stored by the owner, e.g. bytea columns
vault.seal({ workspaceId, purpose, recordId }, plaintext: Buffer): SealedSecret;
vault.open({ workspaceId, purpose, recordId }, sealed: SealedSecret): Buffer; // only in API and worker
vault.rewrap(binding, sealed): SealedSecret; // new key version, same plaintext
```

- **Algorithm.** AES-256-GCM from `node:crypto`. A fresh random 32-byte data key per secret encrypts the plaintext with a 12-byte random nonce. The data key is encrypted by the key-encryption key (also AES-256-GCM). The plaintext's associated data is `workspaceId | purpose | recordId`; the wrapped key's is the same plus `keyVersion`. A sealed value copied to another workspace, record or purpose fails to open, and rotation can re-wrap the data key without touching the ciphertext. The owner generates the record ID before sealing.
- **Key-encryption keys (D115).** `SECRET_KEYS` holds one or more `version:base64` entries (each 32 bytes); `SECRET_KEY_CURRENT` names the version used to seal. Validated by `packages/config` at start-up; production refuses to start without them. They are redacted from every log and error, and never stored in the database or in the database's backup location.
- **Rotation.** Add a new version and make it current, then the job `platform.secrets-rewrap` asks every `sealed-secret-holder` participant (B2) to re-wrap rows below the current version, in batches of 500, each in its own transaction. Only the data key is re-wrapped; the ciphertext stays. The job reports how many rows still use each old version. An old key is removed from the environment only when its count is zero.
- **Handling.** `open` returns a `Buffer`; callers use it within one call and overwrite it afterwards (best effort in JavaScript). Purposes are a closed list declared in code by each owner (for example `integration.oauth-token`, `integration.webhook-secret`).
- **Accepted risk (D115).** Anyone holding both the environment and a database copy can open secrets.

## 17. Public endpoint guard (B6, REQ-PLT-025)

```ts
@PublicEndpoint({ name: "hooks.inbound", maxBodyBytes: 256 * 1024, rawBody: true,
  limits: [{ by: "address", max: 120, windowSeconds: 60 }, { by: "target", max: 600, windowSeconds: 60 }],
  origins: "none" /* or "per-target" for browser forms */ })
```

Pipeline, in order:

1. **Address limit**, before any body is read. Fail closed (503 if Redis is down).
2. **Body.** Streamed with a hard cap: past `maxBodyBytes`, 413 `PAYLOAD_TOO_LARGE` and the connection is closed. The raw bytes are kept for signature checks, and the global JSON parser is disabled on these routes. Content type must be on the endpoint's list.
3. **Target.** Public IDs are 128-bit random values in base64url, separate from internal IDs and rotatable by the owner module. Lookup runs in a transaction that sets only `app.public_target_hash` (SHA-256 of the ID), which owner tables use in a context-keyed policy (as D31 does for invitations). Unknown, inactive and failed-signature targets all get **404 `NOT_FOUND`** with the same body (BR-PLT-011).
4. **Target limit**, keyed by target.
5. **Verification** by the owner module's verifier (constant-time comparison, replay window), then the handler, which writes to the ledger (B7).

- **No ambient authority.** These routes ignore cookies and never set them, so CSRF does not apply. CORS is off unless `origins: "per-target"`, which allows only the target's configured origins.
- **Errors.** The standard envelope with the request ID. No workspace, record, provider or stack detail.
- **Routing.** Public routes live under `/hooks/` and `/public/`. Caddy applies its own body-size ceiling to those prefixes as a second layer.
- **Limits** above are proposals. Each consuming specification sets its own within B6's maximum body size of 1 MiB.

## 18. Inbound ledger (B7, REQ-PLT-026)

**Table `inbound_deliveries`** (Platform-owned):

| Column | Type | Rules |
|---|---|---|
| `id` | uuid PK | |
| `workspace_id` | uuid null | Null only while unresolved (per-app intake, lead-capture plan F1). Composite FK to `workspaces` when set |
| `source` | text | From a closed list registered in code, e.g. `hook.custom`, `hook.meta`, `form`, `sync.gmail`. At most 50 characters |
| `target_id` | uuid null | The owner's endpoint or connection row, once known. No foreign key (it is in a higher module) |
| `external_id` | text | The provider's delivery or object ID, 1–200 characters. For sources without one, SHA-256 of the raw body |
| `status` | text | `RECEIVED`, `PROCESSED`, `REJECTED`, `FAILED` |
| `error_code` | text null | Set for `REJECTED` and `FAILED`, from the owner's closed list |
| `payload` | bytea null | The raw body, at most 256 KiB. Set to null when its retention ends |
| `payload_expires_at` | timestamptz | `received_at` plus the source's retention, which is `[OPEN]` (W10; recommendation 7 days) |
| `received_at`, `processed_at` | timestamptz | |
| `attempts` | smallint | Processing attempts, for monitoring |

- **Uniqueness.** `UNIQUE (workspace_id, source, external_id) WHERE workspace_id IS NOT NULL` and `UNIQUE (source, external_id) WHERE workspace_id IS NULL`. Insert uses `ON CONFLICT DO NOTHING`; a conflict acknowledges and queues nothing. Per-app sources rely on provider IDs being unique per provider (to be confirmed for each provider in its verification note).
- **Receive.** When the target was resolved by B6, the transaction sets `app.workspace_id` from the target row read under its policy (a verified source, BR-PLT-003); otherwise it sets `app.system_job = 'inbound-intake'`. In one short transaction: insert the row and add the outbox event `platform.inbound-received.v1` with `{deliveryId, source}`, then commit, then acknowledge. If the database is unavailable, answer 503 so the sender retries (BR-PLT-012).
- **Process.** The source's owner registers the handler for its sources. It runs as an ordinary outbox consumer (Platform §7) and sets the status in the same transaction as its effect. Provider fetches happen before that transaction, never inside it. After the retries are exhausted, the row is `FAILED` alongside the existing `event_handler_failures` row; replay re-queues it and never edits it.
- **Resolve.** An unresolved row is processed through the global-event path (Platform §7, `app.event_id`). A new transaction setting `app.inbound_delivery_id` may read that one row and set its `workspace_id` once; after that, ordinary workspace RLS applies.
- **RLS.** Resolved rows: `workspace_id = app.workspace_id`. Unresolved rows: INSERT only with `app.system_job = 'inbound-intake'`, and SELECT or UPDATE only of the row whose ID equals `app.inbound_delivery_id`. Neither setting is combined with another. Metrics read counts only, through the relay role.
- **Retention.** The daily purge (Platform §9) nulls expired payloads and deletes rows 30 days after `received_at` (proposed, the same as the outbox). Erasure deletes the workspace's rows. Unresolved rows older than 30 days are deleted by age.
- **Indexes.** The two unique indexes; `(status, received_at)` for monitoring; `(payload_expires_at) WHERE payload IS NOT NULL` for the purge.

## 19. Condition engine (B8, REQ-PLT-027)

```ts
conditions.matches(uow, principal, descriptors, recordId, filter): Promise<boolean>; // compiles: (filter) AND mandatory AND id = $1, LIMIT 1
conditions.select(uow, principal, descriptors, filter, cursor, limit ≤ 500): Promise<{ ids: string[]; next?: Cursor }>;
```

- A thin wrapper over the query compiler (Platform §11). It adds no operator and no evaluation of its own (BR-PLT-013).
- Mandatory conditions come from `visibilityScope(principal)` (B1): a rule sees only what its ceiling's visibility allows.
- **Stored conditions are revalidated at use**, because a field may have been archived or a permission removed since. An invalid tree raises `CONDITION_INVALID` with the failing path. The caller decides what that means: a view shows "needs attention", a rule pauses (S2, S9).
- Runs inside the caller's unit of work. The cost is one indexed query per evaluation, measured in S9 (D108).

## G. API

No business operations. Shared contracts added to `docs/openapi/shared/` when first used: errors `PAYLOAD_TOO_LARGE` (413) and the uniform public `NOT_FOUND` (404); the existing `RATE_LIMITED` (429) and `UNAVAILABLE` (503). Breaking-change assessment: none. Existing operations and envelopes are unchanged; event-envelope and audit-row changes are additive.

## H. Contracts

`Principal`, `can(principal, permission)`, `visibilityScope(principal)`, `principal-resolver` kind (TEN); `AuditActor` with four kinds (AUD); `defineKind`, `registry.register`, `registry.expect`, `registry.list` (PLT); `BlobStore`, `blobKey`; `safeHttp.request`, `ProviderEndpoint`; `vault.seal`, `vault.open`, `vault.rewrap`, `sealed-secret-holder` kind; `@PublicEndpoint`; `inbound.receive`, `inbound.registerSource`; `conditions.matches`, `conditions.select`.

## I. Security (threat-model section 3f, to be added)

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-65 | E | An integration or rule acts beyond what its creator could do | Ceiling ⊆ delegable ∩ creator's permissions; recheck in every unit of work; member-only functions unreachable by type | AC-PLT-035, AC-PLT-036 | Low; depends on the delegable list |
| TM-66 | R | Changes by integrations are indistinguishable from people's | Actor kind, ID and label on every audit entry and event | AC-PLT-037 | Low |
| TM-67 | S | A principal is forged through a header, body or job payload | Principals only from verified credentials or rows read under RLS (BR-PLT-005) | AC-PLT-035 | Low |
| TM-68 | I | SSRF to internal services or the cloud metadata endpoint | Code-declared hosts; address checks on every answer; pinned connection; no redirects; proxies ignored | AC-PLT-041, AC-PLT-042 | Low |
| TM-69 | D | A slow or failing provider exhausts workers | Timeouts, response caps, circuit breaker, per-provider queues (P10) | AC-PLT-043 | Low |
| TM-70 | I | A database copy or backup reveals provider tokens | Envelope encryption; key only in the environment; binding in associated data | AC-PLT-044, AC-PLT-045 | Medium: environment and database together still reveal secrets (D115, accepted) |
| TM-71 | T | A sealed secret is moved to another workspace or record to be opened there | Associated data binds workspace, purpose, record and key version | AC-PLT-045 | Low |
| TM-72 | I | Public endpoints reveal which workspaces or targets exist | Random public IDs; identical 404 for unknown, inactive and bad-signature targets | AC-PLT-047 | Low |
| TM-73 | D | Floods or oversized bodies on public endpoints | Address limit before reading; streamed body cap; target limit; Caddy ceiling; fail closed | AC-PLT-046 | Medium until real traffic is measured |
| TM-74 | T | A forged or replayed webhook creates data | Owner verifier with constant-time comparison and replay window; ledger uniqueness | AC-PLT-048, AC-PLT-049 | Low |
| TM-75 | I | An unresolved ledger row is read across tenants | Context-keyed policy on one delivery ID; no bypass role | AC-PLT-050 | Low |
| TM-76 | T | A blob path escapes its workspace prefix | Platform-built keys only; resolved-path check; no symlinks | AC-PLT-039 | Low |
| TM-77 | I | Erasure leaves files behind | Prefix purge participant; verification counts files too | AC-PLT-040 | Low |
| TM-78 | E | A late registration or a missing participant skips a module's data | Registry frozen after start-up; `expect` fails start-up | AC-PLT-038 | Low |
| TM-79 | I | A stored condition leaks records after a permission change | Mandatory scope from the principal at evaluation time; revalidation | AC-PLT-051 | Low |

New trust boundaries for threat-model §1: **TB-P** public endpoints (anonymous internet to API through B6) and **TB-O** outbound provider calls (worker and API to the internet through B4).

## K. Non-functional (proposed, measured before acceptance of the consuming chore)

| Item | Target |
|---|---|
| Ledger receive (insert and outbox, commit) | p95 under 20 ms on the target host, excluding verification |
| `vault.open` | Under 1 ms per call |
| `conditions.matches` | One indexed query; budget set in S9 |
| Safe HTTP overhead (DNS and address checks) | Under 10 ms p95 beyond the provider's own time |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-PLT-013 | Integration | Principals: ceilings, delegable list, recheck after revoke or pause, member-only functions unreachable, resolver registration; audit and event fields; migration backfill |
| TC-PLT-014 | Integration | Participant registry: ordering, cycles, duplicates, frozen after start-up, missing expected participant fails start-up; purges moved without behaviour change |
| TC-PLT-015 | Integration | Blob store: atomic write, size abort, path containment, symlink refusal, prefix delete, orphan sweep |
| TC-PLT-016 | Integration with a fake upstream | Safe HTTP: denied ranges (IPv4, IPv6, mapped, NAT64), DNS answer with mixed addresses, rebinding between check and connect, redirects, timeouts, caps, throttle, breaker |
| TC-PLT-017 | Unit and integration | Vault: round trip, wrong workspace, purpose, record or version fails, rotation re-wrap with resume, start-up refusal without keys, redaction |
| TC-PLT-018 | Integration | Public guard: limits before body, 413 streaming, identical 404s, no cookies read or set, CORS per target, fail closed |
| TC-PLT-019 | Integration | Inbound ledger: duplicate delivery, concurrent duplicates, 503 when the database is down, unresolved-row policy, resolve once, replay, payload expiry, erasure |
| TC-PLT-020 | Integration | Condition engine: same answer as the list filter for the same tree, visibility per principal, revalidation errors |

## D. Acceptance criteria

| ID | Criterion | REQ | Test |
|---|---|---|---|
| AC-PLT-035 | An integration principal whose ceiling lacks a permission, or whose connection or key was revoked in the same second, is refused inside the unit of work; a principal supplied in a header, body or job payload is ignored | 020 | TC-PLT-013 |
| AC-PLT-036 | A ceiling containing a non-delegable permission, or one the creator does not hold, cannot be created | 020 | TC-PLT-013 |
| AC-PLT-037 | Audit entries and events from integrations and rules carry kind, ID and label; existing rows are backfilled as `MEMBER` or `SYSTEM` | 020 | TC-PLT-013 |
| AC-PLT-038 | Start-up fails on a duplicate participant, a cycle, or a missing expected participant; registration after start-up throws | 021 | TC-PLT-014 |
| AC-PLT-039 | No blob key or path can leave `workspaces/<id>/` of the calling workspace; a write past its cap leaves no file | 022 | TC-PLT-015 |
| AC-PLT-040 | Erasing a workspace removes its blob prefix, and verification fails if any file remains | 022 | TC-PLT-015 |
| AC-PLT-041 | A request to a host not in the descriptor, or resolving to any denied address, is refused before connecting | 023 | TC-PLT-016 |
| AC-PLT-042 | A DNS answer that changes after the check cannot redirect the connection; redirects to another host are not followed | 023 | TC-PLT-016 |
| AC-PLT-043 | A stalled provider trips its breaker, and reminder and sign-in latency stay within their M08 budgets | 023 | TC-PLT-016 |
| AC-PLT-044 | Sealed secrets in the database cannot be opened without `SECRET_KEYS`; production refuses to start without them; no secret appears in logs, audit, events or API responses | 024 | TC-PLT-017 |
| AC-PLT-045 | A sealed value opened with a different workspace, purpose, record or key version fails; rotation re-wraps every row and resumes after interruption | 024 | TC-PLT-017 |
| AC-PLT-046 | Oversized bodies are cut off at the cap with 413, and address limits apply before the body is read | 025 | TC-PLT-018 |
| AC-PLT-047 | Unknown, inactive and wrongly signed targets get byte-identical responses; public routes never read or set cookies | 025 | TC-PLT-018 |
| AC-PLT-048 | The same delivery received twice, including concurrently, produces one ledger row and one processing | 026 | TC-PLT-019 |
| AC-PLT-049 | A delivery is acknowledged only after commit; with the database down the sender receives 503 | 026 | TC-PLT-019 |
| AC-PLT-050 | An unresolved delivery is readable only through its own ID setting, and once resolved only by its workspace | 026 | TC-PLT-019 |
| AC-PLT-051 | `matches` agrees with the list filter for the same tree and principal, and refuses a tree that no longer validates | 027 | TC-PLT-020 |

## M. Plan (proposed chores, milestone M12 "Post-MVP foundation")

Each chore runs just before its first consumer (BR-PLT-014). Order assumes the lead-capture slice goes first (post-MVP plan Q1); otherwise M12-C01, C02, C07 and C06 run before W1, and the rest before S5's build.

| Chore | Scope | Criteria | First consumer |
|---|---|---|---|
| M12-C01 | B1 principals: Tenancy `Principal`, delegable column, resolver kind; Audit kinds and columns; outbox envelope columns | AC-PLT-035–037 | Lead capture or W1 import |
| M12-C02 | B2 participant registry; move purges and erasure purgers onto it | AC-PLT-038 | B1 resolvers; W1 merge and reassign |
| M12-C03 | B6 public guard and B7 inbound ledger | AC-PLT-046–050 | Custom webhook (lead-capture phase 2) |
| M12-C04 | B5 secret vault and rotation job | AC-PLT-044, 045 | First connection (S5) |
| M12-C05 | B4 safe HTTP client and architecture-check rule | AC-PLT-041–043 | First provider adapter |
| M12-C06 | B3 blob store, local-disk adapter, erasure participant | AC-PLT-039, 040 | First large export (S3) |
| M12-C07 | B8 condition engine | AC-PLT-051 | Saved views (S2) |

## N. Readiness and changes to apply on acceptance

Open before acceptance:

- [ ] Owner confirms the delegable permission list (§12)
- [ ] Owner accepts the proposed numbers (timeouts, caps, breaker, limits, 30-day ledger rows), or changes them
- [ ] Inbound payload retention (W10; recommendation 7 days)
- [ ] D106 to D110 move from Proposed to Accepted with this specification

Not blocking, waiting on hosting (D08): S3-compatible adapter, central egress proxy, application-level blob encryption, key service.

Changes applied on acceptance (change management §3), in this order:

| Document | Change |
|---|---|
| [Platform specification](../modules/platform/specification.md) | §12–§19, REQ-PLT-020–027, BR-PLT-005–014, TC-PLT-013–020, section A owned data, §6 roles, §7 (`outbox_events.workspace_id` may also be null for `platform.inbound-received.v1` of an unresolved delivery), §9 purge table (ledger), §10 order expressed through B2 |
| [Platform acceptance criteria](../modules/platform/acceptance-criteria.md) | AC-PLT-035–051 |
| [Tenancy specification](../modules/tenancy/specification.md) | `Principal`, `can` for non-members, delegable column in the section I matrix, `principal-resolver` kind |
| [Audit specification](../modules/audit/specification.md) | Actor kinds, `actor_id`, `actor_label`, checks, `append` signature |
| [Event catalog](../architecture/event-catalog.md) | Envelope fields `actorKind`, `actorId`, `causationDepth`, `originRunId` |
| [Threat model](../architecture/threat-model.md) | Boundaries TB-P and TB-O; section 3f (TM-65–79) |
| [Module registry](../architecture/module-registry.md) | Participant kinds in the contract list; B2's rule for sanctioned cross-module writes |
| [Database design](../database-design.md) | `inbound_deliveries` ownership; new columns |
| [Deployment](../architecture/deployment.md) | `SECRET_KEYS`, `SECRET_KEY_CURRENT`, `BLOB_DIR`; blob directory in backup scope; keys kept away from the database backup location |
| [Roadmap](../implementation-plan.md) and [traceability matrix](../planning/traceability-matrix.md) | Milestone M12 chores and rows for REQ-PLT-020–027 |
| [Post-MVP architecture](../architecture/post-mvp-architecture.md) | §4 points to this specification; P2 enforcement reads "only `safe-http.ts`" |
