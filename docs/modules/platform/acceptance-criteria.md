# MOD-PLT Platform reliability: acceptance criteria (M03 scope)

Status: AC-PLT-001–014 approved 2026-12-04 (D32); AC-PLT-015–026 approved 2026-12-04 (D35); AC-PLT-027–034 approved 2026-12-04 (D37); AC-PLT-035–051 accepted 2026-12-20 (D117).
Purpose: testable criteria for Platform sections 1–6.
Depends on: [specification](specification.md).
Authoritative for: `AC-PLT-*`. Section 11 (query compiler) is verified by Analytics criteria and TC-PLT-011.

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

## Sections 7–9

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

## Section 10: workspace erasure

| ID | Criterion (Given / When / Then) | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-PLT-027 | Given a completed erasure, when every tenant table is queried with the migration role, then no row has that workspace ID, and the ledger and its external copy each hold one entry | 013 | TC-PLT-012 | S |
| AC-PLT-028 | Given the runner killed after the Sales step, when it restarts, then it resumes at Customers and completes without errors | 013 | TC-PLT-012 | R |
| AC-PLT-029 | Given a cancellation committed before the run starts, when the job fires, then nothing is deleted; given a cancellation after `erasure_started_at` is set, then 409 `ERASURE_STARTED` | 013 | TC-PLT-012 | C, X |
| AC-PLT-030 | Given a backup taken before an erasure, when it is restored and `erasure:reapply` runs, then the workspace is absent before traffic is allowed | 013 | TC-PLT-012 | R |
| AC-PLT-031 | Given a database restored from a backup older than the latest erasure, then the external ledger copy still lists that erasure and re-application removes it | 013 | TC-PLT-012 | R |
| AC-PLT-032 | Given the app role, when it queries `erasure_ledger` or runs a purge, then permission is denied | 013 | TC-PLT-012 | A |
| AC-PLT-033 | Given a purge step that keeps failing, then the run retries, raises an alert after the last attempt, and the workspace stays inaccessible | 013 | TC-PLT-012 | I |
| AC-PLT-034 | Given a workspace with 200,000 rows across modules, when erased, then no single transaction deletes more than 1,000 rows and other workspaces stay responsive | 013 | TC-PLT-012 | L |

## Post-MVP foundation (M12, D117)

Criteria for Platform sections 12–19. Categories as in the [Tenancy criteria](../tenancy/acceptance-criteria.md).

| ID | Criterion (Given / When / Then) | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-PLT-035 | Given an integration principal whose ceiling lacks a permission, or whose connection or key was revoked in the same second, when it runs a command, then the command is refused inside the unit of work; a principal supplied in a header, body or job payload is ignored | 020 | TC-PLT-013 | A |
| AC-PLT-036 | Given a creator, when a ceiling containing a non-delegable permission or one the creator does not hold is requested, then the principal is not created | 020 | TC-PLT-013 | A |
| AC-PLT-037 | Given changes by an integration or a rule, then their audit entries and events carry kind, ID and label; existing rows are backfilled as `MEMBER` or `SYSTEM` | 020 | TC-PLT-013 | S, R |
| AC-PLT-038 | Given a duplicate participant, a cycle or a missing expected participant, when the process starts, then start-up fails; a registration after start-up throws | 021 | TC-PLT-014 | V |
| AC-PLT-039 | Given any blob operation, then no key or path can leave `workspaces/<id>/` of the calling workspace, and a write past its cap leaves no file | 022 | TC-PLT-015 | T, B |
| AC-PLT-040 | Given an erased workspace, then its blob prefix is gone, and verification fails if any file remains | 022 | TC-PLT-015 | R |
| AC-PLT-041 | Given a request to a host outside the descriptor, or one resolving to any denied address, then it is refused before connecting | 023 | TC-PLT-016 | V |
| AC-PLT-042 | Given a DNS answer that changes after the check, or a redirect to another host, then the connection still goes only to the checked address and the redirect is not followed | 023 | TC-PLT-016 | V |
| AC-PLT-043 | Given a stalled provider, then its breaker opens and reminder and sign-in latency stay within their M08 budgets | 023 | TC-PLT-016 | I, L |
| AC-PLT-044 | Given sealed secrets in the database, then they cannot be opened without `SECRET_KEYS`; production refuses to start without them; no secret appears in logs, audit, events or API responses | 024 | TC-PLT-017 | A |
| AC-PLT-045 | Given a sealed value, when it is opened with a different workspace, purpose, record or key version, then it fails; rotation re-wraps every row and resumes after interruption | 024 | TC-PLT-017 | T, R |
| AC-PLT-046 | Given a public endpoint, then address limits apply before the body is read, and a body past the cap is cut off with 413 | 025 | TC-PLT-018 | L, B |
| AC-PLT-047 | Given an unknown, an inactive and a wrongly signed target, then the three responses are byte-identical, and public routes never read or set cookies | 025 | TC-PLT-018 | A |
| AC-PLT-048 | Given the same delivery received twice, including concurrently, then one ledger row exists and it is processed once | 026 | TC-PLT-019 | D, C |
| AC-PLT-049 | Given a delivery, then it is acknowledged only after commit; with the database down the sender receives 503 | 026 | TC-PLT-019 | I |
| AC-PLT-050 | Given an unresolved delivery, then only a transaction with its own ID setting can read it, and once resolved only its workspace can | 026 | TC-PLT-019 | T |
| AC-PLT-051 | Given a filter tree and a principal, then `matches` agrees with the list filter, and a tree that no longer validates is refused with `CONDITION_INVALID` | 027 | TC-PLT-020 | S, V |

## Coverage provided elsewhere (D40)

REQ-PLT-014 (query compiler, §11) is verified by AC-ANL-003 to AC-ANL-006 and AC-ANL-012.

## Signal stream: proposed (D132)

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-PLT-052 | Given a signed-out request, a non-member, or a member of another workspace, when the stream is opened, then 401 or 404; given a member deactivated while connected, then the stream closes within 5 minutes | 028 | TC-PLT-021 | A, T |
| AC-PLT-053 | Given a signal published for one member, then only that member's streams receive it, the frame holds a topic and IDs and nothing else, and it is sent only after the publishing transaction commits | 028 | TC-PLT-021 | S |
| AC-PLT-054 | Given a fourth stream for one member, then the oldest closes; given a dropped stream, then the client reconnects with `Last-Event-ID` and heartbeats keep idle streams open | 028 | TC-PLT-021 | B, R |
