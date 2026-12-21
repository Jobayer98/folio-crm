# Communication channels: design review and reconciliation

> **Archived 2026-12-21 (D149).** Kept as a record. Do not plan or build from it: the [implementation plan](../implementation-plan.md) and the module specifications are current.

Status: Proposed 2026-12-20 (design session P9-S0b, REVIEW). Owner answered questions 1 to 5 (D113, D114). Not approved. Writes no code, migrations or infrastructure, and edits no approved document. Input for session S7 (MOD-COM).
Purpose: review the owner's communication design (images 7–16 and three code sketches of 2026-12-20) against the [post-MVP architecture](../architecture/post-mvp-architecture.md) §7.4 and D112, and reconcile the two into one model for the S7 specification.
Depends on: [post-MVP architecture](../architecture/post-mvp-architecture.md) (§2, §4, §7.1–§7.4, §9.1), [communication lifecycle](../workflows/communication-lifecycle.md), [module registry](../architecture/module-registry.md), [scope](../product/scope.md) CAP-050 to CAP-054, [lead-capture plan](lead-capture-design-review.md), decisions D105, D106, D110, D112.

## In plain terms

The owner's design and the architecture document describe the same system: one message model for every channel, channel accounts kept separate from business inboxes, an adapter per provider found through a registry, a capability list per channel instead of channel-specific code, every inbound message saved before it is processed, and events so other modules can react. The owner's design adds detail the document lacked (participants, assignment history, delivery events, external identities, live chat), and most of it is adopted here.

Six points need changes or an owner decision before S7:

1. **Private mail.** "Find or create" on every inbound message would store a member's private email in the shared CRM. D112 keeps only matched mail from personal mailboxes (C1).
2. **Leads cannot listen to Conversations.** Leads sits below Conversations, so a Leads module reacting to a conversation event breaks the dependency rule. The "unknown sender becomes a lead" rule belongs in Conversations or Automation (C2).
3. **Who may read a conversation** is not yet defined: inbox membership, record visibility, or both (C3).
4. **IMAP/SMTP with a customer-typed server address** lets a customer make Folio connect anywhere (C4).
5. **Live chat** puts a Folio script on customer websites, a public boundary the architecture document had avoided (C5).
6. **Real-time updates** (WebSocket or SSE) are a new network boundary and need an architecture decision (C6).

## 1. What matches

| Owner's design | Architecture document | Verdict |
|---|---|---|
| Channel → provider → account (image 16) | Provider registry and connections in MOD-INT; a communication account sits on a connection (§7.1, §7.4) | Match |
| Channel accounts separate from business inboxes (image 8) | `communication_accounts` and `inboxes` as separate entities (§7.4) | Match; the owner's `inbox_channels` join table is adopted |
| One common message model, no `whatsapp_messages` tables (image 10) | "Channel-neutral model" (D112) | Match |
| Communication service depends only on the adapter contract; registry resolves the provider (image 11) | P2, P3, strategy registry (§3) | Match |
| Capability-driven UI (image 12) | "Capability descriptor per channel" (§7.4) | Match; the provider facts in the table must be verified (C10) |
| Gateway → durable storage → worker → adapter → resolution → persist with outbox (image 13) | B6 → B7 → job → adapter → match → message (§7.4 diagram) | Match. "Persist message and outbox event in one transaction" is exactly the existing outbox rule |
| Do not merge contacts by name; verified identities or staff-confirmed links only (image 14) | "Matching never creates records silently"; exact normalized address or phone (§7.4) | Match |
| Domain events consumed by automation, analytics and notifications (image 15) | Outbox events with named consumers (D28) | Match, except for Leads (C2) |
| Separate tables for delivery events and assignment history (images 9–10) | Message sending state machine (§7.4) | Owner's design is more complete; adopted |

## 2. Findings, highest risk first

