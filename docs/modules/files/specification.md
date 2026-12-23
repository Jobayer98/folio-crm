# MOD-FIL Files: specification

Status: Proposed 2026-12-21 (D132, session S6, written under D128). Accepted 2026-12-21 (D150). Built 2026-12-23: M17-C02 (D199).
Purpose: keep files with the records they belong to (proposals, contracts, student documents, message attachments, generated quotes) without letting a file become a way to attack the people who open it or to read records one cannot see.
Depends on: [post-MVP architecture §7.2](../../architecture/post-mvp-architecture.md#72-mod-fil-files-cap-035), [Platform §13, §14](../platform/specification.md#14-blob-store-b3-req-plt-022), [Customers](../customers/specification.md), [Leads](../leads/specification.md), [Sales](../sales/specification.md), decisions D109, D128.
Authoritative for (once accepted): `REQ-FIL-*`, `BR-FIL-*`, the `files` table, the allowed types, the scan states. Not for: the bytes (Blob store, Platform §14), the parent record's visibility (its owner).

## In plain terms

A member who can edit a lead, contact, company or deal attaches a file to it. Folio checks what the file really is (not what its name says), accepts only common document and image types, and has it scanned for malware before anyone can download it. A file is downloaded only by members who can see its record, always as a download, never opened inside Folio's pages. Other modules (conversations, quotes) store their files the same way.

## A. Overview

| | |
|---|---|
| Module | MOD-FIL, `apps/api/src/files/`, schema `packages/database/src/schema/files.ts` |
| Layer | Above the record owners, below Conversations and Sales operations (architecture §5). Depends on CUS, LEA, SAL (their access checks), TEN, AUD, PLT |
| Release | Milestone M17 (W2) |
| In scope | Upload with type detection, allowlist, per-file and per-workspace limits; malware scan states through a `MalwareScanner` port; authorized download; list, rename, delete; registration of system-generated files and of files arriving with messages; merge participant; erasure |
| Out of scope | Previews and thumbnails; public or shareable links; versioning; folders; editing documents; files on activities or tasks |
| Owned data | `files`; objects in the Blob store of the kinds `attachment` and, for generated files, `document` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-FIL-001 | A member who can edit a lead, contact, company or deal uploads a file to it; the stream is size-capped, its type is detected from its content and must be on the allowlist, and the workspace quota is enforced | M17 |
| REQ-FIL-002 | Every uploaded or received file is scanned; it is `PENDING` until the scanner reports, downloadable only when `CLEAN`, and an `INFECTED` file's bytes are deleted | M17 |
| REQ-FIL-003 | Download is an authorized request that rechecks the parent record's visibility, and is always sent as an attachment with no content sniffing | M17 |
| REQ-FIL-004 | Members who can see a record list its files; the uploader, or a member who can edit the record, renames or deletes a file; deletion removes the bytes; every change is audited | M17 |
| REQ-FIL-005 | Other modules register files they produce or receive (message attachments, generated documents) under a parent they own, through the same checks | M17 |
| REQ-FIL-006 | Merge moves a loser's files to the survivor; erasure deletes every file and object of the workspace | M17 |

## C. Stories

| ID | Story | REQs |
|---|---|---|
| US-FIL-001 | As a rep, I want to attach the signed proposal to the deal, so that the team finds it where they work | 001, 004 |
| US-FIL-002 | As an Owner, I want every file checked before anyone opens it, so that one infected attachment does not spread | 002 |
| US-FIL-003 | As a Manager, I want files to follow record visibility, so that a rep cannot download a contract they cannot see | 003 |

## E. Rules

| ID | Rule |
|---|---|
| BR-FIL-001 | **Parents.** `LEAD`, `CONTACT`, `COMPANY`, `DEAL` for member uploads; `MESSAGE` (COM, S7) and `QUOTE` (SOP, S10) for registered files. The parent's owner says who sees and edits it (B2 kind `file-parent`); FIL never reads its tables |
| BR-FIL-002 | **Types** (allowlist, detected from the content's signature, then checked against the extension): PDF, PNG, JPEG, GIF, WebP, plain text, CSV, DOCX, XLSX, PPTX (D132). Anything else, a mismatch between content and extension, or a container with macros (`docm`, `xlsm`, `pptm` content) is 400 `FILE_TYPE_NOT_ALLOWED`. SVG and HTML are never accepted, nor as text; text has no control bytes |
| BR-FIL-003 | **Limits.** Per-file size and per-workspace storage quota are settings, `[OPEN]` (25 MiB and 5 GiB). A plan's `storage_bytes` replaces the workspace quota (402 `PLAN_LIMIT`). Infected files do not count. The stream is cut at the per-file limit (413) and the quota is checked before the upload is accepted (409 `QUOTA_EXCEEDED`). File name 1–200 characters, control characters and path separators removed; at most 100 files per parent, more only after a merge |
| BR-FIL-004 | **Scan states** `PENDING → CLEAN`, `PENDING → INFECTED`, `PENDING → FAILED` (scanner error after 5 attempts; a member with edit rights may retry: `FAILED → PENDING`). A file the scanner did not read to its end counts as a scanner error. Only `CLEAN` downloads. `INFECTED` deletes the bytes at once and keeps the row for 30 days so the member sees why. Scanning is mandatory: without a scanner or a file store files are not offered (503 `FILES_UNAVAILABLE`). The scanner is ClamAV on the same host (D199) |
| BR-FIL-005 | **System-generated files** (quote PDFs rendered by Folio from its own templates) are registered with `origin = GENERATED` and start `CLEAN`. Files received from providers (`origin = RECEIVED`) and uploads (`UPLOADED`) are always scanned |
| BR-FIL-006 | **Download** rechecks `assertVisible` on the parent and active membership, then streams with `Content-Disposition: attachment` (RFC 6266 file name), `Content-Type` from the detected type, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`. No public or bearer links |
| BR-FIL-007 | **Delete** by the uploader or a member who can edit the parent (Owner and Admin always): the row and the bytes are removed in that order through a `PENDING_DELETE` state swept by a job, so a failed object delete is retried. An archived parent's files can be read but not changed; Owners and Admins may delete them; a parent's erasure or a workspace's erasure deletes them |
| BR-FIL-008 | **Permissions** follow the parent: upload and rename need edit rights on the parent, list and download sight of it. The uploader may also rename and delete, while they see the parent. A new name keeps an ending of the same type. No new catalogue permission |

Audited actions: `file.uploaded` (parent, name, size, type), `file.renamed`, `file.deleted`, `file.scan-infected`. Downloads are not audited in W2 (recorded in access logs).

## F. Database design

**`files`** (all with `workspace_id`, composite keys, RLS)

| Column | Type | Null | Rule |
|---|---|---|---|
| `id`, `workspace_id` | uuid | no | |
| `parent_type` | text | no | BR-FIL-001 |
| `parent_id` | uuid | no | No foreign key (polymorphic, owner-checked) |
| `name` | text | no | BR-FIL-003 |
| `detected_type` | text | yes | MIME type from detection; null while `UPLOADING` |
| `byte_size` | bigint | no | |
| `sha256` | text | yes | Null while `UPLOADING` |
| `blob_key` | text | yes | Built by Platform (B3); null once an infected file's bytes are gone |
| `origin` | text | no | `UPLOADED`, `RECEIVED`, `GENERATED` |
| `scan_status` | text | no | BR-FIL-004, `PENDING_DELETE`, and `UPLOADING`: written before the bytes, so that a broken upload is found and removed after an hour |
| `scan_attempts` | smallint | no | |
| `uploaded_by_membership_id` | uuid | yes | Null for `RECEIVED` and `GENERATED` |
| `created_at`, `updated_at`, `version` | | | |

Index `(workspace_id, parent_type, parent_id)`. A workspace's used storage is `sum(byte_size)` of rows not `PENDING_DELETE`, read in the upload's unit of work under an advisory lock per workspace.

Erasure deletes the rows here; Platform then removes every stored byte of the workspace. B2 `merge` participant: re-points `CONTACT` and `COMPANY` parents.

## G. API

YAML in `docs/openapi/modules/files/`. A file's view carries what the caller `can` do; the list says whether files are `offered` and the caller is `allowed` to add one.

| Operation ID | Method and path | Permission | Request | Success | Errors |
|---|---|---|---|---|---|
| `uploadFile` | POST `/{workspaceId}/{parentType}/{parentId}/files` (multipart, one file) | Parent update | `Idempotency-Key` | 201 `{id, name, size, type, scanStatus: PENDING}` | 400 `FILE_TYPE_NOT_ALLOWED`, 404, 409 `QUOTA_EXCEEDED`, `FILE_LIMIT`, 413 |
| `listFiles` | GET `/{workspaceId}/{parentType}/{parentId}/files` | Parent read | — | 200 | 404 |
| `downloadFile` | GET `/{workspaceId}/files/{fileId}/content` | Parent read | — | 200 stream | 404 (also for invisible parents), 409 `FILE_NOT_CLEAN` with status |
| `renameFile` | PATCH `/{workspaceId}/files/{fileId}` | Parent update | `{expectedVersion, name}` | 200 | 400, 404, 409 |
| `deleteFile` | DELETE `/{workspaceId}/files/{fileId}` | Uploader or parent update | `expectedVersion` | 204 | 404, 409 |
| `retryFileScan` | POST `/{workspaceId}/files/{fileId}/rescan` | Parent update | — | 202 | 409 unless `FAILED` |
| `getStorageUsage` | GET `/{workspaceId}/files/usage` | Owner, Admin | — | 200 `{usedBytes, quotaBytes}` | 403 |

## H. Cross-module contracts

| Offered (`public.ts`) | Used by | Purpose |
|---|---|---|
| `FileIntake.store(file, body)`, then `register(uow, stored, actor)`, or `discard(stored)` | COM (attachments), SOP (quote PDFs) | Same checks and scan as uploads. `store` runs outside the unit of work, `register` inside |
| `FileIntake.open(workspaceId, fileId)`, `release(uow, workspaceId, ids, actor?)` | COM | Read a clean file to send it; give up files of a message (D200) |
| `FileParents` (B2 kind `file-parent`) | COM, SOP | Who sees and edits a `MESSAGE` or `QUOTE` |
| `statusOf(uow, workspaceId, ids)` | COM, SOP | Show an attachment only when `CLEAN` |

| Used | Purpose |
|---|---|
| `contactAccess`, `companyAccess`, `leadAccess`, `dealAccess` of CUS, LEA, SAL; COM and SOP register theirs for `MESSAGE` and `QUOTE` (B2 kind `file-parent`) | Parent authorization without FIL reading their tables |
| PLT Blob store (B3), jobs, B2; `MalwareScanner` port (defined here) with the adapter for ClamAV | |
| AUD `append` | |

Events: none emitted; the scan job is a background job, not a domain event.

## I. Security

**Threats** (threat-model section 3l on acceptance):

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-121 | T | Malware uploaded and downloaded by colleagues | Mandatory scan; download only when `CLEAN`; infected bytes deleted | AC-FIL-004 | Medium: scanners miss new malware |
| TM-122 | T | A file runs script in Folio's origin (HTML, SVG, sniffed content) | Allowlist without HTML or SVG; attachment disposition; `nosniff`; never inline | AC-FIL-006 | Low |
| TM-123 | I | A file of a record the member cannot see is downloaded by ID | Parent visibility rechecked on every download; 404 for invisible and missing alike | AC-FIL-005 | Low |
| TM-124 | D | Uploads exhaust disk | Per-file cap on the stream, workspace quota under a lock, file count per parent | AC-FIL-002 | Low |
| TM-125 | S | A file named `.pdf` is something else | Type from content signature; mismatch refused; macro containers refused | AC-FIL-001 | Low |

## J. UI and UX

Mockup: the **Files** panel on [deal-files.html](../../../design/mockups/deal-files.html).

| View | Where | Content |
|---|---|---|
| Files | Tab beside Activity and Emails on lead, contact, company and deal pages | Drop zone and "Attach file" (allowed types and size stated); list with name, size, who, when, status ("Checking…", "Ready", "Blocked: malware found", "Check failed, retry"); download only when ready; rename and delete in a row menu |
| Storage | Settings → General, "Storage" line for Owners and Admins | Used of quota |

States per ui-ux §10. An upload shows its progress; a blocked file explains in plain words and offers delete.

## K. Non-functional

| Item | Target (proposed) |
|---|---|
| Upload of 25 MiB | Streams with memory bounded by one chunk |
| Scan of a 25 MiB file | p95 under 60 s from upload to `CLEAN` (sized by spike S-E) |
| Download start | First byte under 500 ms |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-FIL-001 | Unit | Type detection and allowlist, mismatches, macro containers, file name cleaning |
| TC-FIL-002 | Integration | Upload, limits, quota under concurrency, scan states with a fake scanner, infected handling, retry |
| TC-FIL-003 | Integration | Download authorization per parent and role, headers, not-clean refusal; rename, delete, sweep; register by other modules; merge and erasure |
| TC-FIL-004 | Browser | Files panel states, upload progress, blocked file; 390 and 1440 px; keyboard |
| TC-FIL-005 | Performance | Spike S-E: scanner memory and latency on the target host, kept as a repeatable script |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-FIL-001 to AC-FIL-010.

## M. Plan (milestone M17; chores in the [roadmap](../../implementation-plan.md#m17--files-and-notifications))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M17-C02 | Files: upload, detection, limits, scanner port and adapter, download, rename, delete, register, merge and erasure participants; Files panel | AC-FIL-001–010 | M16 done, M12-C06; spike S-E passed; limits set |

## N. Readiness

**Built** (M17-C02, D199).

`[OPEN]`: per-file size and workspace quota (25 MiB and 5 GiB, both settings). Blocks nothing.
