# MOD-COM Conversations: acceptance criteria

Status: Accepted 2026-12-21 (D133, D150).
Purpose: testable criteria for every Conversations requirement.
Depends on: [specification](specification.md).
Authoritative for: `AC-COM-*`. Test IDs (`TC-COM-*`) are defined in specification section L.

## In plain terms

These checks prove that private mail never enters Folio, that each conversation is seen by exactly the right people, that nothing internal is ever sent, and that sending, syncing and rendering stay safe when providers misbehave.

Categories: **S** success, **V** invalid input, **A** unauthorized, **T** cross-tenant, **D** duplicate request, **C** concurrency, **M** missing record, **X** invalid state, **I** integration failure, **E** empty, **L** large data, **B** boundary, **R** recovery.

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-COM-001 | Given any member, when they connect their own mailbox, then a personal account is created for them; given a Manager or Rep, when they connect a shared mailbox, then 403 | 001 | TC-COM-001 | S, A |
| AC-COM-002 | Given a Manager or Rep, when they create or change an inbox, then 403; an account already feeding an inbox cannot feed a second one (409) | 002 | TC-COM-001 | A, X |
| AC-COM-003 | Given an inbound message whose sender is a known contact, then one conversation and one message are stored and linked to the contact; the same message again changes nothing | 003, 004 | TC-COM-002 | S, D |
| AC-COM-004 | Given a personal account and a message with no known contact or lead among its participants, then no conversation, message, participant or attachment row exists afterwards, and the ledger row's outcome is `DISCARDED_PRIVATE` | 003 | TC-COM-002 | A |
| AC-COM-005 | Given a shared account and an unknown sender, then the conversation is stored with `matched = false` in the unmatched list; given a forged or unverified notification, then nothing is stored | 003 | TC-COM-002 | S, V |
| AC-COM-006 | Given replies with `In-Reply-To` or `References`, or only a provider thread ID, then they join the existing conversation of the same account; otherwise a new one starts | 004 | TC-COM-002 | S |
| AC-COM-007 | Given a new conversation with matched participants, then links are created automatically; a company found by domain is only suggested; a manual link to a record the member cannot see returns 404 | 005 | TC-COM-002 | S, A |
| AC-COM-008 | Given a member who is not in the inbox and cannot see any linked record, then the conversation is absent from lists, counts, search and timelines, and reading it returns 404 | 006 | TC-COM-003 | A |
| AC-COM-009 | Given a personal-account conversation, then its owner sees it, a member sees it only through a linked record they can see, and an Owner without such a link does not | 006 | TC-COM-003 | A |
| AC-COM-010 | Given an assignee who is not an inbox member, then 400; given round robin and two conversations arriving together, then they go to different members in order; each change is in the history and emits `conversation-assigned`; a new inbound message reopens a closed conversation | 007 | TC-COM-004 | V, C, X |
| AC-COM-011 | Given a shared account of an inbox the member does not belong to, or another member's personal account, when they send from it, then 403 and nothing is queued | 008 | TC-COM-005 | A |
| AC-COM-012 | Given an unmatched conversation, when a member with `leads.create` creates a lead from it, then the lead is created under every Leads rule as that member and the conversation is linked and matched; without the permission, 403 | 011 | TC-COM-009 | S, A |
| AC-COM-013 | Given an internal note, then no send path accepts it, and the send job refuses a row with `INTERNAL` visibility even if queued directly | 009 | TC-COM-005 | X |
| AC-COM-014 | Given a template with merge fields, then values are escaped, an unknown or unavailable field renders empty and is flagged before sending, and a Rep creating a shared template gets 403 | 010 | TC-COM-006 | V, A |
| AC-COM-015 | Given a reply queued twice with one idempotency key, then one message is sent; a provider failure leaves it `FAILED` with a reason and Retry sends it once; a late `DELIVERED` after `READ` does not move the status back | 008 | TC-COM-005 | D, I, R |
| AC-COM-016 | Given the Gmail adapter, then the port contract suite passes against the fake provider server, including verifier, cursor and send | 015 | TC-COM-007 | S |
| AC-COM-017 | Given the Microsoft 365 adapter, then the port contract suite passes against the fake provider server, including verifier, cursor and send | 015 | TC-COM-007 | S |
| AC-COM-018 | Given bodies with scripts, event handlers, forms, iframes, `javascript:` links and remote images, then the stored HTML has none of them, images stay hidden until allowed, and the frame runs no script | 012 | TC-COM-006 | V |
| AC-COM-019 | Given a provider outage, then the account shows the error and lag, and after recovery sync resumes from its cursor without losing or duplicating messages; a revoked grant marks the connection `NEEDS_REAUTH` | 015 | TC-COM-002 | I, R |
| AC-COM-020 | Given Settings → Inboxes and My mailbox, then states render at 390 and 1440 px, keyboard only | 002 | TC-COM-008 | S |
| AC-COM-021 | Given the inbox, thread, composer, notes and unmatched list, then loading, empty, error, failed-send and success states render at 390 and 1440 px, keyboard only | 007 | TC-COM-008 | S |
| AC-COM-022 | Given an attachment, then it shows only when clean; messages appear on linked records' timelines only for readers in scope; a contact merge moves links to the survivor; erasure removes all conversation data and revokes mailbox access | 013, 014, 016 | TC-COM-009 | S, R |
| AC-COM-033 | Given a personal account and a contact or lead its owner cannot see, then mail with that person is discarded as in AC-COM-004, and a new email sent to them is not linked to that record; a shared account matches every record | 003 | TC-COM-002, TC-COM-005 | A |
| AC-COM-034 | Given an existing conversation and a record made later with a participant's address, when the next message arrives, then no link is made and the record's owner still gets 404; readers who can see the record get it as a suggestion; a removed link does not come back | 005 | TC-COM-002, TC-COM-008 | A, S |