| # | Risk | Finding | Evidence | Recommendation |
|---|---|---|---|---|
| C1 | High | **Personal mail would enter the shared CRM.** The pipeline step "Contact resolution: find or create external identity", followed by "find existing thread or create one", stores every inbound message. For a synced personal mailbox, that means private mail | Image 13; D112; architecture §13 question 3 | Resolution has three outcomes, chosen by the account's kind: **matched** (store it and link it); **unmatched on a shared inbox or channel** (store it in the unmatched queue); **unmatched on a personal mailbox** (discard it without storing, unless the member shares the thread). Pending the owner's answer to §13 question 3 |
| C2 | High | **Leads reacting to a Conversations event breaks the dependency direction.** Leads (MOD-LEA) sits below Conversations (MOD-COM). If Leads consumes `EVT-communication.*`, a lower module depends on a higher module's contract | Image 15 ("the lead module can create a lead based on configured business rules"); module registry §4 | Keep the intent (COM does not need to know how leads are made) and move the rule up. Two options: (a) a member clicks "Create lead" in the unmatched queue, and COM calls Leads' public create command (COM is above LEA, so this is allowed); (b) an Automation rule (AUT, above COM) with the action "create lead from conversation". Option (a) first; (b) arrives with W4. Whether unknown senders create leads automatically is a business rule for the owner (communication lifecycle `[OPEN]`) |
| C3 | High | **The visibility rule is not defined.** `inbox_members` grants access by inbox. The document adds "anyone who can see a linked record". The design gives no rule for how the two combine, or for personal-mailbox conversations | Image 9 (`inbox_members`); image 7 "Authorization"; architecture §7.4 "Visibility" `[OPEN]` | Proposal for S7: a member sees a conversation if they are a member of its inbox, **or** the conversation is linked to a record they can see **and** its inbox is not marked private. Personal mailboxes are private: they are visible only through linked records the owner shares. Every list goes through one `conversationScope(actor)`, in the same way records use `visibilityScope`. Owner decision |
| C4 | High | **IMAP/SMTP accounts with an arbitrary server enable SSRF.** The "Other provider: IMAP/SMTP" option (image 16) means connecting to a host the customer types in, with a password. B4 allows only hosts from the provider's descriptor, never from user input, and IMAP/SMTP are not HTTP | Image 16; architecture §4 B4 (D110) | Out of the first release. If it is needed later, it requires its own client with the same IP checks as B4 (no private, loopback, link-local or metadata addresses; TLS required), app passwords only, and a separate decision |
| C5 | High | **Live chat is a new public trust boundary** that the architecture document does not cover. A widget on customer websites is the "script that injects code into customer websites" that §8.1 rejected for forms. Anonymous visitors post messages, so spam, flooding and visitor impersonation become risks | Images 7, 12, 14 (`visitor_789`); architecture §8.1, §10 | Keep it in CAP-054, but give it its own threat-model section before S7 is accepted: a hosted iframe served from a separate origin (not a script with access to the page), a signed visitor token bound to the widget, allowed origins, per-visitor and per-widget limits, strict size limits, no file upload until FIL scanning exists. Schedule it after email and one messaging channel |
| C6 | Medium | **Real-time push is a new network boundary.** The last step of image 13 uses WebSocket or SSE. AGENTS.md requires an architectural decision before a new network boundary; NTF currently plans polling with server push left `[OPEN]` | Image 13; architecture §7.3; AGENTS.md "Module boundaries" | Proposed decision: **SSE** for signed-in members, used only as a "something changed, refetch" signal carrying IDs, never record content (so visibility is still checked on the refetch), behind the same endpoint as polling, with polling as the fallback. Live-chat visitors use the same mechanism under their visitor token. Needs a decision before S7 |
| C7 | Medium | **`metadata: Record<string, unknown>` lets provider data into the core.** Anything an adapter puts there leaks provider models past the anti-corruption layer and is hard to redact on erasure | Pasted `Message` interface; P3 | Replace it with typed, optional fields the capability descriptor declares (for example `subject`, `threadKey`, `inReplyTo`), each defined in code (P6). Raw payloads stay only in B7 for its bounded retention period |
| C8 | Medium | **`contact_identities` overlaps Customers' data and must survive merge and conversion.** Email and phone are already on contacts and leads (owned by CUS and LEA). Copying them into a COM table creates a second source that drifts. Identities must also follow a contact merge (CAP-034) and a lead conversion | Image 14; module registry (CUS owns contacts); architecture §6.3 merge participants | COM owns `channel_identities` only for **provider-scoped identifiers** (Messenger page-scoped IDs, WhatsApp numbers on a business account, chat visitor IDs), each with its account scope, linked to a contact **or** a lead. Email and phone matching calls Customers and Leads lookups and copies nothing. COM registers a `merge` participant (D106). Conversion re-points links: Leads emits `lead.converted` and COM consumes it (COM is above LEA, so this is allowed) |
| C9 | Medium | **A conversation has one `contact_id`.** That doesn't cover a lead who has not converted, a company, a group email thread, or a sender who is not yet known | Image 9 (`Conversation.contact_id`) | Use `conversation_links` (document §7.4): one row per linked contact, lead or company, with typed nullable foreign keys and a check that exactly one is set. Keep `conversation_participants` (owner's design) for the people in the thread |
| C10 | Medium | **The capability table states provider facts that have not been verified.** Examples: WhatsApp messaging windows and templates, Messenger read receipts and typing indicators, "Limited" read receipts for email | Image 12; architecture §7.4 last bullet; charter "Verification" | Keep the *columns* as the capability descriptor. The *values* come from S7's verification notes, with links and dates, and are stored on each adapter's descriptor, never in this table |
| C11 | Medium | **Routing could produce two engines.** `routing_rules` in COM next to lead routing in AUT gives two condition languages and two round-robin implementations | Image 9 (`routing_rules`); architecture §9.1, P5 | COM owns **inbox routing** (CAP-052): which inbox an account feeds, plus a per-inbox default (unassigned, or round robin among inbox members). Conditions, if any, are filter trees evaluated by B8 (P5). Rule-based assignment comes later through a `conversation-assignment-policy` port that COM defines and AUT registers, the same pattern as leads (§9.1). The first release needs no `routing_rules` table |
| C12 | Medium | **Attachments involve a network call and a malware scan.** Downloading media from a provider inside the "persist message" transaction breaks BR-PLT-002, and showing a file before it is scanned is unsafe | Image 10 (`message_attachments`); architecture §7.2 | The message is persisted with attachment placeholders. A separate job downloads each file through B4 into the Blob store (B3) and registers it with FIL. It is shown only when FIL marks it `CLEAN`. `message_attachments` links a message to a FIL file ID; FIL owns the file metadata |
| C13 | Low | **`internal` messages overlap notes.** Message `visibility: "internal"` (team notes inside a thread) duplicates Engagement's note activities, and an internal note must never be sent | Pasted `Message`; architecture §7.4 "Messages stay separate from activities" | Keep internal notes inside conversations, because they belong to the thread, but create them only through a separate command that has no send path. The outbound job refuses any message that is not `external` (tested). They are not mirrored into activities |
| C14 | Low | **Some tables belong elsewhere.** `communication_channels` is a closed list of channel types and belongs in code (P6). `webhook_events` is B7 (Platform), and `outbox_events` already exists (Platform §7) | Image 10 | Drop `communication_channels` (channel type is an enum on the account). Reuse Platform's tables |
| C15 | Low | **Delivery receipts arrive out of order.** A "delivered" receipt can arrive after "read" | Image 9 (`Message Delivery Events`) | `message_delivery_events` is append-only. `messages.status` moves forward only (`QUEUED → SENT → DELIVERED → READ`, or `FAILED`), so a late "delivered" after "read" is recorded but does not move the status back |
| C16 | Low | **`MessageContent` is unbounded.** HTML, a template with no parameters, and an `unsupported` reference to a payload that retention will delete | Pasted `MessageContent` | HTML is sanitized with an allowlist on write and rendered in a sandboxed frame (§7.4). `template` carries `{templateId, params}`, with parameters from the closed merge-field list (CAP-053). `unsupported` stores a type label and a placeholder text, not a reference to the raw payload. Size limits per part and per message are `[OPEN]` for S7 |
| C17 | Low | **The folder tree** uses the same four-layer `modules/` layout as the lead-capture design | Pasted tree; lead-capture plan F12 | Same answer: `apps/api/src/communication/` with `adapters/<channel>/<provider>/` (§4 below) |

