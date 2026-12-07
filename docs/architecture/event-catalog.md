# Event catalog

Status: Accepted 2026-12-04 (design program Phase 2). `[OPEN]` items are resolved in the owning module specifications.
Purpose: every domain event and background job, who produces and consumes it, and its delivery guarantees.
Depends on: [domain model](domain-model.md), [module registry](module-registry.md), [architecture](../architecture.md#events) (D07, D14), [decisions](../decisions.md) D26, D28.
Authoritative for: event names (`EVT-*`), envelopes, payloads, consumers, ordering, retries and idempotency. Delivery mechanics (relay, leases, queues) stay in [architecture](../architecture.md#background-jobs).

## In plain terms

An event is a message one module saves when something important happens, so another module can react later without slowing the user down. Folio saves the event in the same database step as the change, so a crash cannot lose it. A reaction may run more than once, so every consumer is written to make repeats harmless.

The MVP needs very few events: one business event (deal won → onboarding task) and the emails that must not be sent from inside a database step. Events with no consumer are not emitted (D28).

## 1. Envelope (all events)

| Field | Type | Rule |
|---|---|---|
| `eventId` | UUID | Unique, set by the producer. Consumer deduplication key |
| `type` | string | `<context>.<name>`, for example `sales.deal-won` |
| `version` | integer | Starts at 1. Incompatible changes add a new version |
| `occurredAt` | timestamp (UTC) | Commit-time clock of the producing transaction |
| `workspaceId` | UUID | Required for every MVP event. Consumers set tenant context from the persisted row, never from a queue payload alone |
| `actorMembershipId` | UUID or null | Null for system actions |
| `correlationId` | string | Request ID of the originating request, for tracing (finding F19 must be fixed first) |
| `payload` | object | IDs and the minimum facts the consumer needs. No secrets and no personal data beyond IDs |

Delivery: at least once. Ordering: not guaranteed across events; MVP consumers do not rely on order. Each consumer re-reads current state and authorization before acting.

Consumer rule: record `(eventId, handler)` in `processed_events` in the same transaction as the handler's effect. A repeat finds the marker and does nothing.

Retry: exponential backoff with jitter, at most 5 attempts by default, then `failed`. Failed events are visible to operators and can be replayed by an authorized operator ([architecture](../architecture.md#background-jobs)).

## 2. MVP events

### EVT-sales.deal-won.v1

| Attribute | Value |
|---|---|
| Producer | MOD-SAL, in the transaction that closes a deal in a Won stage |
| Consumers | MOD-ENG: create the onboarding task (CAP-017, D06) |
| Payload | `dealId`, `stageHistorySequence` |
| Idempotency | Consumer marker, plus the unique source-deal constraint on onboarding tasks (BR-ENG-003). A re-won deal emits a new event, which finds the existing task and does nothing |
| Consumer re-check | Deal still exists in the workspace. The current state does not matter: D06 creates the task once per deal even if the deal has since been reopened. The task's assignee, title and due date are fixed by BR-ENG-020 (D35) |
| Milestone | Produced M05, consumed M07 |

### EVT-tenancy.invitation-issued.v1

| Attribute | Value |
|---|---|
| Producer | MOD-TEN, when an invitation is created or resent |
| Consumers | MOD-TEN delivery handler (Tenancy-owned code running in the worker), which uses the Platform email adapter |
| Payload | `invitationId` |
| Secret handling (D26, proposed) | The handler mints the invitation secret at send time and stores its hash. A resend invalidates earlier links. The secret never appears in the event, outbox row, queue or logs |
| Idempotency | Consumer marker. A retry after a send but before commit can send a second email with a newer link; the earlier link then stops working. Accepted under D07 |
| Milestone | M03 creates invitations. Until M07, the local adapter sends after commit, like Identity today |

### EVT-identity.verification-requested.v1 and EVT-identity.password-reset-requested.v1

| Attribute | Value |
|---|---|
| Producer | MOD-IDN, replacing today's post-commit direct send at M07 (D11, D26) |
| Consumers | MOD-IDN delivery handler |
| Payload | `userId`. No workspace: these are global identity events, the one exception to the workspace rule above |
| Secret handling | Same as invitations (D26). The reset flow must keep its non-enumerating response timing |
| Milestone | M07 |

## 3. Candidate events (not emitted in the MVP)

Under D28 an event is emitted only when a consumer is approved. These are named now so later modules use consistent names.

| Event | Natural producer | Why not now | First likely consumer |
|---|---|---|---|
| `leads.lead-created` | LEA | No MVP consumer | Routing rules (CAP-070), notifications (CAP-036) |
| `leads.lead-converted` | LEA | Audit and timeline are synchronous | Automation (CAP-071) |
| `sales.deal-stage-changed`, `sales.deal-lost`, `sales.deal-reopened` | SAL | Reports read deal history through Sales' public interface (D64), not through events | Automation, notifications |
| `tenancy.membership-deactivated` | TEN | Reminders recheck the assignee before sending | Notifications, Conversations reassignment |
| `engagement.task-assigned` | ENG | No in-app notifications in the MVP | Notifications (CAP-036) |

## 4. Background jobs (not domain events)

| Job | Owner | Trigger | Guarantee | Notes |
|---|---|---|---|---|
| Outbox relay | PLT | Continuous poll with leases (`SKIP LOCKED`) | At least once to the queue; reconciliation re-publishes stuck rows | [architecture](../architecture.md#background-jobs) |
| Reminder delivery | ENG (handler) + PLT (email) | Reminder `remind_at` reached | At most one effective send per generation; email itself is at least once | Stale generation does nothing; assignee and task rechecked first |
| Expired-row purge | Each owner | Schedule | Idempotent | Periods in Platform §9 (D35) |
| Workspace erasure run | PLT runner with module purgers | Scheduled at the erasure due time | Resumable, idempotent | [Platform §10](../modules/platform/specification.md#10-workspace-erasure-runner-req-plt-013-pre-customer-chore) |
| Failed-event replay | PLT, operator-triggered | Manual | Same as the original consumer | Authorized and audited |

## 5. Versioning

- Compatible change: add an optional payload field. Consumers ignore unknown fields.
- Incompatible change: publish `.v2` alongside `.v1`, keep the `.v1` consumer until no `.v1` events are queued or failed, then remove it in a reviewed change.
- Every consumer keeps fixtures for each version it supports ([testing](../testing.md#architecture-gate)).
- Event contracts live in `packages/events` (empty until M05).
