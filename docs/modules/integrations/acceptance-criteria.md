# MOD-INT Integrations: acceptance criteria

Status: Approved 2026-12-20 (D119).
Purpose: testable criteria for every Integrations requirement.
Depends on: [specification](specification.md).
Authoritative for: `AC-INT-*`. Test IDs (`TC-INT-*`) are defined in specification section L.

## In plain terms

These checks prove that only Owners and Admins handle integrations, that a forged or replayed request never becomes data, that one workspace's provider account never feeds another workspace, that secrets are shown once and never again, and that a broken connection is visible instead of silent.

Categories: **S** success, **V** invalid input, **A** unauthorized, **T** cross-tenant, **D** duplicate request, **C** concurrency, **M** missing record, **X** invalid state, **I** integration failure, **E** empty, **L** large data, **B** boundary, **R** recovery.

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-INT-001 | Given a Manager or Rep, when they call any integrations operation or open the page, then they get 403 for operations and the not-found page for routes; an integration principal cannot either | 002 | TC-INT-001, TC-INT-009 | A |
| AC-INT-002 | Given an Owner or Admin connecting, renaming, rotating, reauthorizing, disconnecting or replaying, then one audit entry is written with no secret in it | 002 | TC-INT-001 | S |
| AC-INT-003 | Given a provider without app credentials on this server, then it is not listed and `startOAuthConnection` returns 400 `PROVIDER_NOT_AVAILABLE` | 001 | TC-INT-002 | V |
| AC-INT-004 | Given an OAuth callback with a state that is expired, used, from another session or from another member, then no connection is created and the member lands on the list with `OAUTH_STATE_INVALID` | 003 | TC-INT-002 | A, D |
| AC-INT-005 | Given the provider refuses consent, then no connection or credential exists and the list shows the reason | 003 | TC-INT-002 | I |
| AC-INT-006 | Given any callback, then the redirect target is a fixed Folio path built from stored IDs, whatever the query contains | 003 | TC-INT-002 | V |
| AC-INT-007 | Given a new custom webhook, then its signing secret is returned exactly once, and no later operation returns it | 004 | TC-INT-003 | S |
| AC-INT-008 | Given any connection, then API responses, logs, audit entries and events contain no token or secret | 005 | TC-INT-005 | A |
| AC-INT-009 | Given a delivery with a wrong signature, a timestamp older than 5 minutes, or an unknown address, then the response is the uniform 404 and nothing is stored | 006 | TC-INT-003 | A, V |
| AC-INT-010 | Given a rotated secret, then deliveries signed with the previous secret are accepted for 24 hours and refused after | 004 | TC-INT-003 | B |
| AC-INT-011 | Given a disconnected or suspended connection, then its deliveries get the uniform 404 and no provider call is made | 002 | TC-INT-007 | X |
| AC-INT-012 | Given an external account connected in workspace A, when workspace B connects it, then B gets `EXTERNAL_ACCOUNT_IN_USE` with no workspace detail, and A is unaffected | 006 | TC-INT-004 | T, C |
| AC-INT-013 | Given a per-provider delivery, then it reaches only the workspace of the account's active route; with no route it is `REJECTED` with `ROUTE_NOT_FOUND` | 006 | TC-INT-004 | T |
| AC-INT-014 | Given two concurrent calls needing a refresh, then the provider is asked once and both calls use the new token; a refused refresh sets `NEEDS_REAUTH` | 005 | TC-INT-005 | C |
| AC-INT-015 | Given 5 consecutive failures, then the connection shows `ERROR` with the last error in plain words, and returns to `ACTIVE` on the next success | 008 | TC-INT-007, TC-INT-009 | I, R |
| AC-INT-016 | Given a lead-source connection, then its principal can call only the capability's permissions within its creator's, and reads nothing (`NONE`) | 007 | TC-INT-006 | A |
| AC-INT-017 | Given a verified delivery, then its consumer receives one `delivery-received` event and provider-neutral notices, and the ledger records the consumer's outcome | 007 | TC-INT-006 | S |
| AC-INT-018 | Given a `FAILED` delivery, when an Admin retries it, then it is processed once more and audited; any other status gives 409 `DELIVERY_NOT_REPLAYABLE` | 008 | TC-INT-006 | S, X |
| AC-INT-019 | Given an adapter, then the port contract suite passes against it, and no provider type appears in `public.ts` | 009 | TC-INT-008 | S |
| AC-INT-020 | Given an erased workspace, then all its integration rows are gone, revocation was attempted for each connection, and a failed revocation did not stop the erasure | 011 | TC-INT-007 | R |
| AC-INT-021 | Given the Integrations and connection pages, then loading, empty, error, attention and success states render as in the mockup at 390 px and 1440 px, keyboard only | 008 | TC-INT-009 | S |

## S8b extensions: proposed (D134)

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-INT-022 | Given an Owner or Admin, when they create a key, then the secret is shown once, only its hash is stored, and listing shows the prefix, ceiling, expiry and last use but never the secret | 010 | TC-INT-010 | S |
| AC-INT-023 | Given a key past its expiry, revoked, or unknown, when it is used, then the same 401 is returned; an expiry over 365 days is refused with `EXPIRY_TOO_LONG` | 010 | TC-INT-010 | A, B |
| AC-INT-024 | Given a ceiling with a non-delegable permission or one the creator lacks, then 400 `CEILING_NOT_ALLOWED`; a key with visibility `NONE` can create a lead but listing leads returns 403 | 010 | TC-INT-010, TC-INT-011 | A |
| AC-INT-025 | Given a public API write without `Idempotency-Key`, a request with only a session cookie, or more than the per-key limit, then 400, 401 or 429 respectively | 012 | TC-INT-011 | V, A, B |
| AC-INT-026 | Given the public v1 bundle, then every operation follows it, writes apply the same rules as the internal API and are audited with the key, and the compatibility check fails on any removal or change | 012 | TC-INT-011 | S |
| AC-INT-027 | Given a Rep, then they can create a personal mailbox connection for themself only, other Reps and Managers cannot see it, Owners and Admins can see and disconnect it, and it is disconnected when the Rep is deactivated | 013 | TC-INT-012 | A, X |

## Expansion: outbound webhooks, proposed (D146)

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-INT-028 | Given a Manager or Rep, then webhook operations return 403; given an event not on the list, then 400 | 014 | TC-INT-013 | A, V |
| AC-INT-029 | Given a URL with `http:`, a private or loopback address, or a redirect, then creation or delivery is refused | 014, 015 | TC-INT-013 | A |
| AC-INT-030 | Given a delivery, then its signature verifies with the secret and its timestamp; the secret is shown only at creation | 015 | TC-INT-013 | S |
| AC-INT-031 | Given two changes to one deal, then they are delivered in order; given a 500 response, then retries follow the schedule and the log shows each attempt | 015 | TC-INT-013 | C, I |
| AC-INT-032 | Given 24 hours of failures, then the subscription is `PAUSED`, Admins are notified once, and resume restarts delivery from the oldest undelivered event | 016 | TC-INT-013 | R |
| AC-INT-033 | Given the webhooks page and delivery log, then states render at 390 and 1440 px, keyboard only | 014 | TC-INT-014 | S |