## 3. Reconciled model for S7

| Table | Owner | From | Notes |
|---|---|---|---|
| `channel_accounts` | COM | Owner (`channel_accounts`) and doc (`communication_accounts`) | `channel_type` enum (EMAIL, WHATSAPP, MESSENGER, LIVE_CHAT), `kind` (PERSONAL or SHARED), `connection_id` (INT; null for live chat), status. Credentials stay in INT |
| `inboxes` | COM | Both | Name, optional `team_id` (TEN), default assignment strategy. No privacy flag (D114) |
| `inbox_channels` | COM | Owner | Which accounts feed which inbox |
| `inbox_members` | COM | Owner | Membership IDs (composite FK to TEN memberships) |
| `conversations` | COM | Both | `inbox_id`, `channel_account_id`, status, current assignee, last message time, `version` |
| `conversation_participants` | COM | Owner | Customer, member or external participant; normalized address |
| `conversation_links` | COM | Doc | Contact, lead or company; automatic or manual (C9) |
| `conversation_assignments` | COM | Owner | Append-only history; current assignee kept on the conversation |
| `messages` | COM | Both | Owner's `Message` without `metadata` (C7); append-only; unique `(workspace_id, channel_account_id, external_message_id)` |
| `message_attachments` | COM | Owner | Message → FIL file ID; shown only when `CLEAN` (C12) |
| `message_delivery_events` | COM | Owner | Append-only (C15) |
| `channel_identities` | COM | Owner (`contact_identities`) | Provider-scoped identifiers only, with account scope (C8) |
| `message_templates` | COM | Doc (CAP-053) | Closed merge fields |
| `communication_channels` | — | Owner | Dropped: an enum in code (C14) |
| `routing_rules` | — | Owner | Not in the first release (C11) |
| `webhook_events`, `outbox_events` | PLT | Owner | Platform's B7 and outbox (C14) |

