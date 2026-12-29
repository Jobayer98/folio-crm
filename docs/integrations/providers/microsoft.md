# Provider: Microsoft 365 (`microsoft`)

Status: Accepted 2026-12-22 (D178, under D84 and D151). Part 1 is the verification note required by [Integrations §15](../../modules/integrations/specification.md#15-provider-verification-note-format); part 2 is the adapter design.
Purpose: what Microsoft officially says about reading and sending a member's Outlook mail, and how Folio's adapter uses it.
Depends on: [Conversations](../../modules/conversations/specification.md) (BR-COM-003, 004, 008, 014), [Integrations](../../modules/integrations/specification.md) (§11 ports, §12 flows), [Platform](../../modules/platform/specification.md) (safe HTTP client, public endpoint guard).

## In plain terms

A member signs in at Microsoft and lets Folio read their mail and send as them. Folio asks for newer messages every five minutes, or at once when Microsoft sends a notice. It works for work, school and personal Outlook accounts.

There is no paid yearly assessment as with Gmail. **The owner should become a verified publisher**, though: in many organizations members cannot approve an app from an unverified one, and some organizations always need their administrator's approval.

## Part 1: Verification note

| | |
|---|---|
| Provider | Microsoft Graph v1.0, Outlook mail |
| Capability | `mailbox` |
| Verified on | 2026-12-22 |
| Reviewer | Claude (M18-C06), for the owner's review |
| Official sources | Graph: [list messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages), [message](https://learn.microsoft.com/en-us/graph/api/resources/message), [delta query](https://learn.microsoft.com/en-us/graph/delta-query-messages), [sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail), [MIME](https://learn.microsoft.com/en-us/graph/outlook-send-mime-message), [attachments](https://learn.microsoft.com/en-us/graph/api/message-list-attachments), [one attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get), [large attachments](https://learn.microsoft.com/en-us/graph/outlook-large-attachments), [immutable IDs](https://learn.microsoft.com/en-us/graph/outlook-immutable-id), [webhooks](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks), [subscription](https://learn.microsoft.com/en-us/graph/api/resources/subscription), [limits](https://learn.microsoft.com/en-us/graph/throttling-limits), [permissions](https://learn.microsoft.com/en-us/graph/permissions-reference). Identity: [authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow), [refresh tokens](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens), [publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview) |

| Section | What the official pages say |
|---|---|
| Developer app | An app registration in Microsoft Entra for any organization and personal accounts, with a client secret. Publisher verification needs a verified partner account; without it, members of organizations with risk-based consent cannot approve most multi-tenant apps |
| Authorization | Authorization code at `login.microsoftonline.com/common/oauth2/v2.0`, PKCE `S256`. A refresh token needs `offline_access`; each use gives a new one, which should replace the old. For a server app it lasts 90 days without use and survives a password change made by the user, but an administrator can revoke it. `Mail.Read` and `Mail.Send` need no administrator by default. No endpoint for an app to revoke a grant is documented on these pages |
| Accounts | `GET /me` gives `id`, `mail` and `userPrincipalName` |
| Reading | `GET /me/messages` covers every folder, Deleted Items included; `$filter` and `$orderby` on `receivedDateTime` work together. Delta queries exist **per folder** only, need `Mail.Read`, and return at most 5,000 messages with a filter. Message IDs change when a message moves, unless `Prefer: IdType="ImmutableId"` is sent. `internetMessageHeaders` must be asked for with `$select` |
| Sending | `POST /me/sendMail` takes a base64 MIME message as `text/plain` and answers `202` with no body and no ID. Creating a draft first gives an ID, but needs `Mail.ReadWrite` |
| Delivery | A subscription on `/me/messages` lasts under 7 days. Creating it makes Microsoft `POST` a `validationToken` to the address, which must be returned as plain text within 10 seconds. Notices carry `clientState`, the value Folio set (at most 128 characters), and the message's path, not its content. An answer other than `2xx` within 3 seconds is retried for up to 4 hours |
| Limits | 10,000 requests per app and mailbox in 10 minutes, four at once. Over it: `429` with `Retry-After` |
| Data | Body as HTML or text, structured addresses, headers. `hasAttachments` says a message has files; they are listed and read separately (checked 2026-12-23). Large files are sent with an upload session on a draft, which needs `Mail.ReadWrite` |

**Open issues** (to check with a real test account before release):

1. Whether Exchange keeps the `Message-ID` Folio sets. If it replaces it, Folio cannot recognize the copy in Sent Items by it, and a retry after an unclear failure could send twice.
2. How soon a sent message can be found in Sent Items. A retry within that time could send twice.
3. Whether `internetMessageHeaders` is returned when listing, not only for a single message. Without it, replies are threaded by `conversationId`.
4. The form of the notice's `resource` for personal accounts.
5. The largest MIME message `sendMail` takes. The pages read do not state it. Folio allows 2 MiB of files.

**Expiry.** Re-verify before any adapter change and by 2027-12-22 at the latest.

## Part 2: Adapter design

| Field | Value |
|---|---|
| `code`, `category`, `authKind`, `intake` | `microsoft`, `MAILBOX`, `OAUTH2`, `PER_APP` |
| `scopes` | `offline_access`, `User.Read`, `Mail.Read`, `Mail.Send`. A grant without the mail permissions is refused |
| `allowedHosts` | `graph.microsoft.com`, `login.microsoftonline.com` |
| Server settings | `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`: offered only with both. Optional, for push: `MICROSOFT_PUSH_URL` (Folio's public `/hooks/p/microsoft` address) and `MICROSOFT_PUSH_SECRET` |
| Credentials in the platform admin | Staff can replace the client ID and secret there; stored ones win (D225). The test asks the token endpoint with a refresh token that does not exist: `invalid_grant` means that Microsoft accepted the credentials, `invalid_client` that it refused them. **Not checked with a real account yet** |

- **Reading by time, not by delta.** A rule that files mail in another folder is common, and a delta query on the Inbox would miss that mail. Folio lists all folders from the last `receivedDateTime` it saw, oldest first. Each read starts 10 minutes earlier, since a message can appear a little late, and skips what it already took. Drafts, junk, deleted mail, the outbox and chat history are left out. The daily reconciliation reads 30 days again and catches anything that appeared late.
- **Least permission.** `Mail.Send` without `Mail.ReadWrite`: Folio can never change or delete a member's mail. The price is that a sent message's ID must be looked up by Message-ID; when it is not there yet, the next sync adds it.
- **Pace.** 300 requests per mailbox per minute, one at a time.
- **Too large.** A page over 10 MiB is read again without bodies.
- **Files.** Asked for only when `hasAttachments` is set and the email is kept. A link to a cloud file has no content and shows as not available.
- **Push.** Every notice's `clientState` is compared with the server's secret in constant time. A notice only asks for a sync. The daily reconciliation renews the subscription.
- **Errors.** `401` and `403` mean the grant is refused, `429` slows down, `5xx` may pass, `400` and `413` on send mean the email was refused.
