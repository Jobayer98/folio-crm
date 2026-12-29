# Provider: Gmail (`gmail`)

Status: Accepted 2026-12-22 (D177, under D84 and D151). Part 1 is the verification note required by [Integrations §15](../../modules/integrations/specification.md#15-provider-verification-note-format); part 2 is the adapter design.
Purpose: what Google officially says about reading and sending a member's Gmail, and how Folio's adapter uses it.
Depends on: [Conversations](../../modules/conversations/specification.md) (BR-COM-003, 004, 008, 014), [Integrations](../../modules/integrations/specification.md) (§11 ports, §12 flows), [Platform](../../modules/platform/specification.md) (safe HTTP client, public endpoint guard).

## In plain terms

A member signs in at Google and lets Folio read their mail and send as them. Folio asks Gmail for changes every five minutes, or at once when Google sends a notice that the mailbox changed. The notice says only which mailbox; Folio always reads the messages from Gmail itself.

**Before customers can use it, the owner must pass Google's review.** Reading mail is a "restricted" permission: Google verifies the app and asks for a yearly security assessment by an approved third party. Without that, only test users can connect, and their access ends after 7 days.

## Part 1: Verification note

| | |
|---|---|
| Provider | Google, Gmail API v1 |
| Capability | `mailbox` |
| Verified on | 2026-12-22 |
| Reviewer | Claude (M18-C05), for the owner's review |
| Official sources | Gmail API: [scopes](https://developers.google.com/workspace/gmail/api/auth/scopes), [sync](https://developers.google.com/workspace/gmail/api/guides/sync), [push](https://developers.google.com/workspace/gmail/api/guides/push), [sending](https://developers.google.com/workspace/gmail/api/guides/sending), [threads](https://developers.google.com/workspace/gmail/api/guides/threads), [attachments](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages.attachments/get), [uploads](https://developers.google.com/workspace/gmail/api/guides/uploads), [errors](https://developers.google.com/workspace/gmail/api/guides/handle-errors), [quota](https://developers.google.com/workspace/gmail/api/reference/quota), [REST reference](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages). OAuth: [web server apps](https://developers.google.com/identity/protocols/oauth2/web-server), [overview](https://developers.google.com/identity/protocols/oauth2), [restricted scopes](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification), [user data policy](https://developers.google.com/terms/api-services-user-data-policy), [discovery document](https://accounts.google.com/.well-known/openid-configuration). Pub/Sub: [push](https://docs.cloud.google.com/pubsub/docs/push), [authentication](https://docs.cloud.google.com/pubsub/docs/authenticate-push-subscriptions) |

| Section | What the official pages say |
|---|---|
| Developer app | A Google Cloud project with the Gmail API, a consent screen and a web client. `gmail.readonly` is **restricted**: app verification, and a yearly third-party security assessment when the data is stored on servers. `gmail.send` is sensitive: app verification. In "Testing" status refresh tokens expire after 7 days. The review time is not stated. Limited Use: no advertising, no sale, and no human reads the data except in named cases |
| Authorization | Authorization code at `accounts.google.com/o/oauth2/v2/auth`, tokens at `oauth2.googleapis.com/token`, PKCE `S256` supported. A refresh token needs `access_type=offline`; `prompt=consent` makes sure a new one is issued. People may grant only some scopes, so the app must check which were granted. A refresh token stops when access is revoked, after six months unused, or on a password change (Gmail scopes); then `invalid_grant`. Revoke: `POST oauth2.googleapis.com/revoke`; revoking the access token also revokes its refresh token |
| Accounts | One mailbox per grant. `users.getProfile` gives `emailAddress` and `historyId`; no other account ID |
| Reading | Full read: `messages.list` with a search query, then `messages.get`. Changes: `history.list` from a `historyId`, in order. A `historyId` lasts "typically" a week, sometimes a few hours; too old is `404`, and a full read is then needed. `messages.get?format=full` returns parsed MIME parts; `internalDate` is when Google accepted the message |
| Sending | `messages.send` with `raw`: an RFC 2822 message in base64url. To join a thread: its `threadId`, matching `In-Reply-To` and `References`, and the same subject. No idempotency key exists. `messages.list` finds a message with `q=rfc822msgid:<id>` |
| Delivery | Push goes through the customer's Cloud Pub/Sub topic: `users.watch` starts it, lasts at most 7 days, and Google recommends renewing it daily; `users.stop` ends it. The notice holds `emailAddress` and `historyId`, not the message. Pub/Sub signs each push with a JWT (`RS256`, issuer `https://accounts.google.com`, keys at `www.googleapis.com/oauth2/v3/certs`); the receiver checks the signature, the service account's email and the audience. Tokens may be an hour old. Any answer but `102`, `200`, `201`, `202` or `204` is retried. Notices can be late or dropped, so polling must continue |
| Limits | 6,000 quota units per user per minute, 1,200,000 per project per minute. `messages.get` full costs 60, `messages.send` 100, `messages.list` 5, `history.list` 2. Over the limit: `403` with a rate reason, or `429`. Daily sending limits per user also answer `429`. From 2027-04-01 projects above the Standard Tier need the paid Scaled Tier |
| Data | Headers, text and HTML parts. Attachments are named with an ID and fetched separately (checked 2026-12-23). The pages do not say how long that ID lasts |

**Open issues** (to check with a real test account before release):

1. Whether Gmail keeps the `Message-ID` Folio sets. If it replaces it, a retry after an unclear failure could send twice, because the lookup would find nothing.
2. How long the app review and the security assessment take, and what they cost.
3. Whether `messages.get` converts text parts to UTF-8. The adapter tries UTF-8 first, then the declared charset.
4. The largest email Gmail sends through the API. The pages read do not state it. Folio allows 18 MiB of files, about 25 MB once encoded.

**Expiry.** Re-verify before any adapter change and by 2027-12-22 at the latest.

## Part 2: Adapter design

| Field | Value |
|---|---|
| `code`, `category`, `authKind`, `intake` | `gmail`, `MAILBOX`, `OAUTH2`, `PER_APP` |
| `scopes` | `gmail.readonly`, `gmail.send`. Both are needed; a grant without one is refused |
| `allowedHosts` | `gmail.googleapis.com`, `oauth2.googleapis.com`, `www.googleapis.com` |
| Server settings | `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: Gmail is offered only with both. Optional, for push: `GMAIL_PUBSUB_TOPIC`, `GMAIL_PUSH_SERVICE_ACCOUNT`, `GMAIL_PUSH_AUDIENCE`. Without them Folio only polls |
| Credentials in the platform admin | Staff can replace the client ID and secret there; stored ones win (D225). The test asks the token endpoint with a refresh token that does not exist: `invalid_grant` means that Google accepted the credentials, `invalid_client` that it refused them. **Not checked with a real account yet** |

- **First read and daily check.** The profile's `historyId` is taken first, then the last 30 days are read 20 messages at a time. Changes during the read are therefore not missed. Drafts, spam, trash and chats are skipped.
- **Changes.** `history.list` for added messages. An expired `historyId` starts a full read again.
- **Pace.** 90 requests per mailbox per minute keep reading under the user quota. Reaching it pauses the sync for a minute; it is not an error.
- **Too large.** A message over 5 MiB as JSON is kept with its headers and no text.
- **Sending.** Plain text, UTF-8. When an earlier attempt may have arrived, the Message-ID is looked up first.
- **Files.** A received file is known by its part number, and the message is read again to fetch it, because the attachment ID is not said to last. Emails with files are sent through the upload address.
- **Push.** The JWT's signature, issuer, audience, service account and expiry are all checked. Google's keys are kept for an hour. A notice only asks for a sync.
- **Errors.** `401`, and `403` without a rate reason, mean the grant is refused. `429`, `5xx` and rate `403` may pass. `400` on send means Gmail refused that email.