Inbound path, with the outcome of each step:

```mermaid
flowchart TB
  P[Provider or chat widget] --> G[B6 guard + adapter verifier]
  G --> L[(B7 inbound_deliveries)]
  L -->|job| A[Adapter: normalize to NormalizedMessage]
  A --> R{Resolve sender}
  R -->|matched contact or lead| T[Find or open thread]
  R -->|unmatched, shared account| Q[Thread in unmatched queue]
  R -->|unmatched, personal mailbox| X[Discard, never stored]
  T --> U[One unit of work: message + links + assignment + outbox event]
  Q --> U
  U --> E[EVT-communication.message-received.v1]
  E --> N[NTF, AUT, ANL consumers; SSE signal]
  U -.->|separate job, no transaction| F[Attachments: B4 download → B3 → FIL scan]
```

## 4. Code layout

| Owner's folder | Folio location |
|---|---|
| `domain/`, `application/{conversations,messages,inboxes,routing,assignments}` | `apps/api/src/communication/` (`conversations.ts`, `messages.ts`, `inboxes.ts`, `resolution.ts`, `assignment.ts`, `templates.ts`, `public.ts`) |
| `application/ports` | `apps/api/src/communication/ports.ts` (`InboundSync`, `OutboundSend`, `WebhookVerifier`, `CapabilityDescriptor`) |
| `infrastructure/channels/{registry.ts, email/{gmail,microsoft}, whatsapp, messenger, live-chat}` | `apps/api/src/communication/adapters/` with the same subfolders. The only place that may import provider code (P2) |
| `infrastructure/persistence` | `packages/database/src/schema/communication.ts` |
| `infrastructure/queue` | `apps/api/src/communication/jobs.ts`, run by `apps/worker`, one queue per provider (P10) |
| `infrastructure/storage` | Platform Blob store (B3) and FIL. Not in COM |
| `infrastructure/realtime` | Platform, after the SSE decision (C6); COM only publishes signals |
| `presentation/{controllers,webhooks,validators,dto}` | `controller.ts`, intake through INT's hooks controller and B6, contracts in `packages/contracts` and `docs/openapi/modules/` |
| `tests/` | `apps/api/tests/communication-*.test.mjs` (the repository convention) |

## 5. Where this meets the lead-capture plan

- **One Meta connection, two capabilities.** Meta Lead Ads (ACQ) and Messenger (COM) can use the same INT provider entry and the same per-app intake. Finding F1 and its account-route table from the [lead-capture plan](lead-capture-design-review.md) apply to Messenger and WhatsApp as well, so S5 should design them once for both.
- **One identity question.** A Meta lead and a Messenger sender may be the same person. Linking them is the same staff-confirmed, never-automatic linking as C8.
- **Order.** If lead capture is moved forward (lead-capture plan §9 question 1), S5 (INT) is still shared and comes first; S7 follows unchanged.

## 6. Open questions for the owner

| # | Question | Recommendation | Blocks |
|---|---|---|---|
| 1 | Personal mailboxes: matched-only, or full mirror? (architecture §13 question 3) | **Answered (D113): matched-only** | — |
| 2 | May an unknown sender create a lead automatically, or only when a member chooses? (C2) | **Answered (D114): member action only**; no automatic creation | — |
| 3 | Visibility: inbox members, linked-record viewers, or both? (C3) | **Answered (D113, D114): both, and no private inboxes** | — |
| 4 | Real-time: SSE for the inbox and live chat, with polling as fallback? (C6) | **Answered (D113): SSE for signed-in members**, polling fallback. Live-chat visitors need their own decision | S6, S7 (limits) |
| 5 | Channel order in W2 (architecture §13 question 2) | **Answered (D113): email first**; providers after verification; messaging channel by first segment; live chat last | S7 (messaging channel) |
| 6 | IMAP/SMTP for "other providers" in the first release? (C4) | No | S7 |
| 7 | Internal notes inside conversations, or only as activities? (C13) | Inside conversations, never sendable | S7 |
| 8 | Message and attachment size limits, history import depth | Set in S7 from measurement | S7 |
