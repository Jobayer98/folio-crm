# MOD-CFG Customization: acceptance criteria

Status: Accepted 2026-12-21 (D129, D150).
Purpose: testable criteria for every Customization requirement.
Depends on: [specification](specification.md).
Authoritative for: `AC-CFG-*`. Test IDs (`TC-CFG-*`) are defined in specification section L.

## In plain terms

These checks prove that a workspace's own fields, pick lists, tags and views behave like built-in ones, that nothing configured can change the meaning of a type or run as code, and that a saved or shared view never shows a record the viewer could not already open.

Categories: **S** success, **V** invalid input, **A** unauthorized, **T** cross-tenant, **D** duplicate request, **C** concurrency, **M** missing record, **X** invalid state, **I** integration failure, **E** empty, **L** large data, **B** boundary, **R** recovery.

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-CFG-001 | Given an Owner or Admin, when an option is added, renamed or the set reordered, then the change is saved, its key is unchanged, and an audit entry names the set and key | 001 | TC-CFG-001 | S |
| AC-CFG-002 | Given an option used as a default by a capture source, or the last active option of a set, when it is archived, then 409 `OPTION_IN_USE_AS_DEFAULT` or `LAST_ACTIVE_OPTION`; a second option with the same label or a 101st option returns 409 | 001 | TC-CFG-001 | X, B |
| AC-CFG-003 | Given a Manager or Rep, when they change an option set or a field definition, then 403 and nothing changes | 001 | TC-CFG-001 | A |
| AC-CFG-004 | Given each of the eleven types, when a field is created, then it is listed with its type and position; a field referring to another workspace's option set is refused | 002 | TC-CFG-002 | S, T |
| AC-CFG-005 | Given a saved field, when its key, type or scale is changed, then 400 `FIELD_IMMUTABLE`; a 101st field on one entity returns 409 `FIELD_LIMIT`; a duplicate key, even of an archived field, returns 409 | 002 | TC-CFG-002 | V, B |
| AC-CFG-006 | Given a value of the wrong type, past its bound, for an unknown key, or a record's values over 64 KiB, when a record is saved, then 400 names `customFields.<key>` and nothing is stored | 003 | TC-CFG-003 | V, B |
| AC-CFG-007 | Given a required field, when a record is created without it or an update clears it, then 400; a record stored before the field became required can still be edited in other fields; the audit entry lists changed keys, never values | 003 | TC-CFG-003, TC-CFG-004 | V |
| AC-CFG-008 | Given an archived field, then its values stay on the records and are shown read-only, a write to it returns 400 `CUSTOM_FIELD_ARCHIVED`, and restoring it makes it editable | 003 | TC-CFG-004 | X |
| AC-CFG-009 | Given filters, sorts and columns on custom fields of every type, then results equal the expected rows, every value is a bound parameter, and the injection fixtures return no extra rows | 004 | TC-CFG-005 | S, V |
| AC-CFG-010 | Given a member who can edit a record, when tags are added or removed, then they are saved within the 20-tag limit, archived tags stay on records but leave pickers, and a member without `tags.manage` cannot create a tag (403) | 005 | TC-CFG-004 | S, A, B |
| AC-CFG-011 | Given a Rep, when they create a team or workspace view, then 403; given a Manager, a team view for a team they are not in returns 403 | 006 | TC-CFG-006 | A |
| AC-CFG-012 | Given a workspace view created by an Owner, when a Rep opens it, then only records the Rep can see are listed | 006 | TC-CFG-006 | A |
| AC-CFG-013 | Given a member with 50 views, when a 51st is created, then 409 `VIEW_LIMIT`; a duplicate name for the same entity returns 409 `VIEW_EXISTS` | 006 | TC-CFG-006 | B, D |
| AC-CFG-014 | Given a view whose field was archived since, when it is opened, then it is returned with `needsAttention` naming the field, the list shows the default list with a banner, and no partial filter is applied | 007 | TC-CFG-006 | X |
| AC-CFG-015 | Given a default view that was deleted or is no longer visible to the member, when the list opens, then the built-in default list is used | 006 | TC-CFG-006 | M |
| AC-CFG-016 | Given the lifecycle stage set, when a contact or company is given a stage, then it can be filtered and shown as a column; an archived or unknown stage is refused for a new value | 008 | TC-CFG-004 | S, V |
| AC-CFG-017 | Given existing leads with the ten fixed sources, after the lead source becomes an option set, then every lead is still valid, a new source can be used at once, and a lead holding an archived source can be edited without changing it | 009 | TC-CFG-004 | S, R |
| AC-CFG-018 | Given Settings → Customization, then the field list, field dialog, pick lists and tags render loading, empty, error and success states at 390 and 1440 px, keyboard only | 010 | TC-CFG-007 | S |
| AC-CFG-019 | Given custom fields, then create and edit forms show them after built-in fields with the required marker, record pages list them, and the views bar works keyboard only at 390 and 1440 px | 010 | TC-CFG-007 | S |
| AC-CFG-020 | Given 100,000 leads with 20 custom fields, when the standard filter set and three custom-field conditions run, then p95 is within the M08 list budget | 004 | TC-CFG-008 | L |
| AC-CFG-021 | Given an erased workspace, then its option sets, field definitions, tags, views and default views are gone | 011 | TC-CFG-002 | R |
