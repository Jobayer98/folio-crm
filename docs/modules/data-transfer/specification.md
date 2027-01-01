# MOD-DAT Data transfer: specification

Status: Proposed 2026-12-21 (D130, session S3, written under D128). Accepted 2026-12-21 (D150).
Purpose: get a business's existing spreadsheets into Folio safely, and get filtered lists out, without either path becoming a way around tenancy, visibility or validation.
Depends on: [post-MVP architecture §6.2](../../architecture/post-mvp-architecture.md#62-mod-dat-data-transfer-cap-030-031), [Customization](../customization/specification.md) (descriptors, custom values), [Platform §11–§14](../platform/specification.md#13-participant-registry-b2-req-plt-021), [Customers](../customers/specification.md), [Leads](../leads/specification.md), [Sales](../sales/specification.md), decisions D106, D107, D109, D128.
Authoritative for (once accepted): `REQ-DAT-*`, `BR-DAT-*`, MOD-DAT tables and operations, the import state machine, the export file format. Not for: the rules a created record must meet (its owner), field meaning (descriptors).

## In plain terms

**Import.** A member uploads a CSV file of companies, contacts or leads. Folio reads it, suggests which column fills which field, and shows a check of every row before anything is saved: which rows are ready, which already exist in Folio, and which have errors, with the reason. Only when the member confirms are the records created, in batches, as if the member had typed each one. An import that stops half-way continues where it stopped. Rows that already exist are skipped, never overwritten.

**Export.** A member who may export downloads the list they are looking at (its filter or saved view) as a CSV file, with the columns they choose from the fields they can see. Small lists download at once; large ones are prepared in the background and kept for a short time. Every export is recorded in the audit log.

## A. Overview

| | |
|---|---|
| Module | MOD-DAT, `apps/api/src/data-transfer/`, schema `packages/database/src/schema/data-transfer.ts` |
| Layer | Above Analytics (architecture §5). Depends on ANL, CFG, TEN, AUD, PLT and the owners' registered `import` and `export` participants (B2). Nothing depends on it |
| Release | Milestone M15 (W1) |
| In scope | CSV import of companies, contacts and leads with column mapping, a dry run per row, duplicate reporting, a resumable commit and an error report; CSV export of lead, contact, company and deal lists with chosen columns; large exports through the Blob store; erasure |
| Out of scope | Updating existing records by import (BR-DAT-007); importing deals, activities or tasks; Excel or other formats; scheduled or automatic exports; undoing an import (its records can be found by filter and archived); whole-workspace export (CAP-032, M11) |
| Owned data | `import_jobs`, `import_rows`, `export_jobs`; export files under the Blob store prefix `workspaces/<id>/exports/` |
| Columns on owners' tables | `import_job_id uuid NULL` on `companies`, `contacts`, `leads` (owned and written by them) |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-DAT-001 | Members with `data.import` upload a CSV file of companies, contacts or leads within the size, row and column limits; the file is parsed into staged rows and then discarded | M15 |
| REQ-DAT-002 | The member maps columns to the entity's importable fields, including custom fields, with suggestions from header names; required fields and group rules must be mapped before validation | M15 |
| REQ-DAT-003 | A dry run validates every row through the owner's rules and reports each row as ready, duplicate or error with a code and field, without creating anything | M15 |
| REQ-DAT-004 | On confirmation, ready rows are created through the owner's create command as the importing member, in batches; the commit is idempotent and resumes after a failure | M15 |
| REQ-DAT-005 | Rows that match an existing record, or an earlier row in the same file, are skipped and reported; nothing existing is changed | M15 |
| REQ-DAT-006 | The member sees progress and the final counts, and can download the rows that were not imported with their reasons | M15 |
| REQ-DAT-007 | Records created by an import carry the import and can be listed by it | M15 |
| REQ-DAT-008 | Members with `data.export` export a lead, contact, company or deal list as CSV with its current filter or view and chosen columns, limited to records and fields they can see | M15 |
| REQ-DAT-009 | Large exports run in the background, are stored in the Blob store, are downloadable only by their creator through an authorized request, and expire | M15 |
| REQ-DAT-010 | Every import and export is audited with its entity, filter or file name, and counts; exports neutralize spreadsheet formulas | M15 |
| REQ-DAT-011 | Erasure removes import jobs, staged rows, export jobs and export files | M15 |

## C. Stories

| ID | Story | REQs |
|---|---|---|
| US-DAT-001 | As an Owner moving from spreadsheets, I want to bring in our 3,000 contacts in one go, so that the team starts with complete data | 001, 002, 004 |
| US-DAT-002 | As an Admin, I want to see which rows will fail and why before anything is saved, so that I fix the file instead of cleaning up records | 003, 006 |
| US-DAT-003 | As an Owner, I want rows we already have to be skipped, so that an import never creates duplicates or overwrites good data | 005 |
| US-DAT-004 | As a Manager, I want to export my team's open deals to a spreadsheet, so that I can prepare the weekly meeting | 008 |
| US-DAT-005 | As an Owner, I want every export recorded, so that I know who took data out | 010 |

## E. Rules

| ID | Rule |
|---|---|
| BR-DAT-001 | **File.** CSV per RFC 4180, UTF-8 with or without a byte-order mark; delimiter detected among comma, semicolon and tab; first row is the header. At most **5 MiB and 10,000 data rows** (D130, architecture §13 question 9), 100 columns, 10,000 characters per cell. Anything else is 400 `FILE_INVALID` with a reason code (`NOT_UTF8`, `TOO_LARGE`, `TOO_MANY_ROWS`, `TOO_MANY_COLUMNS`, `NO_HEADER`, `NO_ROWS`, `MALFORMED_ROW` with the line; a cell over the limit is `MALFORMED_ROW`, D162). The file's bytes are never stored |
| BR-DAT-002 | **States.** `UPLOADED → MAPPED → VALIDATING → VALIDATED → COMMITTING → COMPLETED`; `COMMITTING → FAILED` (infrastructure error, resumable to `COMMITTING`); `UPLOADED`, `MAPPED` or `VALIDATED → CANCELLED`. Remapping a `VALIDATED` job returns it to `MAPPED`. `COMPLETED` and `CANCELLED` are final. A `VALIDATED` job not committed within 7 days is cancelled by a sweep |
| BR-DAT-003 | **One job at a time.** A workspace has at most one job in `VALIDATING` or `COMMITTING`; a second waits in the queue, holding neither a slot nor a connection, and asks again every 5 seconds (D204; concurrency control, not a business limit). Further rate limits per workspace are `[OPEN]` |
| BR-DAT-004 | **Mapping.** Each column maps to at most one importable field or is ignored; a field takes at most one column. Importable fields are the owner's descriptors marked importable, including active custom fields. Validation cannot start until the entity's required fields and group rules (D62: a lead's or a contact's last name and email or phone; a company's name; D162) are mapped |
| BR-DAT-005 | **Owner of imported records.** An `Owner` column holds a member's email; the value must be an active member the importer may assign to. Rows without it get the mapping's default owner, which is the importer unless an Owner or Admin chooses another active member. A Rep can import only records owned by themself |
| BR-DAT-006 | **Company of imported contacts and leads.** A `Company` column links to an active company with exactly the same normalized name. With the mapping option "Create missing companies" (off by default, Owner and Admin only), an unmatched name creates the company in the same batch; otherwise the row is imported without a company and flagged `COMPANY_NOT_FOUND` as a warning |
| BR-DAT-007 | **Duplicates are skipped, never updated** (D130, architecture §13 question 8). A row is `DUPLICATE` when the owner's `validateRow` reports a match (a contact with the same normalized email, a company with the same normalized domain, a lead with the same normalized email or phone among active leads) or when an earlier row in the file has the same key. Duplicates are reported with the matching record's ID when the importer can see it |
| BR-DAT-008 | **Dry run.** Validation calls the owner's `validateRow` for every row and stores the verdict (`READY`, `DUPLICATE`, `ERROR` with code and field, warnings). It creates nothing. A row that was `READY` at validation is validated again at commit; if it fails then, it becomes `ERROR` without stopping the batch |
| BR-DAT-009 | **Commit.** Batches of 200 rows, each in one unit of work as the importing member (B1), calling the owner's `createRow`; each row's result (`CREATED` with the record ID, or `ERROR`) is written in the same unit of work. `(job, row_no)` is unique and a row with a target ID is never processed again, so a restart resumes exactly. An importer who was deactivated, or lost `data.import` or the right to create these records, stops the job as `FAILED` with `IMPORTER_INACTIVE`; a dry run is cancelled. Every step before asks for the same rights, else 403 (D202); when the plan lacks the records' module, 402 `MODULE_NOT_INCLUDED` ([BR-OPS-029](../operator-console/specification.md)). Cancelling stays possible. A running check or commit waits between batches while the plan lacks the module, and goes on when a plan includes it again |
| BR-DAT-010 | **Staged data.** Staged cells are kept until the job ends; 7 days after `COMPLETED` or `CANCELLED` they are deleted and only counts, codes and record IDs remain (D130; with the inbound-payload retention recommendation, readiness checklist row 18). The error report is available while the cells exist |
| BR-DAT-011 | **Export scope.** The rows are the list's compiled query (filter or view AND the mandatory workspace and visibility conditions), the columns only descriptors the member may see, at most 50. The export of a deal list uses the deal descriptors; amounts are plain decimals with a currency column |
| BR-DAT-012 | **Export size.** Up to 5,000 rows stream in the response. Larger exports run as a job and are stored for 7 days (proposed), then deleted. The maximum rows per export and the number of exports per member per hour are `[OPEN]` (proposed 100,000 and 10); all three ship as configuration with the proposed defaults (`EXPORT_MAX_ROWS`, `EXPORT_PER_HOUR`, `EXPORT_RETENTION_DAYS`; D164) |
| BR-DAT-013 | **Formula neutralization.** Every exported cell beginning with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with a single quote. Output is UTF-8 with a byte-order mark, comma-delimited, quoted per RFC 4180, dates as ISO 8601 in the workspace time zone |
| BR-DAT-014 | **Download** of a stored export is an authorized API call by its creator only, rechecking `data.export` and active membership; there is no bearer link. Expired or deleted files return 404 |
| BR-DAT-015 | **Permissions** (Tenancy matrix, none delegable): `data.import` (Owner, Admin, Manager; a Manager imports records owned by themself or their team), `data.export` (Owner, Admin, Manager) (D130) |

Audited actions: `import.uploaded` (file name, entity, row count), `import.committed` (counts), `import.cancelled`, `import.failed`, `export.created` (entity, filter tree, columns, row count), `export.downloaded`. Records created by an import are audited by their owner as `*.created` with the import job ID.

## F. Database design

All tables: `workspace_id`, composite tenant keys, RLS on `app.workspace_id`, migrations that only add.

**`import_jobs`**

| Column | Type | Null | Rule |
|---|---|---|---|
| `id`, `workspace_id` | uuid | no | PK; unique `(workspace_id, id)` |
| `entity` | text | no | `COMPANY`, `CONTACT`, `LEAD` |
| `file_name` | text | no | 1–255, display only |
| `status` | text | no | BR-DAT-002 |
| `headers` | jsonb | no | Column names, at most 100 |
| `mapping` | jsonb | yes | `{columns: [{index, descriptorId \| null}], defaultOwnerMembershipId, createMissingCompanies}` |
| `row_count`, `ready_count`, `duplicate_count`, `error_count`, `created_count` | integer | no | |
| `failure_code` | text | yes | Set when `FAILED` |
| `created_by_membership_id` | uuid | no | The importing member (B1) |
| `version` | integer | no | |
| `created_at`, `updated_at`, `finished_at`, `cells_purged_at` | timestamptz | | |

**`import_rows`**

| Column | Type | Null | Rule |
|---|---|---|---|
| `workspace_id`, `job_id` | uuid | no | Composite FK |
| `row_no` | integer | no | PK `(workspace_id, job_id, row_no)` |
| `cells` | jsonb | yes | The row's values; null after purge (BR-DAT-010) |
| `verdict` | text | yes | `READY`, `DUPLICATE`, `ERROR` |
| `result` | text | yes | `CREATED`, `SKIPPED`, `ERROR` |
| `error_code`, `error_field` | text | yes | Closed lists from the owners |
| `warnings` | text[] | no | Codes; default empty |
| `duplicate_of_id`, `target_id` | uuid | yes | No foreign key: the owner's record may be archived or erased |

Index `(workspace_id, job_id, verdict)`.

**`export_jobs`**: `id`, `workspace_id`, `entity`, `query` (jsonb: filter, search, archived rule, sort, view), `columns` (jsonb), `status` (`RUNNING`, `READY`, `FAILED`, `EXPIRED`), `row_count`, `file_name`, `blob_key` (B3 key, built by Platform), `byte_size`, `failure_code` (`INTERRUPTED`, `EXPORTER_INACTIVE`), `created_by_membership_id`, `created_at`, `finished_at`, `expires_at`. Streamed exports are recorded with status `READY` and no `blob_key` (D164). `entity` also takes `TEAM_REPORT`, whose `query` is the period and team ([Analytics](../analytics/specification.md)).

Purger (B2 `purge`): export files by prefix, then `export_jobs`, `import_rows`, `import_jobs`. A daily job deletes expired export files and purges staged cells (BR-DAT-010, BR-DAT-012).

## G. API

YAML in `docs/openapi/modules/data-transfer.yaml` at chore time.

| Operation ID | Method and path | Permission | Request | Success | Errors |
|---|---|---|---|---|---|
| `createImport` | POST `/{workspaceId}/imports` (multipart: `entity`, `file`) | `data.import` | File within BR-DAT-001; `Idempotency-Key` | 201 job `UPLOADED` with headers, 5 sample rows, suggested mapping | 400 `FILE_INVALID` with reason, 403, 413 |
| `listImports` | GET `/{workspaceId}/imports` | `data.import` | `cursor?`, `limit?` | 200 page (own jobs; all for Owner and Admin) | 403 |
| `getImport` | GET `/{workspaceId}/imports/{jobId}` | `data.import`, creator or Owner/Admin | — | 200 job with counts and progress | 404 |
| `saveImportMapping` | PUT `…/{jobId}/mapping` | Creator | `{expectedVersion, columns, defaultOwnerMembershipId?, createMissingCompanies?}` | 200 `MAPPED` | 400 `MAPPING_INCOMPLETE`, `OWNER_NOT_ALLOWED`, 409 |
| `validateImport` | POST `…/{jobId}/validate` | Creator | `{expectedVersion}` | 202 `VALIDATING` | 409 `INVALID_TRANSITION` |
| `listImportRows` | GET `…/{jobId}/rows` | Creator or Owner/Admin | `verdict?`, `result?`, `cursor?` | 200 page with cells (until purged), codes, warnings | 404 |
| `downloadImportIssues` | GET `…/{jobId}/issues.csv` | Creator or Owner/Admin | — | 200 CSV of rows not created, original cells plus reason | 404, 410 `CELLS_PURGED` |
| `commitImport` | POST `…/{jobId}/commit` | Creator | `{expectedVersion}` | 202 `COMMITTING` | 409 |
| `cancelImport` | POST `…/{jobId}/cancel` | Creator or Owner/Admin | `{expectedVersion}` | 200 | 409 |
| `createExport` | POST `/{workspaceId}/exports` | `data.export` and the list's read permission | `{entity, viewId? \| filter?, columns, sort?}` | 200 `text/csv` stream (≤ 5,000 rows) or 202 job | 400 `INVALID_FILTER`, `COLUMN_NOT_ALLOWED`, `EXPORT_TOO_LARGE`, 403, 429 (D164) |
| `listExports` | GET `/{workspaceId}/exports` | `data.export` | — | 200 own jobs | — |
| `downloadExport` | GET `/{workspaceId}/exports/{exportId}/file` | Creator, `data.export` | — | 200 `text/csv`, `Content-Disposition: attachment` | 404 |

Breaking-change assessment: new operations only.

## H. Cross-module contracts

| Offered | Purpose |
|---|---|
| B2 kind `import` (interface in the Platform registry, so owners never depend on DAT; registered by CUS and LEA, read by DAT): `describeImportFields(entity)`, `validateRow(uow, actor, cells, options) → {verdict, code?, field?, warnings, duplicateOfId?}`, `createRow(uow, actor, cells, options) → {id} \| error` | DAT never writes an owner's table (P1); the D106 exception "bounded batch writes through a registered participant" |
| B2 kind `export` (interface in the Platform registry; registered by CUS, LEA, SAL, read by DAT): `exportPage(uow, actor, filter, columns, sort, cursor, limit ≤ 1,000)` | Read through the owner's compiled list query (P5) |
| `EVT-data-transfer.import-finished.v1`, `EVT-data-transfer.export-ready.v1` | Consumer: NTF (S6) tells the member; IDs and counts only |

| Used | Purpose |
|---|---|
| CFG `CustomFields.describe`, `SavedViews.resolve` | Mapping targets; export by view |
| ANL descriptors and compiler | Columns and filters |
| TEN permission checks, `assertActiveMember`, scope | BR-DAT-005, BR-DAT-014 |
| PLT Blob store (B3), unit of work, idempotency, jobs, B2; AUD `append` | |

## I. Security

**Threats** (threat-model section 3j on acceptance):

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-106 | T | A spreadsheet formula in an exported cell runs when the file is opened | Neutralization of every leading `=`, `+`, `-`, `@`, tab and carriage return | AC-DAT-014 | Low |
| TM-107 | I | Export used to take records or fields the member cannot see | Compiled list query with mandatory conditions; columns from visible descriptors; permission; audit | AC-DAT-012 | Low |
| TM-108 | I | A stored export is reached by someone else | No bearer link; creator-only authorized download; expiry; Blob keys built by Platform | AC-DAT-015 | Low |
| TM-109 | D | A crafted CSV exhausts memory or CPU | Streaming parser with size, row, column and cell limits before staging; one job per workspace at a time | AC-DAT-001 | Low |
| TM-110 | E | An import assigns records to members outside the importer's scope or creates records the importer could not | Runs as the importing member through owners' commands; owner column checked per row | AC-DAT-006 | Low |
| TM-111 | I | Staged personal data kept indefinitely | Cells purged 7 days after the job ends; file bytes never stored | AC-DAT-011 | Low; retention `[OPEN]` (W10) |
| TM-112 | T | Another workspace's job, row or export is read or committed | Composite keys, RLS, creator checks | AC-DAT-002 | Low |

## J. UI and UX

Mockups: [import.html](../../../design/mockups/import.html) (the import wizard) and the **Export** dialog on [leads-views.html](../../../design/mockups/leads-views.html).

| View | Where | Content |
|---|---|---|
| Import | `/w/{workspaceId}/imports/new`, from each list's "Import" menu item | Steps: 1 Upload (entity, only those the plan includes; file, limits stated); 2 Map (each column with sample values and a field picker, suggestions marked, required fields listed, default owner, company option); 3 Review (counts ready, duplicates, errors; a table of issues with row, field and reason; download issues); 4 Import (progress, then the result with a link to the imported records filtered by this import). A check or import that waits for the plan says so |
| Imports | `/w/{workspaceId}/imports` | Past imports with entity, file, who, when, status and counts |
| Export | Dialog from each list's toolbar | Rows: current filter or view, with the count; columns (preselected from the list, reorderable); a note that the export is recorded; Download, or "We'll prepare it" for large lists with the file appearing under Exports |

States per ui-ux §10. Leaving the wizard keeps the job; returning resumes at its step.

## K. Non-functional

| Item | Target (proposed) |
|---|---|
| Parse and stage 10,000 rows, 5 MiB | p95 under 5 s |
| Validate 10,000 rows | p95 under 60 s |
| Commit 10,000 rows | p95 under 3 minutes, without delaying reminders (separate queue, P10) |
| Stream 5,000 rows | First byte under 1 s; memory bounded by one page |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-DAT-001 | Unit | CSV parsing: encodings, delimiters, quoting, limits, malformed rows; formula neutralization |
| TC-DAT-002 | Integration | Import jobs: states, mapping rules, permissions, cross-tenant access, cancel and sweep |
| TC-DAT-003 | Integration | Dry run and commit through participants: ready, duplicate in Folio and in file, errors, owner and company rules, batches, resume after failure, concurrency |
| TC-DAT-004 | Integration | Export: scope, columns, view, streaming and job, download rules, expiry, audit |
| TC-DAT-005 | Integration | Purge of staged cells and export files; erasure |
| TC-DAT-006 | Browser | Import wizard and export dialog; states; 390 and 1440 px; keyboard |
| TC-DAT-007 | Performance | 10,000-row import and a 5,000-row stream within the targets |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-DAT-001 to AC-DAT-020.

## M. Plan (milestone M15; chores in the [roadmap](../../implementation-plan.md#m15--data-transfer))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M15-C01 | Import participants in Customers and Leads (`import_job_id`), upload, parsing, staging, mapping; wizard steps 1 and 2 | AC-DAT-001–004, 017 | M14 done |
| M15-C02 | Dry run, commit process manager, error report, purge; wizard steps 3 and 4, imports list | AC-DAT-005–011, 018 | M15-C01 |
| M15-C03 | Export participants, streaming and job export through the Blob store, download, expiry; export dialog | AC-DAT-012–016, 019–020 | M14 done, M12-C06 |

## N. Readiness

**Proposed.** Ready for M15 once accepted and M14 is done.

- [ ] Specification accepted (D130), including skip-only duplicates, the 5 MiB and 10,000-row limits, the 7-day staging and export retention and the permission split
- [x] Mockups drawn (D130)

`[OPEN]`: import rate limits per workspace; maximum rows per export and exports per member per hour (proposed 100,000 and 10); retention (W10). Only the export numbers block M15-C03.
