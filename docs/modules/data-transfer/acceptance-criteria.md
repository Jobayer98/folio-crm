# MOD-DAT Data transfer: acceptance criteria

Status: Accepted 2026-12-21 (D130, D150).
Purpose: testable criteria for every Data transfer requirement.
Depends on: [specification](specification.md).
Authoritative for: `AC-DAT-*`. Test IDs (`TC-DAT-*`) are defined in specification section L.

## In plain terms

These checks prove that an import creates only valid records the importer could have typed, never changes existing ones, survives a failure half-way, and that an export contains only what the member could already see, safely, with a record of who took it.

Categories: **S** success, **V** invalid input, **A** unauthorized, **T** cross-tenant, **D** duplicate request, **C** concurrency, **M** missing record, **X** invalid state, **I** integration failure, **E** empty, **L** large data, **B** boundary, **R** recovery.

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-DAT-001 | Given a file that is not UTF-8, over 5 MiB, over 10,000 rows or 100 columns, without a header or with a malformed row, when it is uploaded, then 400 `FILE_INVALID` with the reason (and line) and no job is created | 001 | TC-DAT-001 | V, B |
| AC-DAT-002 | Given a Rep, or a job of another workspace or another member, when an import is created, read or committed, then 403 or 404 | 001 | TC-DAT-002 | A, T |
| AC-DAT-003 | Given a valid file, then a job `UPLOADED` holds the headers, sample rows and staged rows, and the file's bytes are stored nowhere | 001 | TC-DAT-002 | S |
| AC-DAT-004 | Given a mapping without the entity's required fields or group rule, or one field mapped twice, then saving returns 400 `MAPPING_INCOMPLETE` or `MAPPING_INVALID` and validation cannot start | 002 | TC-DAT-002 | V |
| AC-DAT-005 | Given a mapped job, when it is validated, then each row has a verdict with codes and fields, and no record, audit entry of a record or event is created | 003 | TC-DAT-003 | S |
| AC-DAT-006 | Given an `Owner` column naming an inactive member or one outside the importer's scope, then that row is `ERROR` with `OWNER_NOT_ALLOWED`; a Manager's rows default to themself | 003 | TC-DAT-003 | A |
| AC-DAT-007 | Given rows matching an existing record or an earlier row of the file, then they are `DUPLICATE`, skipped at commit, and the existing records are unchanged | 005 | TC-DAT-003 | D |
| AC-DAT-008 | Given a validated job, when it is committed, then each ready row becomes a record owned per BR-DAT-005, created as the importer, audited with the job ID, and listable by the import | 004, 007 | TC-DAT-003 | S |
| AC-DAT-009 | Given a commit interrupted after some batches, or committed twice concurrently, then resuming creates every remaining row exactly once and no row twice | 004 | TC-DAT-003 | R, C |
| AC-DAT-010 | Given a row valid at validation that fails at commit, then it becomes `ERROR` and the batch continues; given an importer deactivated during the commit, then the job is `FAILED` with `IMPORTER_INACTIVE` | 004 | TC-DAT-003 | X |
| AC-DAT-011 | Given a finished job, then its counts are shown and the issues file lists every row not created with its reason; 7 days later the cells are purged and the issues file returns 410 | 006 | TC-DAT-003, TC-DAT-005 | S, R |
| AC-DAT-012 | Given a Rep's or Manager's export, then it holds only rows they can see, and asking for a column they cannot see returns 400 `COLUMN_NOT_ALLOWED` | 008 | TC-DAT-004 | A |
| AC-DAT-013 | Given at most 5,000 rows, then the CSV streams in the response; given more, then a job stores the file and `export-ready` is emitted when done | 009 | TC-DAT-004 | S, L |
| AC-DAT-014 | Given cells beginning with `=`, `+`, `-`, `@`, a tab or a carriage return, then the exported cell starts with a single quote | 010 | TC-DAT-001 | V |
| AC-DAT-015 | Given a stored export, then only its creator with `data.export` can download it; anyone else, or after expiry, gets 404 | 009 | TC-DAT-004 | A, X |
| AC-DAT-016 | Given an export or an import, then the audit log records who, the entity, the filter or file name, the columns and the counts, never the cells | 010 | TC-DAT-004 | S |
| AC-DAT-017 | Given the upload and mapping steps, then loading, empty, error and success states render at 390 and 1440 px, keyboard only | 002 | TC-DAT-006 | S |
| AC-DAT-018 | Given the review and import steps and the imports list, then progress, counts and issues render at 390 and 1440 px, keyboard only | 006 | TC-DAT-006 | S |
| AC-DAT-019 | Given the export dialog, then the row count, columns and both download paths render at 390 and 1440 px, keyboard only | 008 | TC-DAT-006 | S |
| AC-DAT-020 | Given an erased workspace, then its import jobs, staged rows, export jobs and export files are gone | 011 | TC-DAT-005 | R |
