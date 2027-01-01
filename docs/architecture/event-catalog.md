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
| `workspaceId` | UUID | Required for every MVP event; null only for `platform.inbound-received.v1` of an unresolved delivery ([Platform §18](../modules/platform/specification.md#18-inbound-ledger-b7-req-plt-026)). Consumers set tenant context from the persisted row, never from a queue payload alone |
| `actorMembershipId` | UUID or null | Null for system actions |
| `actorKind` | string | From M12: `MEMBER`, `SYSTEM`, `INTEGRATION` or `AUTOMATION` (D105, D117) |
| `actorId` | UUID or null | From M12: the connection, key or rule for `INTEGRATION` and `AUTOMATION` |
| `causationDepth` | integer | From M12: 0 for an event not caused by an automation; each automated step adds 1 (D111) |
| `originRunId` | UUID or null | From M12: the automation run that started the chain |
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

## 2a. Post-MVP events

### EVT-identity.recovery-code-used.v1

| Attribute | Value |
|---|---|
| Producer | MOD-IDN, in the transaction that signs in with a recovery code (BR-IDN-009) |
| Consumers | MOD-IDN delivery handler, which emails the account |
| Payload | `userId`. No workspace: a global identity event |
| Milestone | M23 |

### EVT-integrations.delivery-received.v1

| Attribute | Value |
|---|---|
| Producer | MOD-INT, after a delivery is verified, stored in the inbound ledger and its workspace resolved ([Integrations §12](../modules/integrations/specification.md#12-flows)) |
| Consumers | MOD-ACQ for the `lead-source` capability ([Acquisition §H](../modules/acquisition/specification.md#h-cross-module-contracts)); MOD-COM for `mailbox`: a notice only queues a sync of the account, from M18 (D174) |
| Payload | `deliveryId`, `connectionId`, `capability` |
| Idempotency | Consumer marker, plus the unique submission per source and external ID (BR-ACQ-005) |
| Consumer re-check | The connection is still receiving and the source still active; notices are read from the ledger under RLS, never from the event |
| Milestone | M13 (D119, D121) |

### EVT-billing.notice-due.v1

| Attribute | Value |
|---|---|
| Producer | MOD-BIL, when a payment fails, a deadline comes near (BR-BIL-010) or a plan without some of the modules is planned (BR-BIL-015); one event for each Owner |
| Consumers | MOD-BIL delivery handler (email) |
| Payload | `notice` (`TRIAL_ENDING`, `PAYMENT_FAILED`, `LOCK_SOON`, `MODULES_LOST`), `membershipId` |
| Idempotency | Consumer marker; the subscription remembers which deadline was announced |
| Consumer re-check | The state still fits the notice, the workspace is active and the member is still an Owner |
| Milestone | M24 (D195) |

### EVT-billing.invoice-copy-due.v1

| Attribute | Value |
|---|---|
| Producer | MOD-BIL, when staff send an invoice from the platform admin; one event for each Owner |
| Consumers | MOD-BIL delivery handler (email) |
| Payload | `invoiceId`, `membershipId` |
| Idempotency | Consumer marker |
| Consumer re-check | The workspace is active and the member is still an Owner. Amounts are read when the email is sent |
| Milestone | M34 (D220) |

### EVT-operator-console: operator-invited.v1, password-reset-requested.v1, code-reset.v1

| Attribute | Value |
|---|---|
| Producer | MOD-OPS, with the change: an invitation is created or sent again, a new password is asked for, an administrator's code is reset |
| Consumers | MOD-OPS delivery handlers in the worker, on the console's own database role |
| Payload | `operatorId`. No workspace: administrators belong to none |
| Secret handling | Same as invitations (D26): the handler makes the link when it sends |
| Idempotency | Consumer marker. A repeated delivery sends a newer link, and the earlier one stops working |
| Consumer re-check | Invited, or active for a new password; otherwise nothing is sent |
| Milestone | M34 |

## 2b. Proposed post-MVP events (D132 to D136)

**Proposed (written under D128; not accepted).** Each is promoted from a candidate (§3) or added with the named consumer its specification gives (D28). Envelope as §1; payloads are IDs and minimal change facts; each consumer re-reads current state. Each gets a fixture per version when its milestone starts.

| Event | Producer | Consumers | Payload | Milestone |
|---|---|---|---|---|
| EVT-leads.lead-created.v1 | LEA | AUT | `leadId`, `ownerMembershipId`, `source` | Emitted and consumed from M20 (D186) |
| EVT-leads.lead-assigned.v1 | LEA (create with owner, assign, bulk reassignment, capture, routing) | NTF, AUT | `leadId`, `fromMembershipId`, `toMembershipId`, `jobId?` | Emitted and consumed from M17 (D172); by AUT from M20 (D186) |
| EVT-leads.lead-status-changed.v1 | LEA | AUT | `leadId`, `from`, `to` | Emitted and consumed from M20 (D186) |
| EVT-leads.lead-converted.v1 | LEA | AUT | `leadId`, `contactId`, `companyId?`, `dealId?` | Emitted and consumed from M20 (D186) |
| EVT-customers.contact-created.v1, EVT-customers.company-created.v1 | CUS | AUT | Record ID, owner | Emitted and consumed from M20 (D186) |
| EVT-sales.deal-created.v1 | SAL | AUT | `dealId`, `pipelineId`, `stageId`, owner | Emitted and consumed from M20 (D186) |
| EVT-sales.deal-assigned.v1 | SAL | NTF, AUT | `dealId`, `fromMembershipId`, `toMembershipId`, `jobId?` | Emitted and consumed from M17 (D172); by AUT from M20 (D186) |
| EVT-sales.deal-stage-changed.v1, EVT-sales.deal-lost.v1 | SAL | AUT | `dealId`, `pipelineId`, from and to stage | Emitted and consumed from M20 (D186) |
| EVT-engagement.task-assigned.v1 | ENG | NTF | `taskId`, `assigneeMembershipId`, `jobId?` | Emitted and consumed from M17 (D172) |
| EVT-engagement.task-completed.v1 | ENG | AUT | `taskId`, `targetType`, `targetId` | Emitted and consumed from M20 (D186) |
| EVT-tenancy.membership-deactivated.v1 | TEN | INT (revokes personal connections; COM marks their accounts through the connection listener), AUT (rule authors) | `membershipId` | Emitted and consumed from M18 (D173) |
| EVT-tenancy.workspace-suspended.v1, EVT-tenancy.workspace-reactivated.v1 | TEN | OPS (notices to operators) | `workspaceId` | Emitted and consumed from M34 (D212) |
| EVT-operator-console.notice-email-due.v1 | OPS | OPS (its own email) | `noticeId` | Emitted and consumed from M34 (D212). No workspace |
| EVT-operator-console.email-settings-test-requested.v1 | OPS | OPS (sends the test and puts the new settings in use) | `testId` | Emitted and consumed from M34. No workspace |
| EVT-tenancy.membership-role-changed.v1 | TEN | AUT (rule authors) | `membershipId`, from, to | Emitted and consumed from M20 (D186) |
| EVT-tenancy.workspace-timezone-changed.v1 | TEN | SUP (works out due times again) | None | Emitted and consumed from M28 |
| EVT-support.business-hours-changed.v1 | SUP | SUP (the same) | None | Emitted and consumed from M28 |
| EVT-data-transfer.import-finished.v1, EVT-data-transfer.export-ready.v1 | DAT | NTF | `importJobId`, `entity`, `createdByMembershipId`, created, duplicate and error counts; `exportId`, `createdByMembershipId`, `rowCount` | Emitted from M15 (D164); consumed from M17 (D172) |
| EVT-integrations.connection-attention.v1 | INT | NTF | `connectionId`, `status` (`ERROR` or `NEEDS_REAUTH`) | Emitted and consumed from M17 (D172) |
| EVT-acquisition.lead-captured.v1 | ACQ | AUT | `submissionId`, `leadId`, `sourceId` | Emitted and consumed from M20 (D186) |
| EVT-communication.message-received.v1 | COM | NTF, AUT (M20) | `conversationId`, `messageId`, `inboxId`, `matched`, `assigneeMembershipId`, `newConversation` | Emitted, and consumed by NTF, from M18 (D175); by AUT from M20 (D186) |
| EVT-communication.conversation-assigned.v1 | COM | NTF | `conversationId`, `fromMembershipId`, `toMembershipId` | Emitted, and consumed by NTF, from M18 (D175) |
| EVT-sales-operations.quote-status-changed.v1 | SOP | NTF | `quoteId`, `dealId`, `dealOwnerMembershipId`, `from`, `to` | Emitted, and consumed by NTF, from M21 (D197) |

## 2c. Proposed expansion events (D138)

**Proposed (not accepted).** Same envelope and rules as §2b.

| Event | Producer | Consumers | Payload | Milestone |
|---|---|---|---|---|
| EVT-calendar.customer-mail-requested.v1 | CAL | CAL (email to the invited customer) | `meetingId`, `kind`, `sequence` | Emitted and consumed from M26-C01 |
| EVT-calendar.meeting-booked.v1 | CAL | AUT (trigger), INT (webhook `meeting.booked`) | `meetingId`, `bookingPageId`, `targetType`, `targetId` (null without a record) | Emitted from M26-C03, consumed by AUT and INT |
| EVT-support.ticket-created.v1 | SUP | INT (webhook `ticket.created`) | `ticketId` | Emitted from M28, consumed from M30 |
| EVT-support.ticket-status-changed.v1 | SUP | AUT (trigger, not built) | `ticketId`, from, to | M28 (D144) |
| EVT-integrations.webhook-paused.v1 | INT | NTF | `webhookId` | Emitted and consumed from M30 (D244) |
| EVT-sales-operations.invoice-paid.v1 | SOP | INT (webhook `invoice.paid`) | `invoiceId`, `dealId` | M29 (D145) |

Outbound webhooks (D146) make Integrations a consumer of the lead, contact and deal events it lists in BR-INT-019; each is promoted from §3 when M30 starts.

## 3. Candidate events (not emitted in the MVP)

Under D28 an event is emitted only when a consumer is approved. These are named now so later modules use consistent names.

| Event | Natural producer | Why not now | First likely consumer |
|---|---|---|---|
| `sales.deal-reopened` | SAL | Reports read deal history through Sales' public interface (D64), not through events | Automation, notifications |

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
