# MOD-FIL Files: acceptance criteria

Status: Accepted 2026-12-21 (D132, D150).
Purpose: testable criteria for every Files requirement.
Depends on: [specification](specification.md).
Authoritative for: `AC-FIL-*`. Test IDs (`TC-FIL-*`) are defined in specification section L.

## In plain terms

These checks prove that only real, allowed, scanned files can be downloaded, only by members who can see their record, and that they can never run in Folio's pages.

Categories: **S** success, **V** invalid input, **A** unauthorized, **T** cross-tenant, **D** duplicate request, **C** concurrency, **M** missing record, **X** invalid state, **I** integration failure, **E** empty, **L** large data, **B** boundary, **R** recovery.

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-FIL-001 | Given an HTML, SVG or executable file, a file whose content does not match its extension, or a macro-enabled Office file, when it is uploaded, then 400 `FILE_TYPE_NOT_ALLOWED` and nothing is stored | 001 | TC-FIL-001 | V |
| AC-FIL-002 | Given a file over the per-file limit, an upload that would pass the quota (including two concurrent uploads), or a 101st file on one record, then 413, 409 `QUOTA_EXCEEDED` or 409 `FILE_LIMIT`, and no partial object remains | 001 | TC-FIL-002 | B, C |
| AC-FIL-003 | Given a member who cannot edit the parent, or a parent of another workspace, when they upload, then 403 or 404 | 001 | TC-FIL-002 | A, T |
| AC-FIL-004 | Given a new upload, then it is `PENDING` and not downloadable (409 `FILE_NOT_CLEAN`); when the scanner reports clean, it downloads; when infected, its bytes are deleted, the row says why, and it never downloads | 002 | TC-FIL-002 | S, X |
| AC-FIL-005 | Given a file on a record the member cannot see, or a missing file, when it is downloaded, then 404 in both cases | 003 | TC-FIL-003 | A, M |
| AC-FIL-006 | Given a clean file, when it is downloaded, then the response has `Content-Disposition: attachment`, the detected type, `nosniff` and `no-store` | 003 | TC-FIL-003 | S |
| AC-FIL-007 | Given the uploader or a member who can edit the parent, when they rename or delete a file, then it is saved and audited; a delete removes the bytes even if the first object deletion fails | 004 | TC-FIL-003 | S, R |
| AC-FIL-008 | Given a scanner that keeps failing, then after 5 attempts the file is `FAILED`, and a member with edit rights can retry it | 002 | TC-FIL-002 | I, R |
| AC-FIL-009 | Given a file registered by another module, then it follows the same type checks and scan unless it is `GENERATED`; given a merge, files move to the survivor; given erasure, every object and row of the workspace is gone | 005, 006 | TC-FIL-003 | S, R |
| AC-FIL-010 | Given the Files panel, then empty, uploading, checking, ready, blocked and failed states render at 390 and 1440 px, keyboard only | 004 | TC-FIL-004 | S |
