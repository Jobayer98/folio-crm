# MOD-PLT Platform reliability: acceptance criteria (M03 scope)

Status: AC-PLT-001–014 approved 2026-12-04 (D32); AC-PLT-015–026 (sections 7–9) drafted for review.
Purpose: testable criteria for Platform sections 1–6.
Depends on: [specification](specification.md).
Authoritative for: `AC-PLT-*`. Criteria for sections 7–10 are added when those sections are specified.

## In plain terms

These checks prove that workspace walls are applied automatically on every database step, that a missing wall blocks everything instead of exposing it, that retries never double-create, and that a user's error message carries an ID support can find.

| ID | Criterion (Given / When / Then) | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-PLT-001 | Given the API is running, when its database connections are counted, then they never exceed `DB_POOL_MAX`, regardless of how many modules served requests | 001 | TC-PLT-001 | S |
| AC-PLT-002 | Given a transaction with workspace A's context, when the next transaction on the same pooled connection runs without context, then it reads no tenant rows | 002 | TC-PLT-001 | T, R |
| AC-PLT-003 | Given no context, when the app role selects from or inserts into any tenant table, then it sees nothing and cannot insert | 002, 006 | TC-PLT-002 | T |
| AC-PLT-004 | Given a participant that throws inside `uow.run`, when the unit ends, then every write from every participant is rolled back and `afterCommit` callbacks do not run | 002 | TC-PLT-001 | R |
| AC-PLT-005 | Given user U with an Active membership in A and a Deactivated one in B, when U lists workspaces under `app.user_id`, then only A is returned; another user's memberships are never returned | 006 | TC-PLT-003 | T |
| AC-PLT-006 | Given an invitation lookup context with hash H, when invitations are selected, then only the row with hash H is visible | 006 | TC-PLT-003 | T |
| AC-PLT-007 | Given two concurrent commands with the same scope, operation, key and body, when both finish, then the command ran once and both received the same status and body | 004 | TC-PLT-004 | C, D |
| AC-PLT-008 | Given a stored key, when the same key arrives with a different body, then 409 `IDEMPOTENCY_CONFLICT` and the command does not run | 004 | TC-PLT-004 | D |
| AC-PLT-009 | Given an operation that requires a key, when it is called without one or with `bad key!`, then 400 `IDEMPOTENCY_KEY_REQUIRED` or a validation error | 004 | TC-PLT-004 | V |
| AC-PLT-010 | Given a key used by user U, when user V sends the same key to the same operation, then V's command runs independently | 004 | TC-PLT-004 | T |
| AC-PLT-011 | Given a limit of 5 per hour reached 20 minutes into the window, when another call arrives, then 429 with `Retry-After` of about 2,400 seconds, not 3,600 | 005 | TC-PLT-005 | B |
| AC-PLT-012 | Given Redis is down, when a `failClosed` limit is checked, then 503; when a non-fail-closed limit is checked, then the request proceeds | 005 | TC-PLT-005 | I |
| AC-PLT-013 | Given any API request, when it fails, then the error body's `requestId` equals the `X-Request-Id` response header, and the audit entry of any successful change carries the same value | 003 | TC-PLT-006 | S |
| AC-PLT-014 | Given a client (not a trusted proxy) sending `X-Request-Id: attacker`, when the API responds, then it uses its own generated ID | 003 | TC-PLT-006 | A |

## Sections 7–9 (draft for review)

| ID | Criterion (Given / When / Then) | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-PLT-015 | Given a producer transaction that rolls back after `outbox.add`, then no outbox row exists | 010 | TC-PLT-007 | R |
| AC-PLT-016 | Given Redis down while events are produced, when Redis returns, then every pending event is published once its lease expires | 010 | TC-PLT-007 | I, R |
| AC-PLT-017 | Given the relay crashes after adding jobs but before marking rows published, when it restarts, then each handler's effect happens exactly once | 010 | TC-PLT-007 | R, D |
| AC-PLT-018 | Given the same job delivered twice concurrently, then the handler's database effect happens once and one marker exists | 010 | TC-PLT-008 | C, D |
| AC-PLT-019 | Given a job whose data names workspace B for an event of workspace A, when it runs, then it reads no event and changes nothing in either workspace | 010 | TC-PLT-008 | T |
| AC-PLT-020 | Given a handler that always fails, then it is attempted 5 times with growing delays, a failure row exists, and reconciliation does not re-add it | 010 | TC-PLT-008 | I |
| AC-PLT-021 | Given a failure row, when an operator replays it, then the failure row is removed, the job runs again, and the replay is recorded | 010 | TC-PLT-008 | R |
| AC-PLT-022 | Given a published event whose job was lost from Redis, when reconciliation runs, then the job is re-added and the effect happens once | 010 | TC-PLT-007 | R |
| AC-PLT-023 | Given the relay role, when it queries any business table, then permission is denied | 010 | TC-PLT-007 | A |
| AC-PLT-024 | Given production configuration with the Mailpit adapter, when the worker starts, then it refuses to start | 011 | TC-PLT-009 | X |
| AC-PLT-025 | Given an email template variable containing `<script>`, when the HTML part is built, then it is escaped | 011 | TC-PLT-009 | V |
| AC-PLT-026 | Given expired sessions 31 days old and 29 days old, when the purge runs, then only the 31-day-old ones are deleted, in batches, and audit entries are untouched | 012 | TC-PLT-010 | B |
