# Provider: Meta Lead Ads (`meta-lead-ads`)

Status: Approved 2026-12-20 (D125). Part 1 is the verification note required by [Integrations §15](../../modules/integrations/specification.md#15-provider-verification-note-format); part 2 is the adapter design.
Purpose: what Meta officially says about delivering Facebook and Instagram lead ads to a CRM, and how Folio's adapter uses it.
Depends on: [Integrations](../../modules/integrations/specification.md) (§11 ports, §12 flows, BR-INT-003, 004, 005, 010), [Acquisition](../../modules/acquisition/specification.md) (BR-ACQ-001, 005, 011), [Platform §15–§18](../../modules/platform/specification.md#15-safe-http-client-b4-req-plt-023), [Google note](google-ads-lead-forms.md) for the shared draft-source pattern.

## In plain terms

Meta is the opposite of Google. An Owner signs in with Facebook and picks the Pages whose leads Folio should receive. Meta then sends one short notice per lead to a single Folio address shared by every customer; the notice says only "lead 123 arrived on Page 456 from form 789". Folio checks Meta's signature, works out which workspace owns that Page, and fetches the lead's answers with the Page's access token.

Three things need care. Before any customer can connect, **Folio's own Meta app must pass App Review and Business Verification**, which is work for you as the business owner and can take a while. Meta keeps retrying a failed notice for up to 36 hours and then drops it, so Folio also checks each form for missed leads every few hours. And tokens can stop working without warning, so a refused fetch marks the connection as needing reauthorization.

## Part 1: Verification note

| | |
|---|---|
| Provider | Meta (Facebook and Instagram) Lead Ads, Graph API **v27.0** |
| Capability | `lead-source` |
| Verified on | 2026-12-20 |
| Reviewer | Claude (design session S8a-2), for the owner's review |
| Official sources | [Lead ads guide](https://developers.facebook.com/docs/marketing-api/guides/lead-ads/); [Retrieving leads](https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving/); [Webhooks integration](https://developers.facebook.com/docs/marketing-api/guides/lead-ads/quickstart/webhooks-integration/); [Webhooks getting started](https://developers.facebook.com/docs/graph-api/webhooks/getting-started); [Webhooks for Pages](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages); [Page webhook reference](https://developers.facebook.com/docs/graph-api/webhooks/reference/page/); [Page subscribed_apps](https://developers.facebook.com/docs/graph-api/reference/page/subscribed_apps); [Page leadgen_forms](https://developers.facebook.com/docs/graph-api/reference/page/leadgen_forms/); [Access tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/); [Long-lived tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived/); [Token errors](https://developers.facebook.com/docs/facebook-login/access-tokens/debugging-and-error-handling); [Manual login flow](https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow/); [Facebook Login for Business](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business); [Access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels/); [Permissions: leads_retrieval](https://developers.facebook.com/docs/permissions/reference/leads_retrieval); [User permissions (revoke)](https://developers.facebook.com/docs/graph-api/reference/user/permissions/); [Data deletion callback](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback). No page shows a "last updated" date |
| Not read or unreachable | The Lead object reference (`user-lead-gen-info` returned 404); the permission rows for `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement`, `pages_manage_ads`; Platform Terms and Developer Policies; Help Center pages (Leads Access Manager, testing tool) |

| Section | What the official pages say |
|---|---|
| Developer app | Folio needs a Meta app with the Webhooks product (Page object, `leadgen` field) and Facebook Login for Business, which needs a business-type app and gives a **configuration ID** used instead of `scope`. To retrieve leads "your app must undergo App Review … include the `leads_retrieval` and `pages_manage_ads` permissions", then Business Verification. Serving businesses Folio does not own needs **Advanced Access**, which needs Business Verification; Advanced Access apps do an annual Data Use Checkup and Ongoing Review. "You can't retrieve leads if your app is in Development mode." Apps must offer users a data deletion callback or a deletion instructions URL, and say in their privacy policy how to request deletion |
| Authorization | OAuth dialog `https://www.facebook.com/v27.0/dialog/oauth` with `client_id`, `redirect_uri`, `state` ("should be used for preventing Cross-site Request Forgery"), and `config_id` under Login for Business. Redirect URIs must be registered. The code is exchanged at `graph.facebook.com/v27.0/oauth/access_token` with the client secret. **PKCE is not mentioned.** Short-lived user tokens last "about one to two hours", long-lived ones "about 60 days"; Page tokens obtained with a long-lived user token "do not have an expiration date and only expire or are invalidated under certain conditions". "Facebook will not notify you that an access token has become invalid." Invalid tokens fail with `OAuthException` code 190 (subcodes 463 expired, 460 password changed or logged out, 458 not authorized) |
| Permissions | For all lead data: `ads_management`, `leads_retrieval`, `pages_show_list`, `pages_read_engagement`, `pages_manage_ads`; webhooks also need `pages_manage_metadata` granted by a Page admin. The token must belong to "a person who can advertise on the ad account and on the Page". If the business customised lead access with Leads Access Manager, access depends on that configuration |
| Accounts | `GET /me/accounts` returns the Pages a user manages, each with its Page access token and tasks. **Listing a Page's lead forms is not supported**: the `leadgen_forms` reference says reading "can't" be performed (only creating forms is documented) |
| Subscription | `POST /{page-id}/subscribed_apps` with `subscribed_fields=leadgen` and a Page token; only fields subscribed at both the app and the Page level are delivered. `DELETE /{page-id}/subscribed_apps` removes the app from the Page, also with an app access token |
| Delivery | Configured in the app dashboard (not per customer). Handshake: `GET` with `hub.mode=subscribe`, `hub.challenge`, `hub.verify_token`; check the token and "respond with the `hub.challenge` value". Notifications: `POST` JSON `{object: "page", entry: [{id, time, changes: [{field: "leadgen", value: {leadgen_id, page_id, form_id, adgroup_id, ad_id, created_time}}]}]}`; batches of up to 1,000 updates, "batching cannot be guaranteed". Header `X-Hub-Signature-256: sha256=<hex>`, a SHA-256 signature of the payload with the app secret. Respond `200`. Failures are retried "immediately, then … a few more times with decreasing frequency over the next 36 hours"; "Unacknowledged responses will be dropped after 36 hours"; "Your server should handle deduplication". Delays of "up to a few minutes". **The notice has no answers**: fetch them |
| Fetch | `GET /v27.0/{leadgen_id}` → `created_time`, `id`, `ad_id`, `form_id`, `field_data[] {name, values[]}` (the reference lists more fields, not confirmed here). Consent checkboxes: `?fields=custom_disclaimer_responses` → `[{checkbox_key, is_checked}]`. Bulk: `GET /{form-id}/leads` and `GET /{ad-id}/leads`; time filtering `filtering=[{"field":"time_created","operator":"GREATER_THAN","value":<unix>}]` is shown on the ad edge |
| Limits | Lead reading: "200 multiplied by 24 then multiplied by the number of leads created in the past 90 days for a Facebook Page" per 24 hours; Page tokens are limited per Page. Error 80005 means too many lead calls to a Page |
| Revocation | `DELETE /{user-id}/permissions` with a user or app token; `DELETE /{page-id}/subscribed_apps` |

**Open issues** (to settle with Meta's app in Live mode and a real test Page during the adapter chore):

1. Whether one app has exactly one callback URL for the Page object (inferred from app-level configuration, not stated).
2. The callback response timeout.
3. Whether `GET /{form-id}/leads` accepts the same `time_created` filter as the ad edge.
4. The full Lead field list, including campaign and ad set IDs, platform (Facebook or Instagram) and organic leads, and the standard question keys in `field_data` (for example `full_name`, `email`, `phone_number`).
5. Whether `leadgen_id` is unique across Meta (assumed for the ledger's provider-wide uniqueness).
6. How long leads stay retrievable (no window is documented).
7. The rows for `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement` and `pages_manage_ads`, and what Platform Terms require for storing lead data.
8. The testing tool for sending a test lead, and whether test leads are marked.

**Expiry.** Re-verify before any adapter change, before moving off v27.0, and by 2027-12-20 at the latest.

## Part 2: Adapter design

**Descriptor.**

| Field | Value |
|---|---|
| `code` | `meta-lead-ads` |
| `category`, `authKind`, `intake` | `LEAD_SOURCE`, `OAUTH2`, `PER_APP` (`/hooks/p/meta-lead-ads`, with the `GET` handshake) |
| `capabilities` | `subscriptions`, `fetch`, `backfill` (no `discovery` of forms: not supported by Meta) |
| `allowedHosts` | `graph.facebook.com` (server calls). The login dialog on `www.facebook.com` is a browser redirect, not a server call |
| `appConfig` | `META_APP_ID`, `META_APP_SECRET`, `META_LOGIN_CONFIG_ID`, `META_WEBHOOK_VERIFY_TOKEN`. Without them the provider is not offered (BR-INT-001) |
| API version | `v27.0`, pinned in the adapter; a change is an adapter change and needs a new verification |
| `ceilingByCapability` | `lead-source`: `leads.create`, `leads.assign` |

**One connection per Page (D125).** A Facebook login can cover several Pages; each chosen Page becomes its own connection with its own Page token, route and health. Disconnecting one Page leaves the others, and BR-INT-005 (one active route per Page across workspaces) applies per Page.

**Connect flow** (extends Integrations §12):

1. `startOAuthConnection("meta-lead-ads")` builds the dialog URL with `client_id`, the registered `redirect_uri`, `state` and `config_id`. No PKCE, because Meta does not document it; `state` binding (member, session, workspace, single use, 10 minutes) and the server-side code exchange with the app secret remain.
2. The callback exchanges the code, then the short-lived user token for a long-lived one, and keeps it **sealed on the OAuth state row** (purpose `oauth.pending-user`) for at most 30 minutes. The member is sent to a Page picker.
3. The picker lists `GET /me/accounts` (name and ID only) through that token. Pages where the member cannot advertise are shown disabled, with Meta's reason when given.
4. On confirm, for each chosen Page in its own transaction: check the route (BR-INT-005), create the connection with the sealed Page token, create the route, audit. Then, outside the transaction, `POST /{page-id}/subscribed_apps?subscribed_fields=leadgen`; a failure leaves the connection in `ERROR` with `SUBSCRIBE_FAILED` and a Retry.
5. The pending user token is deleted when the picker completes or expires. Folio keeps **only Page tokens**.

**Intake.** `GET /hooks/p/meta-lead-ads`: answer `hub.challenge` as plain text when `hub.mode` is `subscribe` and `hub.verify_token` equals the configured value in constant time; otherwise the uniform 404. `POST`: B6 limits and raw body, then verify `X-Hub-Signature-256` as HMAC-SHA256 of the raw body with the app secret, in constant time. **A batch is split into one ledger row per change** (source `hook.meta-lead-ads`, `external_id` = `leadgen_id`, no workspace yet) in one transaction, then `200`. This needs a small Integrations change (below), because one batch can hold Pages of different workspaces. Meta sends no timestamp, so there is no replay window; replays deduplicate on `leadgen_id`.

**Resolve and fetch.** Each row resolves its workspace through the route of `page_id` (unknown Page → `REJECTED`, `ROUTE_NOT_FOUND`). Acquisition then calls `fetch`: `GET /{leadgen_id}` with `field_data`, `created_time`, `ad_id`, `form_id`, and `custom_disclaimer_responses`, through B4 with the Page token. Code 190 → `NEEDS_REAUTH` (BR-INT-003) and the delivery fails, so it is replayed after reauthorization (BR-INT-010). Code 80005 or a `429` → throttle and retry later without counting an attempt (Platform §15).

**Normalize.** `externalAccountId` = `page_id`; `externalChildId` = `form_id`; `externalObjectId` = `leadgen_id`; `answers` = `field_data` (`key` = `name`; several `values` are joined with ", "); `submittedAt` = `created_time`; attribution `ad` = `ad_id`, `adSet` = `adgroup_id` from the notice; `consentTextRef` = the checked `checkbox_key`s, joined (at most 200 characters).

**Forms and sources.** As for Google (D123): the first lead from an unknown form creates a draft source "Meta form <form_id>" with a suggested mapping, the lead is rejected until the source is active, and can then be replayed while the ledger keeps it.

**Suggested mapping** (from the keys present; the standard keys are an open issue to confirm by test): `full_name` → first and last name; `first_name` and `last_name` when both present; `email` → email (trim, lowercase); `phone_number` → phone; `company_name` → company. Lead source value: `SOCIAL_MEDIA`.

**Reconciliation (D125).** Meta drops notices after 36 hours, so every 6 hours a `RECONCILE` sync run per connection asks each **active** source's form for leads created in the last 48 hours (`GET /{form-id}/leads`, time filter if supported, otherwise newest first until older than 48 hours) and puts unseen ones into the ledger as `sync.meta-lead-ads`. Duplicates stop at the submission's unique key. A manual **backfill** of up to 30 days is offered when a source is activated (`[OPEN]` how far back Meta allows, open issue 6).

**Disconnect.** `DELETE /{page-id}/subscribed_apps` with the Page token (or the app token), then delete the Page token. Folio does not call `DELETE /{user-id}/permissions`: it keeps no user token, and other Pages from the same login may stay connected.

**Data deletion requirement.** Meta requires a deletion callback or an instructions URL. Decided (D125): an **instructions URL** on Folio's site explaining that an Owner disconnects the Page in Folio and that workspace erasure removes everything; Folio stores no Facebook user data beyond Page tokens. The wording belongs to the owner's privacy policy (W10).

**Changes this needs elsewhere** (applied with D125):

| Document | Change |
|---|---|
| [Integrations](../../modules/integrations/specification.md) | Per-app intake splits a verified batch into one ledger row per notice; OAuth states may hold a sealed pending user token (purpose `oauth.pending-user`, 30 minutes) for a picker step; a connection may be created per chosen account after one login; `SUBSCRIBE_FAILED` status reason; PKCE optional per provider |
| [Acquisition](../../modules/acquisition/specification.md) | Consent reference from provider checkboxes; reconciliation and activation backfill for providers with `backfill` |
| [Post-MVP plan](../../implementation-plan.md) | Owner task P1 becomes concrete: Meta business app, Facebook Login for Business configuration, Webhooks product, App Review (`leads_retrieval`, `pages_manage_ads` and the rest), Business Verification, privacy policy and deletion instructions URL |

## Tests (added on acceptance)

- A fake Meta: handshake with right and wrong verify tokens; signed and unsigned batches; a batch with Pages of two workspaces; the same `leadgen_id` twice and through reconciliation; unknown Page; code 190 on fetch; 80005 throttling; subscribe failure and retry; disconnect calls.
- The Page picker: Pages the member cannot advertise on are disabled; a Page already connected elsewhere gives `EXTERNAL_ACCOUNT_IN_USE`; the pending user token is gone after completion and after 30 minutes.
- One recorded run in Live mode with a real test Page that answers the open issues above.
