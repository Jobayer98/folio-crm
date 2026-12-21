# Provider: TikTok Lead Generation (`tiktok-lead-generation`)

Status: Approved 2026-12-20 (D127). Part 1 is the verification note required by [Integrations §15](../../modules/integrations/specification.md#15-provider-verification-note-format); part 2 is the adapter design.
Purpose: what TikTok officially says about delivering Instant Form leads to a CRM partner, and how Folio's adapter uses it.
Depends on: [Integrations](../../modules/integrations/specification.md) (§11 ports, §12 flows including the account picker, BR-INT-003, 005, 010, 011), [Acquisition](../../modules/acquisition/specification.md) (BR-ACQ-001, 005, 011), [Meta note](meta-lead-ads.md) for the shared picker, reconciliation and draft-source patterns (D125).

## In plain terms

TikTok sits between Google and Meta. An Owner signs in to TikTok For Business and picks the ad accounts whose leads Folio should receive; each ad account becomes its own connection, as Meta Pages do. TikTok then sends each new lead, with its answers, to a Folio address that belongs to that connection. Folio can also list an account's published lead forms in advance, so forms can be set up before the first lead arrives.

Two things need care. TikTok documents a signature for some of its webhooks but **not for lead subscriptions**, so Folio treats the notice as a pointer and fetches each lead from TikTok's API before creating anything. And one TikTok sign-in produces one token for several ad accounts, so Folio revokes the token only when the last of those connections is disconnected.

## Part 1: Verification note

| | |
|---|---|
| Provider | TikTok API for Business, Marketing API **v1.3** (TikTok Lead Generation, Instant Forms) |
| Capability | `lead-source` |
| Verified on | 2026-12-20, read in a browser (the portal renders only with JavaScript; a plain fetch returns an empty page) |
| Reviewer | Claude (design session S8a-2), for the owner's review |
| Official sources | [Export leads and postback CRM events](https://business-api.tiktok.com/portal/docs/export-leads-and-postback-crm-events/v1.3); [Subscribe to ad account events via Subscription API](https://business-api.tiktok.com/portal/docs/subscribe-to-ad-account-webhook-events-via-subscription-api/v1.3); [Create a subscription](https://business-api.tiktok.com/portal/docs/create-a-subscription/v1.3); [Get an Instant Form lead](https://business-api.tiktok.com/portal/docs/get-an-instant-form-lead-or-a-direct-message-lead/v1.3); [Leads API group](https://business-api.tiktok.com/portal/docs/leads/v1.3); [Authorization overview](https://business-api.tiktok.com/portal/docs/generic-authorization/v1.3); [Marketing API authorization](https://business-api.tiktok.com/portal/docs/marketing-api-authorization/v1.3); [Obtain a long-term access token](https://business-api.tiktok.com/portal/docs/obtain-a-long-term-access-token/v1.3); [Revoke a long-term access token](https://business-api.tiktok.com/portal/docs/revoke-a-long-term-access-token/v1.3); [Webhook verification (Accounts API)](https://business-api.tiktok.com/portal/docs/webhook-verification/v1.3); Help Center: [Available CRM integrations](https://ads.tiktok.com/help/article/available-crm-integrations-tiktok-lead-generation) and [Build an Instant Form](https://ads.tiktok.com/help/article/build-instant-form) (both "Last updated: June 2026"). Portal pages show no date |
| Not read | Permission scope list and Return codes (older `ads.tiktok.com/marketing_api` links), rate limits, the developer app approval pages, `/page/get/`, `/page/field/get/`, the lead task and test lead references, `/subscription/unsubscribe/` |

| Section | What the official pages say |
|---|---|
| Developer app | A TikTok For Business account, developer registration and a developer app; authorization happens "after your developer application is approved". The CRM guide requires the scopes Ad Account Management > Ad Account Information; Creative Management > Instant Page Management; Lead Management > Leads Retrieval; Lead Management > Test Leads; CRM Event Management > Read CRM Event Sets; Measurement > Report Conversion Event (the last two are for sending CRM events back, which Folio does not do). A listing form makes a CRM discoverable in Ads Manager (optional) |
| Authorization | The advertiser opens the app's authorization URL, reviews the permissions, agrees to the Platform Service Agreement, and confirms with an emailed code. "You can configure up to 10 advertiser redirect URLs". The `auth_code` arrives on the redirect URL; it "is only valid for one hour and can be used only once". The example authorization URL carries a `state` parameter (the tool hid the URL text, so whether it is echoed is an open issue). **PKCE is not mentioned.** Exchange: `POST /open_api/v1.3/oauth2/access_token/` with `app_id`, `secret`, `auth_code` → `access_token`, `advertiser_ids[]`, `scope[]`. "The token does not expire." One token covers every ad account the advertiser authorized |
| Accounts | The exchange returns the accessible `advertiser_ids`. A lead subscription by `advertiser_id` "need[s] to have Admin access to the ad account"; `/bc/asset/get/` with `asset_type` `ADVERTISER` returns `advertiser_role` |
| Forms | `/page/get/` with `business_type` `LEAD_GEN` and `status` `PUBLISHED` lists an account's Instant Forms; `/page/field/get/` returns a form's fields "for field mapping" |
| Subscription | `POST /open_api/v1.3/subscription/subscribe/` with `app_id`, `secret`, `subscribe_entity` `LEAD`, **`callback_url`**, and `subscription_detail` {`access_token`, `advertiser_id` or `library_id`, optional `page_id`} → `subscription_id`. "Using advertiser_id will subscribe you to all Instant Form leads … associated with the ad account." Subscriptions are by `subscription_id`; "A page can be included in multiple subscriptions." Cancel with `/subscription/unsubscribe/`. "If the access_token used to configure the Webhook is revoked … the Webhook subscription will no longer work" |
| Delivery | HTTPS POST JSON: `{object: 1, entry: [{id, lead_source, page_id, page_name, advertiser_id, advertiser_name, library_id, campaign_id, campaign_name, adgroup_id, adgroup_name, ad_id, ad_name, create_time, changes: [{field, value}]}], time}`; entries "may be batched together". The notice **includes the answers** in `changes`. "TikTok is committed to providing 'at least once delivery' … webhook endpoints may receive duplicate events". **Signature for lead webhooks: not stated.** The Accounts API documents `TikTok-Signature: t=<unix>,s=<hex>`, HMAC-SHA256 with the app secret over `<t>.<JSON body>`, but on its own page, not for the Subscription API. Retries, timeout and expected response: not stated |
| Fetch | `GET /open_api/v1.3/lead/get/` with `lead_source` `INSTANT_FORM`, `advertiser_id`, `page_id` and the lead ID → `lead_data` (keys follow the form's questions, for example `email`, `name`, `phone_number`) and `meta_data` (`lead_id`, `page_id`, `campaign_id`, `adgroup_id`, `ad_id`, names, `create_time` as `YYYY-MM-DD HH:MM:SS` UTC) |
| Bulk | `/page/lead/task/` then `/page/lead/task/download/` per form. Leads "are stored separately in three regions": Europe (EEA, Switzerland, UK), the US and the rest of the world, chosen with the `x-lead-region` header (`eu`, `us`, none) |
| Test leads | `/page/lead/mock/create/`, `/page/lead/mock/get/`, `/page/lead/mock/delete/` (scope Test Leads) |
| Revocation | `POST /open_api/v1.3/oauth2/revoke_token/` with `app_id`, `secret`, `access_token` → the `advertiser_ids` the token "can no longer access" |

**Open issues** (to settle with an approved app and a test ad account during the adapter chore):

1. Whether lead webhooks carry `TikTok-Signature`, and with which secret.
2. Whether the authorization URL's `state` is returned on the redirect.
3. The callback's expected response, timeout and retry schedule.
4. The return codes for a revoked or invalid token, and rate limits.
5. Whether `/lead/get/` needs the `x-lead-region` header for European or US leads.
6. Whether a lead task can be limited by time, and how long leads stay retrievable.
7. Whether test leads are marked in the webhook and in `/lead/get/`.
8. The exact scopes the approved app needs, and whether app approval needs anything beyond the portal form.

**Expiry.** Re-verify before any adapter change, before moving off v1.3, and by 2027-12-20 at the latest.

## Part 2: Adapter design

**Descriptor.**

| Field | Value |
|---|---|
| `code` | `tiktok-lead-generation` |
| `category`, `authKind`, `intake` | `LEAD_SOURCE`, `OAUTH2`, `PER_CONNECTION` (the subscription's `callback_url` is the connection's `/hooks/c/{publicId}`) |
| `capabilities` | `discovery` (forms and their fields), `subscriptions`, `fetch`, `backfill` |
| `allowedHosts` | `business-api.tiktok.com` |
| `appConfig` | `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET`. Without them the provider is not offered (BR-INT-001) |
| API version | `v1.3`, pinned in the adapter |
| `ceilingByCapability` | `lead-source`: `leads.create`, `leads.assign` |

**Connect flow** (the account picker of Integrations §12, D125):

1. `startOAuthConnection("tiktok-lead-generation")` returns the app's authorization URL with the registered redirect and `state`. No PKCE (not documented). If `state` is not echoed (open issue 2) the adapter cannot be built as designed: Folio does not accept an OAuth callback it cannot bind to the member and session.
2. The callback exchanges the code. The token is sealed on the state row as `pending_grant` (at most 30 minutes) and the member sees **Choose ad accounts**: the returned `advertiser_ids` with names, and accounts where the TikTok user is not Admin shown disabled.
3. Confirming creates one connection per chosen ad account (its own transaction, route on `advertiser_id`, BR-INT-005), each holding the sealed token, all sharing one **grant ID**. Outside the transaction, Folio subscribes with `subscribe_entity` `LEAD`, the account's `advertiser_id` and the connection's callback URL, and stores the `subscription_id`. A failure leaves that connection `ERROR` with `SUBSCRIBE_FAILED` and a Retry.
4. Then discovery lists the account's published forms and creates a `DRAFT` source for each with a suggested mapping from its fields (BR-ACQ-001), so forms can be set up before any lead arrives.

**Intake and fetch.** `POST /hooks/c/{publicId}`: B6 limits and raw body. If the signature is confirmed (open issue 1), it is required and checked in constant time with a 5-minute window. Either way, a batch becomes one ledger row per entry (source `hook.tiktok-lead-generation`, `external_id` = lead ID), then the response. Acquisition then **fetches every lead through `/lead/get/`** with the connection's token, checking that the advertiser and form match the connection, and maps the fetched answers. The answers in the notice are never used. A forged notice can at most trigger a lookup that finds nothing (`REJECTED`, `LEAD_NOT_FOUND`).

**Normalize.** `externalAccountId` = `advertiser_id`; `externalChildId` = `page_id` (the form); `externalObjectId` = lead ID; `answers` = `lead_data`; `submittedAt` = `create_time` (UTC); attribution `campaign`, `adSet` (= `adgroup_id`), `ad`. No consent reference: TikTok forms link to the advertiser's privacy policy, and no consent boxes are documented.

**Suggested mapping.** From `/page/field/get/`, standard keys as seen in the examples: `name` → full name; `email` → email (trim, lowercase); `phone_number` → phone; others left for the member to map. Lead source value: `SOCIAL_MEDIA`.

**Reconciliation and backfill (D125 numbers).** Every 6 hours, for each active source, a lead task for the form, read for the last 48 hours; on activation, an offer of up to 30 days. Each task is made for the three regions. Duplicates stop at the submission's unique key. If tasks cannot be limited by time (open issue 6), the run reads the download newest first and stops at 48 hours.

**Token problems.** A token error from TikTok (codes in open issue 4) marks every connection with the same grant ID `NEEDS_REAUTH`, because they share the token and its subscriptions stop with it. Reauthorizing replaces the token on all of them and subscribes again.

**Disconnect.** Unsubscribe the connection's `subscription_id`. Revoke the token (`/oauth2/revoke_token/`) only when no other non-revoked connection holds the same grant ID; otherwise only this connection's copy is deleted (BR-INT-011 retries apply).

**Test leads.** The source page offers **Send test lead**, which creates a mock lead on the form through `/page/lead/mock/create/` and deletes it afterwards. Folio records the returned lead ID so that the resulting submission is labelled "Test lead from TikTok" (BR-ACQ-011) even if TikTok does not mark it (open issue 7).

**Scope.** Instant Form leads of ad accounts only. Direct-message leads and Business Center form libraries (`library_id`) are out of scope for now.

**Changes this needs elsewhere** (applied with D127):

| Document | Change |
|---|---|
| [Integrations](../../modules/integrations/specification.md) | `grant_id` on connections (connections from one authorization share a provider grant; token errors and reauthorization apply to all of them; revoke when the last one goes); `provider_subscription_id` on connections; a batch split into one ledger row per notice for every intake, not only per-app; `LEAD_NOT_FOUND` rejection reason |
| [Acquisition](../../modules/acquisition/specification.md) | Draft sources from discovery as well as from the first delivery; **Send test lead** for providers that support test leads |
| [Post-MVP plan](../../implementation-plan.md) | Owner task: TikTok For Business account, developer registration, developer app with the lead scopes and approval, redirect URL |

## Tests (added on acceptance)

- A fake TikTok: batched notices; the same lead twice; a notice for another advertiser or form; a notice whose lead does not exist; signature on and off; a token error affecting every connection of one grant; subscribe failure and retry; disconnect of one and then the last connection of a grant (revoke only on the last).
- The picker: non-Admin accounts disabled; an account connected elsewhere gives `EXTERNAL_ACCOUNT_IN_USE`; the pending grant is deleted after completion and after 30 minutes.
- One recorded run with an approved app and a test ad account that answers the open issues above.
