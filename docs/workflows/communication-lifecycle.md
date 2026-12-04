# Communication lifecycle (Post-MVP charter)

Status: Charter for owner review (design program Phase 3, 2026-12-04). Boundary depth only (D15); not approved for implementation.
Purpose: the intended shape of real two-way communication (email sync, shared inboxes, messaging channels) so the MVP does not block it.
Depends on: [scope](../product/scope.md) CAP-050–CAP-054 (W2, ordered by D24 G8), [glossary](../product/glossary.md#reserved-post-mvp-terms), [module registry](../architecture/module-registry.md) (MOD-INT, MOD-COM), [domain model §10](../architecture/domain-model.md#10-post-mvp-extension-points).
Authoritative for: the Post-MVP part of brief workflow 7 at charter depth.

## In plain terms

Later, members will connect a mailbox or a messaging account, and customers' messages will arrive in Folio as conversations attached to the right contact or lead. A team can share an inbox and pass conversations between members. Email comes first; WhatsApp and similar channels follow unless travel or education customers are prioritized (D24 G8, D20).

## Intended flow

```mermaid
flowchart LR
  A[Connect account<br/>OAuth, MOD-INT] --> B[Inbound message<br/>webhook or sync]
  B --> C{Match sender<br/>email or phone}
  C -->|visible contact or lead| D[Attach to conversation]
  C -->|no match| E[Unmatched queue<br/>member decides: create lead, link, ignore]
  D --> F[Route to shared inbox<br/>team or member]
  F --> G[Member replies<br/>from Folio]
  G --> H[Delivery status tracked]
```

## Boundary rules

| Topic | Rule |
|---|---|
| Ownership | MOD-INT owns connections and encrypted credentials. MOD-COM owns communication accounts, inboxes, conversations and messages. Activities stay in MOD-ENG; messages are not activities |
| Provider independence | Provider adapters normalize to Folio's message model. Provider IDs are stored only as external references for idempotency |
| Matching | Matching never creates a contact silently. An unknown sender goes to an unmatched queue (`[OPEN]` for the charter: auto-create lead as an option) |
| Visibility | A conversation is visible to the inbox's members and to those who can see a linked record. `[OPEN]` how these two rules combine |
| Security | OAuth scopes kept minimal; tokens encrypted and rotated; webhook signatures verified with a replay window; attachments scanned (MOD-FIL); no server fetches of message-supplied URLs |
| Reliability | Inbound processing idempotent on the provider message ID; periodic reconciliation for missed webhooks; failed syncs visible as connection health |
| Verification | Every provider capability (Gmail, Outlook, others, WhatsApp, Messenger) is checked against official documentation, with links and dates recorded, before this becomes a specification |

## Not decided here

Personal versus shared mailboxes, history import depth, sending limits, template approval rules for messaging channels, and retention of message bodies. These are settled in the MOD-INT and MOD-COM charters when W2 is scheduled.
