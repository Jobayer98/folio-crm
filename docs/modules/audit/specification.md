# MOD-AUD Audit: specification

Status: Approved 2026-12-04 (D32). Actor kinds `INTEGRATION` and `AUTOMATION`, `actor_id` and `actor_label` added 2026-12-20 by D117 (Platform §12), built in M12-C01.
Purpose: what Audit records, how other modules write to it, and who may read it.
Depends on: [module index](../README.md), [domain model](../../architecture/domain-model.md) (BR-AUD-001), [module registry](../../architecture/module-registry.md) (row 5, D27 leaf rule), [requirements](../../requirements.md) R14, [security](../../security.md#data-and-operations), decisions D25, D27, D30.
Authoritative for: `REQ-AUD-*`, `BR-AUD-*`, the audit entry format and the `append` contract. Acceptance criteria: [acceptance-criteria.md](acceptance-criteria.md).

## In plain terms

Audit is the workspace's tamper-resistant record of who changed what, and when. Every module writes an entry in the same step as the change, so a change can't happen without its entry. Owners and Admins can read the log. It never holds passwords, links or long free text, and nobody can edit or delete an entry, except that erasing a whole workspace erases its log too.

## A. Overview

| | |
|---|---|
| Module | MOD-AUD, `apps/api/src/audit`, schema `packages/database/src/schema/audit.ts` |
| Release | MVP. Storage and `append` in M03-C03; list API and UI in M09-C01 (R14) |
| Actors | Every module (writers), Owner and Admin (readers), Platform erasure runner (purge) |
| In scope | Append, validation of entry shape and size, listing with filters, append-only enforcement |
| Out of scope | Audit export, retention policies, legal hold, tamper-evident hash chains (CAP-123, Advanced); operator-level audit (CAP-037); display names of audited records (each owner shows its own) |
| Depends on | Nothing but Platform's unit of work and the actor-context type (D27 leaf rule) |
| Owned data | `audit_logs` |

## B. Functional requirements

| ID | Parent | Requirement | Release |
|---|---|---|---|
| REQ-AUD-001 | R14 | `append` writes one entry in the caller's transaction; if the write fails, the caller's change rolls back | M03-C03 |
| REQ-AUD-002 | R14 | Entries record actor, action, target record, time, request ID and a redacted change set | M03-C03 |
| REQ-AUD-003 | R14 | Entries cannot be updated or deleted by the application; only the erasure role can delete, and only a whole workspace (D25) | M03-C03 |
| REQ-AUD-004 | R14 | Owner and Admin list entries newest first with cursor paging, filtered by record, actor and date range (*settled by this specification, D32*: filters beyond paging) | M09-C01 |
| REQ-AUD-005 | R14 | System actions (jobs, erasure requests) are recorded with a system actor | M03-C03 |

## C. User stories

| ID | Story | REQs |
|---|---|---|
| US-AUD-001 | As an Owner, I want to see who changed a deal's amount and when, so that I can resolve disputes | 002, 004 |
| US-AUD-002 | As an Admin, I want to review role changes and deactivations, so that I can spot misuse of access | 002, 004 |
| US-AUD-003 | As an engineer adding a module, I want one way to record changes, so that audit coverage is consistent | 001 |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-AUD-001 to AC-AUD-012.

## E. Business rules

| ID | Rule |
|---|---|
| BR-AUD-001 | Append-only, redacted, written in the same transaction as the change (domain model) |
| BR-AUD-002 | Each writing module declares, in its own specification, which actions it audits and which fields may appear in the change set (an allowlist). Audit does not decide what to record |
| BR-AUD-003 | A change set holds old and new values only for structured fields (identifiers, names, email addresses, phone numbers, statuses, roles, stages, owners, amounts, dates). Free text such as notes and descriptions is recorded as changed without its value. Secrets, hashes and tokens never appear (*settled by this specification, D32*) |
| BR-AUD-004 | As a safety net, Audit rejects any change-set key containing `password`, `token`, `secret` or `hash`, and any entry whose change set exceeds 8 KiB serialized (*settled by this specification, D32*) |
| BR-AUD-005 | Action names have the form `<record>.<verb>` in lowercase with hyphens, for example `membership.role-changed` |
| BR-AUD-006 | Entries are kept for the life of the workspace and erased with it (domain model §8). Personal data inside them is therefore erased only with the workspace |

## F. Database design

| Column | Type | Null | Constraints |
|---|---|---|---|
| `id` | uuid | no | PK; unique `(workspace_id, id)` |
| `workspace_id` | uuid | no | FK `workspaces(id)`; RLS key |
| `occurred_at` | timestamptz | no | Default `statement_timestamp()` |
| `actor_type` | text | no | `MEMBER`, `SYSTEM`, `INTEGRATION` or `AUTOMATION` (the last two from M12) |
| `actor_membership_id` | uuid | yes | Set exactly when `actor_type = 'MEMBER'`; composite FK `(workspace_id, actor_membership_id)` to memberships |
| `actor_id` | uuid | yes | Set exactly for `INTEGRATION` and `AUTOMATION`: the connection, key or rule. No foreign key, so the entry outlives its actor |
| `actor_label` | text | yes | Set exactly with `actor_id`: a snapshot name, at most 100 characters, never a secret. |
| `actor_run_id` | uuid | yes | Set only for `AUTOMATION`: the run (D186). Shown as `runId` |
| `action` | text | no | Matches `^[a-z]+(-[a-z]+)*\.[a-z]+(-[a-z]+)*$`, at most 100 characters |
| `entity_type` | text | no | Lowercase, at most 50 characters |
| `entity_id` | uuid | no | No foreign key: the entry must outlive any change to the record |
| `changes` | jsonb | no | Object; at most 8 KiB (check on `pg_column_size`, plus service check) |
| `request_id` | text | yes | Request ID from the pipeline (Platform REQ-PLT-003) |

**Grants.** `folio_app` gets INSERT and SELECT only. No UPDATE or DELETE. The erasure role (Platform, pre-customer chore) gets DELETE.

**Indexes.** `(workspace_id, occurred_at DESC, id DESC)` for the list; `(workspace_id, entity_type, entity_id, occurred_at DESC)` for a record's history. Others only when measured.

**Concurrency.** Insert only. **Migration.** One additive migration in M03-C03; RLS policy in the same migration.

**Implementation notes.** (1) The composite foreign key to memberships means Audit's rows must be purged **before** Tenancy's during workspace erasure, although Audit sits below Tenancy in the code layer order (Platform specification, purge order). (2) Declaring that key in Drizzle may require `schema/audit.ts` to import `schema/tenancy.ts`. M03-C03 must confirm `pnpm architecture:check` allows schema-to-schema references inside `packages/database`, or declare the key in SQL only.

## G. API design (M09-C01)

| Operation ID | Method and path | Permission | Query | Success | Errors |
|---|---|---|---|---|---|
| `listAuditEntries` | GET `/api/v1/workspaces/{workspaceId}/audit` | `audit.read` (Owner, Admin) | `cursor`, `limit` (25, max 100), `entityType`, `entityId`, `actorMembershipId`, `from`, `to` (workspace-local dates, both included, D95) | 200 `{data: AuditEntry[], nextCursor}` | 400, 401, 403, 404, 429, 503 |

`AuditEntry`: `id`, `occurredAt`, `actor` (`{type, membershipId, name, deactivated}`, empty for the system), `action`, `entity` (`{type, id}`), `changes`, `requestId`. The route is in Tenancy, which checks `audit.read` and adds the members' current names; Audit offers the query `listEntries` (D95). `entityId` needs `entityType`. Record names are not included.

## H. Cross-module contracts

| Offered | Signature | Notes |
|---|---|---|
| `append` | `append(uow, actor: ActorContext or 'SYSTEM' or an integration or automation principal (from M12), {action, entityType, entityId, changes})` | Must be called with the caller's unit of work; throws on validation failure, which rolls the caller back |
| Purger (pre-customer chore) | Registered with the Platform erasure runner | Deletes all entries of one workspace |

Used: Platform unit of work; request ID from the request context. Audit imports no business module (D27). Prohibited: writing `audit_logs` directly, or reading it from another module.

## I. Authorization and security

| Threat | Control |
|---|---|
| Insider edits or removes evidence | No UPDATE or DELETE grant for the app role; tests assert it |
| Secrets or long personal text leak into the log | Writer allowlists (BR-AUD-002, 003) plus Audit's key and size checks (BR-AUD-004) |
| Log flooding | Size cap per entry; writes happen only as part of rate-limited operations |
| A Rep reads the log | `audit.read` for Owner and Admin only; RLS for the workspace |
| Malicious text rendered in the log view | Rendered as text, never HTML |

Tamper evidence against a database administrator (hash chains, external copies) is not provided in the MVP (CAP-123).

## J. UI and UX (M09-C01)

Settings → Audit log, Owner and Admin only. A table with time (workspace timezone), actor (name, or "System"; "(deactivated)" when applicable), action as a readable label, record type with a link to the record if the viewer can open it, and an expandable change list (old → new). Filters for record, member and date range, kept in the URL. Empty state: "No activity recorded yet." Loading skeleton, error with retry. Long values wrap in the expanded view. Below 1024 px each entry is a card. A record is shown by name only when the entry or a list the page already loads holds its name (D95).

## K. Non-functional

Append adds one insert to the caller's transaction; proposed target under 2 ms p95. List: first page under 300 ms p95 for a workspace with 1 million entries (proposed). Measured in M09 (D100): first page 37 ms; append 3.0 ms on a laptop where one trip to PostgreSQL takes 1.7 ms, to be judged on the production server.

## L. Testing

| ID | Level | Covers |
|---|---|---|
| TC-AUD-001 | Integration | Append in caller's unit of work; rollback when the caller fails and when append fails |
| TC-AUD-002 | Integration | App role cannot UPDATE or DELETE; RLS isolates workspaces |
| TC-AUD-003 | Unit | Forbidden keys, size cap, action format |
| TC-AUD-004 | Contract and browser | List, filters, paging, permission (M09) |

## M. Implementation plan

| Chore | Scope |
|---|---|
| M03-C03 | Table, grants, RLS, `append`, Tenancy as first writer |
| Each later chore | Its module declares and tests its audited actions (BR-AUD-002) |
| M09-C01 | `listAuditEntries`, audit log UI, coverage review across modules |
| Pre-customer chore | Purger for workspace erasure |

## N. Readiness

- [x] This specification approved, including REQ-AUD-004 filters, BR-AUD-003 value rules and BR-AUD-004 limits (D32)
- [x] D01, D14 accepted (D44; D27 accepted)
- [x] Threat model accepted (D32)
- [x] Platform request ID and unit of work approved (D32)
