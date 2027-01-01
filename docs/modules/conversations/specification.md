# MOD-COM Conversations: specification

Status: Proposed 2026-12-21 (D133, session S7, written under D128). Accepted 2026-12-21 (D150). Provider adapters (Gmail, Microsoft) each also need their official-documentation verification note ([Integrations §15](../integrations/specification.md#15-provider-verification-note-format)) before their chore; those notes are **not** written in this batch.
Purpose: keep every email with a customer in Folio, next to the record it concerns, shared with the people who should see it and with no one else, and let members reply from Folio, without ever pulling a member's private mail into the shared CRM.
Depends on: [post-MVP architecture §7.4](../../architecture/post-mvp-architecture.md#74-mod-com-conversations-cap-051-to-054), [communication review](../../archive/communication-design-review.md) (C1–C17, reconciled model §3), [Integrations](../integrations/specification.md), [Files](../files/specification.md), [Notifications](../notifications/specification.md), [Platform §15–§18, §20](../platform/specification.md#20-signal-stream-b9-req-plt-028-proposed-d132), [Customers](../customers/specification.md), [Leads](../leads/specification.md), [Engagement](../engagement/specification.md) (timeline), decisions D112, D113, D114, D128.
Authoritative for (once accepted): `REQ-COM-*`, `BR-COM-*`, MOD-COM tables and operations, the conversation scope, the normalized message model, the template merge-field list. Not for: provider facts (verification notes), connections and credentials (Integrations), file bytes and scanning (Files).

## In plain terms

A member connects their own mailbox, and an Admin can connect a shared address such as sales@. Folio reads new mail continuously:

- Mail to or from a known **contact or lead** becomes a **conversation** linked to that person and appears on their record.
- On a **shared** mailbox, mail from someone unknown lands in the inbox's **Unmatched** list, where a member can link it to a record or create a lead from it.
- On a **personal** mailbox, mail with no known contact or lead is **never stored**. A member's private mail stays private (D113).

An **inbox** groups mailboxes for a team. A conversation is seen by the inbox's members and by anyone who can see a record it is linked to. Members assign conversations, write internal notes that are never sent, and reply from Folio using saved templates. Sending happens in the background, and a failed send stays visible with a retry.

Email comes first (D113). The model is channel-neutral so that WhatsApp, Messenger and live chat can follow as adapters, each after its own verification, threat-model section and decision.

## A. Overview

| | |
|---|---|
| Module | MOD-COM, `apps/api/src/communication/` with `adapters/email/<provider>/`, schema `packages/database/src/schema/communication.ts` |
| Layer | Above Integrations, Files and Leads (architecture §5). Depends on INT, FIL, LEA, CUS, ENG (timeline port), CFG, TEN, AUD, PLT. Automation is above it |
| Release | Milestone M18 (W2) |
| In scope | Email channel accounts (personal and shared) on INT connections; inboxes, members and feeding accounts; inbound sync with matched-only privacy, threading, matching and the unmatched queue; conversation scope; assignment and status; internal notes; replies and new messages with a sending state machine; templates with a closed merge-field list; attachments through Files; timeline participant; events and signals; merge and erasure participants |
| Out of scope | IMAP/SMTP with customer-typed servers (BR-COM-016); WhatsApp, Messenger and live chat adapters (CAP-054, each later with verification, a threat section and a decision; live chat also needs its visitor boundary decided); open and click tracking; mass or marketing email (outside the product); calendar sync; rule-based conversation routing (AUT registers it later through the port in §H) |
| Owned data | `channel_accounts`, `inboxes`, `inbox_channels`, `inbox_members`, `conversations`, `conversation_participants`, `conversation_links`, `conversation_assignments`, `messages`, `message_attachments`, `message_delivery_events`, `channel_identities`, `message_templates`, `channel_sync_states` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-COM-001 | A member connects their own mailbox as a personal account; an Owner or Admin connects a shared mailbox; both through an Integrations connection with the `mailbox` capability; disconnecting stops sync and sending | M18 |
| REQ-COM-002 | Owners and Admins create inboxes, choose their members and the accounts that feed them, and set the default assignment (unassigned or round robin among inbox members) | M18 |
| REQ-COM-003 | Inbound messages are received through the inbound ledger, normalized by the adapter and resolved: matched messages are stored and linked; unmatched messages on a shared account go to the inbox's unmatched list; unmatched messages on a personal account are discarded without being stored | M18 |
| REQ-COM-004 | Messages are threaded into conversations by message headers, with the provider's thread ID as fallback; the same message is stored once | M18 |
| REQ-COM-005 | New conversations are linked automatically to contacts and leads whose normalized address matches, existing ones only suggest them, and members link or unlink contacts, leads and companies by hand; a domain match only suggests a company | M18 |
| REQ-COM-006 | A member sees a conversation if they are a member of its inbox or can see a record it is linked to; a personal account's conversations are visible to its owner and through their links only; every list, count and search uses one conversation scope | M18 |
| REQ-COM-007 | Members assign conversations to inbox members, change status (open, pending, closed), and the assignment history is kept | M18 |
| REQ-COM-008 | Members reply to a conversation or start a new email to a contact or lead from an account they may send from; sending runs in the background with an idempotency key and a visible state; failures can be retried | M18 |
| REQ-COM-009 | Members add internal notes to a conversation; notes are visible to everyone who can see the conversation and can never be sent | M18 |
| REQ-COM-010 | Templates with subject and body use only merge fields from a closed list, escaped on output; Owners, Admins and Managers manage shared templates | M18 |
| REQ-COM-011 | From an unmatched conversation, a member creates a lead (or links an existing record); nothing is created automatically | M18 |
| REQ-COM-012 | Message HTML is sanitized with an allowlist when stored, external images are blocked until the reader allows them, and bodies render in a sandboxed frame | M18 |
| REQ-COM-013 | Attachments of received and sent messages are stored through Files and shown only when clean | M18 |
| REQ-COM-014 | Messages appear on the timeline of linked records for readers who can see the conversation | M18 |
| REQ-COM-015 | Each account shows its sync health; sync resumes from its cursor after an outage and reconciles periodically | M18 |
| REQ-COM-016 | Merge re-points conversation links to the survivor; erasure removes all conversation data and revokes mailbox access | M18 |

## C. Stories

| ID | Story | REQs |
|---|---|---|
| US-COM-001 | As a rep, I want emails with my contacts to appear on their records without copying, so that the team sees the whole conversation | 001, 003, 014 |
| US-COM-002 | As a rep, I want my private mail never to enter Folio, so that I can connect my mailbox safely | 003, 006 |
| US-COM-003 | As a Manager, I want enquiries to sales@ to be shared by the team and assigned in turn, so that each gets an answer | 002, 007 |
| US-COM-004 | As a rep, I want to reply from Folio with a template, so that answers are fast and consistent | 008, 010 |
| US-COM-005 | As a rep, I want to turn an email from a stranger into a lead, so that the enquiry is followed up | 011 |
| US-COM-006 | As a Manager, I want to leave a note on a thread for my rep, so that we agree before answering | 009 |

## E. Rules

| ID | Rule |
|---|---|
| BR-COM-001 | **Accounts.** `channel_type` `EMAIL` (others reserved: `WHATSAPP`, `MESSENGER`, `LIVE_CHAT`); `kind` `PERSONAL` (connected by and for one member, who must be active) or `SHARED` (connected by an Owner or Admin). One account per connection. A personal account's owner who leaves the workspace stops its sync and sending at once (consumer of `tenancy.membership-deactivated`) |
| BR-COM-002 | **Inboxes.** Name 1–60, unique; optional team; members are active memberships; fed by zero or more accounts; an account feeds at most one inbox. A personal account may feed an inbox only by its owner's choice. Default assignment `UNASSIGNED` or `ROUND_ROBIN` among active inbox members, with the cursor row locked during assignment. There are no private inboxes (D114) |
| BR-COM-003 | **Resolution** (D113). For each normalized inbound message, look up active contacts and leads whose normalized email equals any external participant: for a `SHARED` account all of them (system lookup, IDs only), for a `PERSONAL` one only those its owner can see (D203). Matched → store and link. Unmatched on `SHARED` → store in the unmatched list. Unmatched on `PERSONAL` → discard: nothing about it is stored except the ledger row for its retention period with outcome `DISCARDED_PRIVATE`. A message the member sent from a personal account is matched the same way, also when it is sent from Folio |
| BR-COM-004 | **Threading.** `In-Reply-To` and `References` find the conversation within the same account; otherwise the provider's thread ID; otherwise a new conversation. Unique `(account, external_message_id)`; a repeat is ignored. A reply in a thread already stored is kept even if no participant matches any more (the thread was shared) |
| BR-COM-005 | **Links.** A new conversation is linked automatically to every matched contact and lead. An existing one never is, since a link opens the whole thread: a record that matches later is suggested to readers of the conversation who can see the record, and one of them links it (D203). Also manual links to contacts, leads or companies the member can see; a link row sets exactly one of its three foreign keys. A company suggestion comes from an exact domain match on the company's website domain and is never applied automatically. Unlinking the last link of a personal-account conversation hides it from everyone but the account owner |
| BR-COM-006 | **Conversation scope.** `conversationScope(actor)`: `inbox_id IN (actor's inboxes)` OR `EXISTS (link to a record inside visibilityScope(actor))` OR `channel_account.owner = actor`. Owners and Admins see every shared-account conversation and, for personal accounts, only through links (D113). Lists, counts, search, timeline items and signals all apply it |
| BR-COM-007 | **Status and assignment.** Status `OPEN`, `PENDING`, `CLOSED`; a new inbound message reopens a `CLOSED` or `PENDING` conversation. The assignee is an active inbox member (or, for a personal account, its owner); each change appends to `conversation_assignments` and emits `conversation-assigned`. Changes use `expectedVersion` |
| BR-COM-008 | **Sending.** Only `direction = OUTBOUND` and `visibility = EXTERNAL` messages are ever sent (BR-COM-009). States `QUEUED → SENDING → SENT → DELIVERED`, or `FAILED` (retryable: `FAILED → QUEUED`); delivery events append to `message_delivery_events` and status only moves forward. The job sends outside any transaction (BR-PLT-002) with the message ID as idempotency key. From: a shared account of an inbox the member belongs to, or the member's own personal account. To: addresses given by the member; at most 50 recipients |
| BR-COM-009 | **Internal notes** are messages with `visibility = INTERNAL`, created only by `addConversationNote`, which has no send path; the send job refuses any `INTERNAL` row (tested). Notes are never mirrored into activities (D133, communication review question 7) |
| BR-COM-010 | **Templates.** Name 1–60, subject at most 200, body at most 20,000 characters of plain text with line breaks (no HTML authoring in the first release). Merge fields from the closed list `{{contact.firstName}}`, `{{contact.lastName}}`, `{{contact.fullName}}`, `{{company.name}}`, `{{lead.firstName}}`, `{{lead.lastName}}`, `{{member.fullName}}`, `{{member.email}}`, `{{workspace.name}}`; values are escaped; an unknown or unavailable field renders empty and is flagged in the composer before sending. Visibility `PERSONAL` or `SHARED` (needs `templates.manage`) |
| BR-COM-011 | **Lead from conversation** (D114): a member with `leads.create` chooses "Create lead" on an unmatched conversation; the form is prefilled from the sender (name split as the mapping grammar, email) and submitted through Leads' create command as that member; the conversation is then linked. Linking to an existing contact or lead is the alternative |
| BR-COM-012 | **Content safety.** HTML sanitized on write with an allowlist (no script, style elements, event handlers, forms, iframes; `href` limited to `http`, `https`, `mailto`); remote images replaced with a placeholder until the reader chooses "Show images" for that message; rendering in a sandboxed `iframe` without `allow-scripts` and with a restrictive CSP; plain-text part kept for search and previews |
| BR-COM-013 | **Limits** `[OPEN]` (proposed): sanitized body at most 1 MiB per message; attachments as Files' per-file limit, and per email 20 files and what the provider sends (Gmail 18 MiB, Microsoft 365 2 MiB in all, D200); initial history on connect the last 30 days (D133, communication review question 8). Larger bodies are truncated with a marker and the original is fetched on demand while the provider keeps it |
| BR-COM-014 | **Sync reliability.** One `channel_sync_states` row per account with a cursor; push notifications where the provider offers them, plus polling every 5 minutes and a full reconciliation daily within the history window; a per-provider queue and circuit breaker (B4, P10). Health: last success, last error in plain words, lag. Errors mark the INT connection `ERROR` or `NEEDS_REAUTH` While Folio's staff have the provider switched off, nothing is read or sent and the account shows `PROVIDER_DISABLED`; once it is on, the poll goes on from the cursor (D225) |
| BR-COM-015 | **Attachments** (D200). The message is stored with the names of its files; a job downloads each one into Files (`RECEIVED`), 5 attempts, then a member may ask again. It downloads only when `CLEAN`; one that is not kept stays listed with the reason. Files to send are uploaded, or copied from the clean files of linked records or the open record. They are sent only when all are `CLEAN` and within the mailbox's limit. Owners and Admins may delete a file from an email. Files of an email never sent go after 24 hours |
| BR-COM-016 | **No IMAP/SMTP** with a customer-typed server in the first release (D133, communication review question 6): it would let a customer make Folio connect anywhere (C4) |
| BR-COM-017 | **Permissions** (Tenancy catalogue additions): `conversations.read` (all roles; what is visible comes from BR-COM-006), `conversations.reply` (all roles), `mailbox.connect` (all roles, personal only), `inboxes.manage` (Owner, Admin), `templates.manage` (Owner, Admin, Manager). Delegable to automation: `conversations.reply` is **not** delegable (sending customer email by rule stays `[OPEN]`, architecture §13 question 11) |

Audited actions: `channel-account.connected`, `.disconnected`, `inbox.created`, `.updated`, `.deleted`, `inbox.member-added`, `.member-removed`, `conversation.assigned`, `conversation.status-changed`, `conversation.linked`, `.unlinked`, `message.sent` (IDs and recipient count, never body or addresses), `template.created`, `.updated`, `.deleted`. Inbound messages are not audited (they are data, not actions).

## F. Database design

All tables: `workspace_id`, composite tenant keys, RLS on `app.workspace_id`, migrations that only add. Every list query also applies the conversation scope (BR-COM-006).

| Table | Key columns and rules |
|---|---|
| `channel_accounts` | `id`, `connection_id` (composite FK to INT, unique), `channel_type`, `kind`, `owner_membership_id` (set exactly when `PERSONAL`), `address` (normalized), `display_name`, `status` (`ACTIVE`, `PAUSED`, `DISCONNECTED`), `created_at`, `version` |
| `inboxes` | `id`, `name`, `team_id` (nullable), `assignment_strategy`, `round_robin_cursor` (membership ID), `created_at`, `version` |
| `inbox_channels` | PK `(workspace_id, channel_account_id)`, `inbox_id` |
| `inbox_members` | PK `(workspace_id, inbox_id, membership_id)` |
| `conversations` | `id`, `channel_account_id`, `inbox_id` (nullable for personal accounts not in an inbox), `subject` (≤ 500), `status`, `matched` (false while in the unmatched list), `assignee_membership_id`, `last_message_at`, `external_thread_id`, `created_at`, `version`; index `(workspace_id, inbox_id, status, last_message_at desc)` |
| `conversation_participants` | `conversation_id`, `role` (`FROM`, `TO`, `CC`), `address` (normalized), `display_name` (≤ 200); unique per conversation and address |
| `conversation_links` | `id`, `conversation_id`, `contact_id`, `lead_id`, `company_id` (exactly one set, composite FKs), `origin` (`AUTO`, `MANUAL`), `created_by_membership_id` |
| `conversation_assignments` | Append-only: `conversation_id`, `from_membership_id`, `to_membership_id`, `actor_kind` (`MEMBER`, `SYSTEM`), `actor_id`, `at` |
| `messages` | `id`, `conversation_id`, `direction` (`INBOUND`, `OUTBOUND`), `visibility` (`EXTERNAL`, `INTERNAL`), `external_message_id` (unique per account when set), `rfc_message_id`, `in_reply_to`, `from_address`, `from_name`, `to_addresses`, `cc_addresses` (at most 500 together, D174), `sent_at`, `subject`, `body_html` (sanitized, ≤ 1 MiB, D179), `body_text` (≤ 192 KiB, D174), `truncated`, `status` (outbound only), `author_membership_id`, `idempotency_key`, `failure_code` (exactly while `FAILED`), `attempted_at`, `created_at`. Append-only except the outbound sending state. An `INTERNAL` message has an author and never a status or provider ID (check, D175) |
| `message_attachments` | `id`, `message_id` (null while the email is written), `file_id` (FIL; emptied when the file goes), `position`, `name` (≤ 200), `size`, `external_id` (the provider's, received only), `state` (`WAITING`, `STORED`, `REFUSED`, `TOO_LARGE`, `NO_ROOM`, `FAILED`), `attempts`, `next_attempt_at`, `created_by_membership_id` (files to send only), `created_at` |
| `message_delivery_events` | Append-only: `message_id`, `event` (`SENT`, `DELIVERED`, `BOUNCED`, `FAILED`), `code`, `at` |
| `channel_identities` | Reserved for messaging channels: provider-scoped identifiers linked to a contact or lead (communication review C8). Created in the first messaging chore, not in M18 |
| `message_templates` | `id`, `name`, `subject`, `body`, `visibility`, `owner_membership_id`, `created_at`, `version` |
| `channel_sync_states` | `channel_account_id`, `cursor` (opaque, ≤ 2 KiB), `last_success_at`, `last_error_code`, `last_error_at`, `lag_seconds`, `next_reconcile_at` |

Search: `subject` and the first 100,000 characters of `body_text` are searchable by whole words through a generated `tsvector` column, inside the conversation scope. Analytics search has a "Conversations" group (D180).

Purger (B2 `purge`): all COM tables, after attachment files are purged by Files. B2 `merge` participant: re-points `conversation_links` (and later `channel_identities`). B2 `timeline-source` participant for ENG.

## G. API

YAML in `docs/openapi/modules/communication.yaml` at chore time.

| Operation ID | Method and path | Permission | Notes |
|---|---|---|---|
| `listChannelAccounts`, `getChannelAccount` | `/{workspaceId}/channel-accounts…` | Own personal accounts; all shared for Owner, Admin | Health included |
| `listMailboxProviders` | GET `/{workspaceId}/channel-accounts/providers` | `mailbox.connect` | The mailbox providers set up on this server (D173) |
| `startMailboxConnection` | POST `/{workspaceId}/channel-accounts/connect` | `mailbox.connect` (personal) or `integrations.manage` (shared) | `{provider, kind}` → INT OAuth start (BR-INT changes in §H) |
| `pauseChannelAccount`, `resumeChannelAccount`, `disconnectChannelAccount` | POST `…/{accountId}/pause` etc. | Owner of a personal account; `integrations.manage` for shared | Disconnect revokes through INT |
| `listInboxes`, `createInbox`, `updateInbox`, `deleteInbox`, `setInboxMembers`, `setInboxChannels` | `/{workspaceId}/inboxes…` | read: any member (own inboxes); write: `inboxes.manage` | 409 `INBOX_HAS_CONVERSATIONS` on delete with open conversations |
| `listConversations` | GET `/{workspaceId}/conversations` | `conversations.read` | `inboxId?`, `accountId?`, `status?` (comma list), `assignee? (me, none, id)`, `matched?`, `recordType?`, `recordId?`, `q?`, `cursor?` |
| `countConversations` | GET `/{workspaceId}/conversations/counts` | `conversations.read` | Mine, unassigned, unmatched and open, not closed; `inboxId?`, `accountId?` (D175) |
| `getConversation` | GET `/{workspaceId}/conversations/{id}` | Scope | Latest 50 messages, participants, links, suggestions, assignees, history, `canWork` |
| `listConversationMessages` | GET `/{workspaceId}/conversations/{id}/messages` | Scope | Messages before the latest 50: `before` (D175) |
| `assignConversation`, `setConversationStatus` | POST `…/{id}/assign`, `/status` | Scope and inbox membership | `expectedVersion`; 400 `ASSIGNEE_NOT_ALLOWED` |
| `linkConversation`, `unlinkConversation` | POST, DELETE `…/{id}/links…` | Scope and record visibility | |
| `createLeadFromConversation` | POST `…/{id}/create-lead` | `leads.create` and scope | Lead input as Leads §G; links on success |
| `addConversationNote` | POST `…/{id}/notes` | Scope | `{body}` plain text ≤ 10,000 |
| `sendReply` | POST `…/{id}/messages` | `conversations.reply` and scope | `{fromAccountId, to, cc?, subject?, body, attachmentIds?}`; `Idempotency-Key`; 202 `QUEUED`; 403 for a mailbox the caller may not use, 409 `ACCOUNT_INACTIVE` (D176), `ATTACHMENT_NOT_READY` (D200), `PROVIDER_DISABLED` (D225) |
| `listSendingAccounts` | GET `/{workspaceId}/channel-accounts/sending` | `conversations.reply` | The mailboxes the caller may send from (D176), each with `maxAttachmentBytes`; 0 when files can't be sent |
| `sendNewEmail` | POST `/{workspaceId}/conversations` | `conversations.reply` | Same, plus `recordType`, `recordId` to link |
| `retryMessage` | POST `/{workspaceId}/messages/{id}/retry` | Author or Owner/Admin | 409 `MESSAGE_NOT_FAILED` unless `FAILED`, or when it bounced |
| `getMessageBody` | GET `/{workspaceId}/messages/{id}/body` | Scope | Sanitized HTML for the sandboxed frame, CSP headers; `images=show` loads remote images; 404 without HTML (D179) |
| `uploadEmailAttachment` | POST `/{workspaceId}/email-attachments` (multipart, one file) | `conversations.reply` | 201; checked as Files checks. No idempotency key: a repeat adds another file, which goes after 24 hours (D200) |
| `copyFileToAttachment` | POST `…/email-attachments/from-file` | `conversations.reply` and sight of the file | `{fileId}`, a file of a record or a quote PDF; 201; 409 `FILE_NOT_CLEAN` |
| `getEmailAttachment` | GET `…/email-attachments/{attachmentId}` | Scope; before sending, only who added it | Status, and `fileId` once it can be downloaded with Files' `downloadFile` |
| `deleteEmailAttachment` | DELETE `…/email-attachments/{attachmentId}` | Before sending, who added it; then Owner, Admin | 204 |
| `retryEmailAttachment` | POST `…/email-attachments/{attachmentId}/retry` | `conversations.reply` and scope | 202; 409 `ATTACHMENT_NOT_FAILED` |
| `listTemplates`, `createTemplate`, `updateTemplate`, `deleteTemplate`, `renderTemplate` | `/{workspaceId}/message-templates…` | read: any member; shared write: `templates.manage` | `renderTemplate` previews with a record, flags unavailable fields |

Intake is Integrations' per-provider hook (`/hooks/p/{provider}`) through B6 and B7; COM consumes `delivery-received` for the `mailbox` capability and runs polling jobs through the adapter ports. Breaking-change assessment: new operations only.

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| INT: connections with capability `mailbox`; `principalFor`; ports `InboundSync`, `OutboundSend`, `WebhookVerifier` implemented by adapters in `adapters/email/<provider>/`; `delivery-received` consumer registration; revoke on disconnect | Sync and send (P2, P3) |
| CUS `findActiveContactIdsByEmail`, LEA `duplicateLeadIds` (exists, D121) | Resolution (IDs only, BR-COM-003) |
| CUS, LEA, SAL `assertVisible`; TEN `visibilityScope`, `assertActiveMember` | Conversation scope, links |
| LEA `create` (member command) | BR-COM-011 |
| FIL `FileIntake` (`store`, `register`, `open`, `release`), `Files`, `statusOf`; COM registers the parent `MESSAGE` | Attachments |
| ENG B2 `timeline-source` port | Messages on timelines (ENG stays below COM) |
| PLT B4, B5 via INT, B6, B7, §20 signals, jobs, B2; AUD `append` | |

| Offered | Purpose |
|---|---|
| `EVT-communication.message-received.v1` (`conversationId`, `messageId`, `inboxId`, `matched`, `assigneeMembershipId`, `newConversation`) | NTF (`CONVERSATION_REPLY` to the assignee, not for a new conversation), AUT (S9) |
| `EVT-communication.conversation-assigned.v1` | NTF (`CONVERSATION_ASSIGNED`), AUT |
| B2 kind `conversation-assignment-policy` (defined with M20, D175) | AUT registers rule-based assignment later; the default strategy runs when none is registered |
| Consumer of `EVT-tenancy.membership-deactivated.v1` (promoted with COM as consumer) | BR-COM-001 |

**Changes to other modules (proposed with D133):** Integrations: BR-INT-002 allows any member to connect a `PERSONAL` connection of a provider with the `mailbox` capability for themself; the connection is visible to its owner and to Owners and Admins, who may disconnect it. Customers: `findActiveContactIdsByEmail` system lookup. Tenancy: the five permissions of BR-COM-017. Event catalog: the three events above.

## I. Security

**Threats** (threat-model section 3m on acceptance):

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-130 | I | A member's private mail is stored in the shared CRM | Matched-only on personal accounts; unmatched discarded before any write; ledger row only for its retention | AC-COM-004 | Low |
| TM-131 | I | A conversation is seen by a member outside its inbox and links | One conversation scope in every list, count, search, timeline and signal | AC-COM-008, AC-COM-009 | Low |
| TM-132 | T | Script in an email body runs in Folio | Allowlist sanitization on write, sandboxed frame without scripts, CSP, remote images blocked | AC-COM-018 | Low |
| TM-133 | I | Remote images or links track readers | Images blocked until allowed per message; no tracking of our own sends | AC-COM-018 | Low |
| TM-134 | T | An internal note is sent to a customer | Separate command with no send path; the send job refuses `INTERNAL` | AC-COM-013 | Low |
| TM-135 | E | A member sends as a shared address or another member's mailbox they may not use | From-account checked against inbox membership or personal ownership at queue and send time | AC-COM-011 | Low |
| TM-136 | S | Forged mailbox notifications inject messages | Provider verifier on intake; messages always fetched from the provider by the adapter, never taken from the notification | AC-COM-005 | Low |
| TM-137 | T | Template merge fields inject content or read other records | Closed list, values escaped, resolved only from records the sender can see | AC-COM-014 | Low |
| TM-138 | D | A huge mailbox or message floods storage or the queue | History window, body cap, per-provider queues and breakers | AC-COM-019 | Medium until the limits are measured |

## J. UI and UX

Mockups: [inbox.html](../../../design/mockups/inbox.html) (conversation list, thread, composer, side panel, unmatched list) and [settings-inboxes.html](../../../design/mockups/settings-inboxes.html) (inboxes, mailboxes, templates).

| View | Where | Content |
|---|---|---|
| Inbox | `/w/{workspaceId}/inbox`, new sidebar item under Workspace | List: View (Mine, Unassigned, Unmatched, All open, Closed), Inbox and search above the conversations (sender, subject, snippet, time, assignee, linked record). Conversation: thread with messages, their files and notes, composer with template picker and files, and details with assignment, status, linked records and suggested people and companies, beside the thread from 1600 px and above it below. Under 1024 px the list and the conversation take turns (D175) |
| Record conversations | "Emails" tab on contact, lead, company and deal pages | Conversations linked to the record that the viewer may see, and "New email". A deal shows those of its contacts (D180) |
| Mailboxes | Settings → Inboxes (Owners, Admins) and "My mailbox" in the user menu | Connect, health, pause, disconnect; for personal accounts a plain statement of what is and is not stored |
| Inboxes | Settings → Inboxes | Name, team, members, mailboxes feeding it, default assignment |
| Templates | Settings → Inboxes and My mailbox, "Email templates" (D176) | Shared and own templates; editor with merge-field picker and preview |

States per ui-ux §10. A failed send shows on the message with the reason and Retry. Remote images show a bar "Images are hidden to protect your privacy. Show images".

## K. Non-functional

| Item | Target (proposed) |
|---|---|
| Inbound message to visible conversation | p95 under 60 s with push, under 6 minutes by polling |
| Conversation list (50 rows) inside the scope | p95 under 200 ms on 100,000 conversations |
| Send queue to `SENT` | p95 under 30 s when the provider is healthy |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-COM-001 | Integration | Accounts, inboxes, members, channels, permissions, deactivated owner, disconnect |
| TC-COM-002 | Integration | Inbound pipeline with a fake adapter: resolution outcomes, discard on personal accounts, threading, repeats, links, unmatched list |
| TC-COM-003 | Integration | Conversation scope across inbox membership, links, personal accounts, roles, departments and shares; counts and search |
| TC-COM-004 | Integration | Assignment, round robin under concurrency, status, history, events |
| TC-COM-005 | Integration | Sending: from-account rules, state machine, idempotency, retry, internal-note refusal, delivery events out of order |
| TC-COM-006 | Unit | Sanitizer allowlist and fixtures, template rendering and escaping, merge-field list |
| TC-COM-007 | Contract | Port contract suite run against the fake and each email adapter, with a fake provider server |
| TC-COM-008 | Browser | Inbox, thread, composer, notes, unmatched list, record tab, settings; states; 390 and 1440 px; keyboard |
| TC-COM-009 | Integration | Attachments through Files, timeline participant, lead from conversation, merge and erasure |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-COM-001 to AC-COM-022, AC-COM-033 and AC-COM-034.

## M. Plan (milestone M18; chores in the [roadmap](../../implementation-plan.md#m18--conversations))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M18-C01 | Accounts, inboxes, members and channels; personal connections in Integrations; permissions; Settings → Inboxes | AC-COM-001–002, 020 | M17 done |
| M18-C02 | Inbound pipeline with the fake adapter: ledger consumer, normalization port, resolution, threading, links, unmatched list, sync state | AC-COM-003–007, 019 | M18-C01 |
| M18-C03 | Conversation scope, inbox UI, assignment, status, notes, lead from conversation, events and signals | AC-COM-008–010, 012–013, 021 | M18-C02 |
| M18-C04 | Sending, templates, composer | AC-COM-011, 014–015 | M18-C03 |
| M18-C05 | Gmail adapter (inbound, outbound, verifier) | AC-COM-016 | M18-C04; Gmail verification note approved |
| M18-C06 | Microsoft 365 adapter | AC-COM-017 | M18-C04; Microsoft verification note approved |
| M18-C07 | Sanitized rendering, attachments, record Emails tab and timeline, search, merge and erasure | AC-COM-018, 022 | M18-C03, M17-C02 |

## N. Readiness

**Proposed.** M18-C01 to C04 and C07 are ready once accepted and M17 is done. M18-C05 and C06 each wait for their provider's verification note (P4 in the [post-MVP plan](../../implementation-plan.md#start-now-no-specification-needed)) and its app registration (P2, P3).

`[OPEN]`: body and history limits (proposed 1 MiB and 30 days); provider verification notes; the messaging channel after email (D20); live chat's visitor boundary; whether automation may send customer email (architecture §13 question 11).

## Expansion: WhatsApp channel and templates, proposed (D141)

Status: **Proposed 2026-12-21 (D141, expansion batch D138). Accepted 2026-12-21 (D150).** It adds the first CAP-054 adapter; Messenger and live chat stay out.

### In plain terms

An Admin connects the company's WhatsApp Business number. Customer messages arrive in a Folio inbox like email does, linked to the contact or lead with that phone number. Members reply freely for 24 hours after the customer's last message. After that, WhatsApp only allows **approved templates**, which Admins write in Folio and submit to Meta for approval. Folio records who agreed to receive WhatsApp messages (consent), and Marketing uses the same record.

### Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-COM-017 | An Owner or Admin connects a WhatsApp Business number through an Integrations connection and adds it to an inbox | M25 |
| REQ-COM-018 | Inbound WhatsApp messages (text, image, document, audio, location) arrive through the inbound ledger and are threaded per customer number into conversations, matched to contacts and leads by phone | M25 |
| REQ-COM-019 | Members reply with free text and attachments only inside the 24-hour customer service window; outside it only with an approved template | M25 |
| REQ-COM-020 | Owners, Admins and Managers create WhatsApp templates with category, language, body, variables and buttons, submit them for approval, and see their status | M25 |
| REQ-COM-021 | Each contact and lead has a consent state per channel (email, WhatsApp) with source and time; members record it, unsubscribe links and "STOP" replies change it | M25 |
| REQ-COM-022 | Delivery and read receipts update each message's state; failures show the provider's reason | M25 |

### Rules

| ID | Rule |
|---|---|
| BR-COM-018 | **Provider**: WhatsApp Business Platform (Cloud API) by Meta, connected with Meta's embedded signup through an INT connection with the `messaging` capability. A verification note is required before the adapter chore (`[OPEN]`) |
| BR-COM-019 | **Matching**: the sender's number in E.164 matches a contact or lead phone after normalization (libphonenumber rules, workspace default region). No match → the inbox's unmatched list (a business number is a shared account) |
| BR-COM-020 | **Window**: `window_ends_at = last inbound at + 24 h` per conversation. A free-form send after it returns 409 `WINDOW_CLOSED` and the composer offers templates |
| BR-COM-021 | **Templates**: name `[a-z0-9_]` 1–512; category `MARKETING`, `UTILITY` or `AUTHENTICATION`; body ≤ 1,024 with numbered variables mapped to closed merge fields; ≤ 3 buttons. States `DRAFT → PENDING → APPROVED / REJECTED`, `APPROVED → PAUSED / DISABLED` as reported by the provider. Approved templates are read-only; edits make a new template |
| BR-COM-022 | **Consent** (`channel_consents`): `SUBSCRIBED`, `UNSUBSCRIBED`, `UNKNOWN`; changes keep source (`MEMBER`, `FORM`, `IMPORT`, `UNSUBSCRIBE_LINK`, `KEYWORD`, `BOOKING`, `MERGE`, `CONVERSION`) and time; history is append-only. Details: [Consent](#consent). An inbound "STOP" (configurable keywords) sets WhatsApp `UNSUBSCRIBED`. Starting a conversation with a template needs `SUBSCRIBED` |
| BR-COM-023 | **Media**: received and sent media go through Files (scan, types); size limits are the provider's (proposed checks: 16 MiB media, 100 MiB documents) |
| BR-COM-024 | **Permissions**: existing conversation permissions; `templates.manage` gains WhatsApp templates; `consent.write` (all roles within record visibility) |

### Database

`whatsapp_templates` (`id`, `workspace_id`, `channel_account_id`, `name`, `category`, `language`, `components` jsonb, `variable_map` jsonb, `status`, `provider_template_id`, `reason`, `version`); `channel_consents` (`id`, `workspace_id`, exactly one of `contact_id` and `lead_id`, `channel`, `status`, `source`, `changed_by_membership_id`, `changed_at`, `version`; unique per person and channel; no row means `UNKNOWN`); `channel_consent_events` (the history: same person, `channel`, `status`, `source`, member and time; rows are only added); `conversations.window_ends_at`. Channel `WHATSAPP` added to `channel_accounts.kind` and `messages.channel`.

### API

| Operation ID | Method and path | Permission |
|---|---|---|
| `connectWhatsApp` | Integrations connect flow, provider `meta-whatsapp` | Owner, Admin |
| `listWhatsAppTemplates`, `saveWhatsAppTemplate`, `submitWhatsAppTemplate` | `/{workspaceId}/whatsapp-templates…` | `templates.manage` (list: `conversations.reply`) |
| `sendMessage` (existing) | adds `templateId` and `variables` | `conversations.reply`; 409 `WINDOW_CLOSED`, 409 `NO_CONSENT` |
| `getConsent` | GET `/{workspaceId}/{personType}/{recordId}/consent`, `personType` is `contacts` or `leads` | `contacts.read` or `leads.read`; 404 when the record is not visible |
| `setConsent` | PATCH, same path: `changes` (1–2, each channel once) of `channel`, `status`, `expectedVersion` | `consent.write` and sight of the record; 409 `VERSION_CONFLICT`, `RECORD_ARCHIVED`, `LEAD_CONVERTED` |
| `receiveWhatsAppWebhook` | POST `/webhooks/meta-whatsapp` | Provider signature, B7 |

Offered to Marketing: `consentOf`, `setConsent`, `sendWhatsAppTemplate`. Registers with Leads through the B2 kind `lead-conversion`, and with the contact merge. Offered to Support through the B2 kind `conversation-observer`: `onPublicReply`, `onInboundMessage`.

### Consent

| Case | Behaviour |
|---|---|
| A member's change | Applies to the state the member saw (`expectedVersion`, 0 when nothing is recorded); all changes of one request save together. The same state again adds no history. Each change is audited as `consent.changed` |
| A system change (`setConsent` in process) | Always applies; follows a merged contact to its survivor and a converted lead to its contact. `consentOf` reads in the same way, so an unsubscribe counts whichever record a caller asks about |
| Archived or merged contact, converted lead | Read only. A converted lead's consent is recorded on the contact |
| Contact merge | Per channel the stricter state wins: `UNSUBSCRIBED`, then `SUBSCRIBED`, then `UNKNOWN`. Both histories are kept. Undo restores both contacts, and is refused when a state that the merge moved or compared changed since. An answer given since on a channel the other contact never answered stays with the survivor |
| Lead conversion | The lead's state goes to the contact in the same transaction, by the same order; the lead keeps its own history, and its panel says so and links to the contact |
| History shown | The latest 50 changes; `hasOlder` says there are more |
| Conversations closed by plan or flag | The panel is hidden and both operations are refused; the data stays |
| `[OPEN]` | Whether a form, import or booking may replace `UNSUBSCRIBED`; whether `UNKNOWN` may get email (W10) |

### Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-168 | S | Forged webhook injects messages | Provider signature, inbound ledger, idempotent by message ID | AC-COM-024 | Low |
| TM-169 | R | Messages sent to people who said stop | Consent checked at send; STOP keyword handling | AC-COM-030 | Low |
| TM-170 | T | Malicious media reaches members | Files scan and types | AC-COM-026 | Medium |
| TM-171 | I | Unmatched numbers expose private chats | Business numbers only (shared); unmatched list limited to inbox members | AC-COM-025 | Low |

### UI

Mockups: [inbox-whatsapp.html](../../../design/mockups/inbox-whatsapp.html) (conversation, window banner, template picker) and [settings-templates.html](../../../design/mockups/settings-templates.html) (email and WhatsApp templates with approval status).

### Tests

| ID | Level | Covers |
|---|---|---|
| TC-COM-010 | Integration | WhatsApp adapter with a fake provider: connect, webhooks, threading, matching, media, receipts |
| TC-COM-011 | Integration | Window rule, template sends, consent checks and STOP |
| TC-COM-012 | Integration | Templates: validation, submit, status sync, read-only when approved |
| TC-COM-013 | Browser | WhatsApp conversation, window banner, template picker, templates settings, consent on a contact; 390 and 1440 px |

Criteria: AC-COM-023 to AC-COM-032 in [acceptance criteria](acceptance-criteria.md#expansion-whatsapp-channel-and-templates-proposed-d141).

### Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M25-C01 | Consent records and history; contact and lead consent panel | AC-COM-029 | M24 done |
| M25-C02 | WhatsApp adapter: connect, inbound, threading, matching, media, receipts, window, replies | AC-COM-023–028 | M25-C01; verification note; Meta business verification |
| M25-C03 | WhatsApp templates, template sends, STOP keyword; screens | AC-COM-030–032 | M25-C02 |
