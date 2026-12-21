# Provider: Google Ads lead forms (`google-ads-lead-forms`)

Status: Approved 2026-12-20 (D123). Part 1 is the verification note required by [Integrations §15](../../modules/integrations/specification.md#15-provider-verification-note-format); part 2 is the adapter design.
Purpose: what Google officially says about delivering lead form submissions to a webhook, and how Folio's adapter uses it.
Depends on: [Integrations](../../modules/integrations/specification.md) (§11 ports, §12 flows, BR-INT-004, 008, 009), [Acquisition](../../modules/acquisition/specification.md) (§11 grammar, BR-ACQ-005, 011), [Platform §17, §18](../../modules/platform/specification.md#17-public-endpoint-guard-b6-req-plt-025).

## In plain terms

Google Ads can send each lead form submission straight to a web address, together with a key the advertiser types into the form's settings. There is no sign-in with Google, no signature and no way for Folio to list an account's forms: the advertiser copies Folio's address and key into each lead form in Google Ads, then presses **Send test data**. Folio checks the key, stores the lead once (Google may send the same lead twice) and maps Google's standard questions to lead fields automatically.

Two things Google does not do matter most. It does not resend a lead after Folio answers with an error that is not a server error, and the documentation does not say how often it retries server errors. So Folio must answer quickly and only refuse requests that are really invalid.

## Part 1: Verification note

| | |
|---|---|
| Provider | Google Ads, lead form assets, webhook integration |
| Capability | `lead-source` |
| Verified on | 2026-12-20 |
| Reviewer | Claude (design session S8a-2), for the owner's review |
| Official sources | [Webhook overview](https://developers.google.com/google-ads/webhook/docs/overview); [Implementation guide](https://developers.google.com/google-ads/webhook/docs/implementation); [Support](https://developers.google.com/google-ads/webhook/docs/support); Google Ads Help: [set up the webhook](https://support.google.com/google-ads/answer/16729613), [about lead form assets](https://support.google.com/google-ads/answer/9423234). No page shows a "last updated" date |
| Not read yet | Help articles on downloading leads (answer 10089020) and on the Google Ads API for leads (answer 12080108) |

| Section | What the official pages say |
|---|---|
| Developer app | None for the webhook. It is configured in the Google Ads interface only, with a URL and a key. The Google Ads API is a separate route that needs an API project and access (not used here) |
| Authorization | No OAuth. The advertiser provides a key, sent in each request as the body field `google_key`; "validating `google_key` is the same as configuring in Google Ads". Google advises keeping it confidential and changing it if it leaks. No signature, no authentication header and no IP list are documented |
| Accounts | Configured **per form**: edit the lead form asset → Export leads from Google Ads → Other data integration options → Webhook integration. Works for new and existing forms. The payload carries `form_id` and `campaign_id`, but no Google Ads account (customer) ID. Forms cannot be listed through the webhook |
| Delivery | HTTP `POST`, JSON body, sent immediately after a form is submitted. Fields: `lead_id` (string, unique across all forms), `api_version` (may be ignored), `form_id`, `campaign_id`, `adgroup_id` and `creative_id` (video and discovery ads only), `asset_group_id` (Performance Max), `gcl_id`, `google_key`, `is_test` (optional; true means a test lead), `user_column_data` (answers), `lead_stage`, `lead_submit_time` (ISO 8601), `lead_source` (`LEAD_FORM` or `CONVERSATIONAL_AGENT`). Each answer has `column_id`, `string_value` and the deprecated `column_name`. Google "may add new, optional fields", so parsers must ignore unknown fields |
| Duplicates | "A single lead is not guaranteed to be delivered exactly once … Use `lead_id` to dedupe leads" |
| Responses | `200` with body `{}`; `4XX` "Retryable error? No"; `5XX` "Retryable error? Yes" |
| Testing | **Send test data** in the form's webhook settings. `is_test` marks test leads. That the test button sets `is_test: true` is implied but not stated |
| Data | Standard column IDs include `FULL_NAME`, `FIRST_NAME`, `LAST_NAME`, `EMAIL`, `PHONE_NUMBER` (E.164), `PHONE_NUMBER_VERIFIED`, `COMPANY_NAME`, `JOB_TITLE`, `WORK_EMAIL`, `WORK_PHONE`, `POSTAL_CODE`, `STREET_ADDRESS`, `CITY`, `REGION`, `COUNTRY`, and vertical-specific IDs. A lead form needs the business's privacy policy. Google Ads keeps leads for 60 days; the interface downloads the last 30 days |
| Limits | No request rate, payload size or concurrency limit is documented |

**Open issues** (to resolve with a real test account before the adapter chore ends, and to ask Google support if still unclear):

1. Whether HTTPS is required (Folio only offers HTTPS anyway).
2. The `Content-Type` sent, the request timeout, and how many times and for how long `5XX` responses are retried.
3. Whether **Send test data** sets `is_test: true`, and what a test payload contains.
4. How custom questions appear in `column_id` (no fixed pattern is documented).
5. Whether a key has any format or length limit.

**Expiry.** Re-verify before any adapter change and by 2027-12-20 at the latest.

## Part 2: Adapter design

**Descriptor.**

| Field | Value |
|---|---|
| `code` | `google-ads-lead-forms` |
| `category`, `authKind`, `intake` | `LEAD_SOURCE`, `SHARED_SECRET`, `PER_CONNECTION` |
| `capabilities` | None of discovery, subscriptions, fetch or backfill: the webhook carries the whole lead, and there is no listing |
| `allowedHosts`, `scopes`, `appConfig` | None. The provider is always offered, like the custom webhook (no server credentials needed) |
| `ceilingByCapability` | `lead-source`: `leads.create`, `leads.assign` (BR-INT-006) |

**Connection.** "Connect" creates a connection with a per-connection address and a **Google key**: a 32-byte random value, base64url, shown once (BR-INT-008), stored sealed with purpose `webhook.shared-key`. One connection can serve any number of forms: the advertiser pastes the same address and key into each form. Rotation keeps the previous key valid for 24 hours (BR-INT-009) so forms can be updated one by one. There is no external account, so account routes (BR-INT-005) do not apply.

**Verify.** `WebhookVerifier.verify` parses the body as JSON (B6 already capped it at 256 KiB) and compares `google_key` with the current and, during the overlap, the previous key in constant time. No timestamp exists, so there is no replay window; replays are harmless because `lead_id` deduplicates (BR-ACQ-005). A missing or wrong key gets the uniform 404, which Google does not retry; that is the intended outcome for a misconfigured form. `google_key` is removed from the stored payload before the ledger insert, so the key never rests in the ledger.

**Respond.** `200` with body `{}` after the ledger commit. Database unavailable: `503`, which Google retries (Platform §18). Folio never returns another `4XX` for a request whose key is valid, because Google would not resend it.

**Parse.** One notice per request: `externalDeliveryId` and `externalObjectId` = `lead_id`; `externalChildId` = `form_id` as a string; `occurredAt` = `lead_submit_time`. The payload is the normalized submission: `answers` from `user_column_data` (`key` = `column_id`, `label` = `column_name` when present, `value` = `string_value`); attribution `campaign` = `campaign_id`, `adSet` = `adgroup_id`, `ad` = `creative_id`, `clickId` = `gcl_id` (when present). `is_test` is kept on the submission (see below). Unknown fields are ignored.

**Forms and sources.** Forms cannot be listed, so a source is created when Folio first sees a form:

- A delivery (test or real) for a `form_id` with no source creates a **draft** source named "Google form <form_id>" with a suggested mapping, and the delivery is `REJECTED` with `SOURCE_NOT_CONFIGURED`.
- The Integrations page shows "New Google form found" until an Admin names the source, checks the mapping and activates it.
- **Approved (D123):** a delivery rejected only because its source was missing or not active may be replayed once the source is active, while the ledger still holds its payload (an addition to BR-INT-010). Without this, real leads that arrive before activation exist only in Google Ads (60 days, 30 days for download). Recommended: test each form with **Send test data** before the campaign runs, so the source is active before the first real lead.

**Suggested mapping** (editable, built from the column IDs present in the first delivery):

| Google `column_id` | Folio field | Transforms |
|---|---|---|
| `FIRST_NAME`, `LAST_NAME` (when both present) | First name, last name | Trim, single spaces |
| `FULL_NAME` (otherwise) | First and last name | Trim, single spaces |
| `EMAIL`, or `WORK_EMAIL` when `EMAIL` is absent | Email | Trim, lowercase |
| `PHONE_NUMBER`, or `WORK_PHONE` when absent | Phone | Phone (already E.164) |
| `COMPANY_NAME` | Company name | Trim |
| `lead_submit_time` (metadata) | Submitted at | — |

Other answers are not mapped until custom fields exist (S2). Lead source value: `ADVERTISING`.

**Test leads.** Under BR-ACQ-011 test leads are processed like others when their source is active. Approved (D123): the submission records `is_test`, and the source page and the lead's "How this lead arrived" panel label such leads "Test lead from Google", so a member can archive them knowingly.

**Changes this needs elsewhere** (applied with D123):

| Document | Change |
|---|---|
| [Integrations](../../modules/integrations/specification.md) | Credential purpose `webhook.shared-key`; adapters may remove secret fields from a payload before the ledger insert; providers that need no server credentials are always offered; BR-INT-010 addition (above) |
| [Acquisition](../../modules/acquisition/specification.md) | Attribution key `clickId`; draft sources created on first sight of a form (provider connections only); `is_test` on submissions and its label |

## Tests (added to the module test cases on acceptance)

- A fake Google sender built from the documented fields: valid key, wrong key, no key, the previous key within and after the overlap, the same `lead_id` twice and concurrently, unknown extra fields, `is_test` true and absent, a form with no source, `FULL_NAME` only, `FIRST_NAME` and `LAST_NAME`, `WORK_EMAIL` only.
- `google_key` never appears in the ledger, logs, audit or responses.
- One recorded manual run with a real Google Ads account: **Send test data** from a lead form reaches Folio, and the open issues above are answered in this note.