## Expansion: WhatsApp channel and templates, proposed (D141)

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-COM-023 | Given an Owner or Admin, then they connect a WhatsApp number and add it to an inbox; a Manager or Rep gets 403 | 017 | TC-COM-010 | S, A |
| AC-COM-024 | Given a webhook with a bad signature, then nothing is stored; given the same message twice, then it is stored once | 018 | TC-COM-010 | A, D |
| AC-COM-025 | Given a message from `+1 (973) 555-0142` and a contact with `973-555-0142` in a US workspace, then it links to that contact; an unknown number goes to the unmatched list visible only to inbox members | 018 | TC-COM-010 | S, A |
| AC-COM-026 | Given an image or document, then it is stored through Files and shown only when clean | 018 | TC-COM-010 | S |
| AC-COM-027 | Given a conversation whose last inbound message is 25 hours old, then a free-text reply returns 409 `WINDOW_CLOSED`; within 24 hours it sends | 019 | TC-COM-011 | X, B |
| AC-COM-028 | Given delivered, read and failed receipts, then the message state updates in order, and a failure shows the provider's reason | 022 | TC-COM-010 | S, I |
| AC-COM-029 | Given a consent change by a member, then it is saved with source and time and its history is kept; a member who cannot see the record gets 404 | 021 | TC-COM-011 | S, A |
| AC-COM-030 | Given an inbound "STOP", then WhatsApp consent becomes `UNSUBSCRIBED`; a template send to that person returns 409 `NO_CONSENT` | 021 | TC-COM-011 | S |
| AC-COM-031 | Given a template with an unmapped variable, a body over 1,024 characters or 4 buttons, then 400; an approved template cannot be edited | 020 | TC-COM-012 | V, X |
| AC-COM-032 | Given the conversation, window banner, template picker and templates settings, then loading, empty, error and data states render at 390 and 1440 px, keyboard only | 019, 020 | TC-COM-013 | S |
