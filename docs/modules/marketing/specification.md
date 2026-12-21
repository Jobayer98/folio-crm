# MOD-MKT Marketing: specification

Status: Proposed 2026-12-21 (D143, expansion batch D138). Not approved; nothing here may be built before it is.
Purpose: send one message to many customers who agreed to receive it, and see what happened.
Depends on: [Conversations](../conversations/specification.md) (consent, WhatsApp templates), [Customization](../customization/specification.md), Platform B8, [Billing](../billing/specification.md), decisions D138, D141, D143.
Authoritative for (once accepted): `REQ-MKT-*`, `BR-MKT-*`, segments, campaigns, campaign statistics.

## In plain terms

A Manager builds a **segment** ("contacts in New Jersey tagged Retail") and writes a **campaign**: an email, or a WhatsApp message from an approved template. Folio sends it only to people who said yes to that channel, adds an unsubscribe link, and stops at the plan's monthly limit. Afterwards the campaign shows delivered, clicked, bounced and unsubscribed counts. Folio does not track opens.

## A. Overview

| | |
|---|---|
| Module | MOD-MKT, `apps/api/src/marketing/`, schema `packages/database/src/schema/marketing.ts` |
| Layer | Above Conversations, Customers, Leads, Customization. Below Automation and Assistant |
| Release | M27 (wave E2) |
| In scope | Segments on contacts or leads; email campaigns through the email service provider; WhatsApp broadcasts with approved marketing templates; consent check; unsubscribe page and one-click unsubscribe; suppression on bounce and complaint; scheduling; test send; click tracking; per-campaign statistics |
| Out of scope | Own mail servers; open tracking; A/B tests; drip sequences (use Automation); SMS; drag-and-drop email designer (blocks editor only); buying lists |
| Owned data | `segments`, `campaigns`, `campaign_recipients`, `campaign_links`, `suppressions` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-MKT-001 | Managers and above save segments of contacts or leads as condition trees; the count is shown live and the members are resolved at send time | M27 |
| REQ-MKT-002 | Each person has a consent state per channel (subscribed, unsubscribed, unknown) with source and time; campaigns send only to subscribed people | M27 |
| REQ-MKT-003 | An email campaign has a sender identity, subject, preheader and a body from content blocks with closed merge fields; a test send goes to the author | M27 |
| REQ-MKT-004 | A campaign is sent now or scheduled; sending is throttled, idempotent per recipient, and stops at the plan's monthly limit | M27 |
| REQ-MKT-005 | Every email has a working unsubscribe link and one-click unsubscribe header; unsubscribing updates consent at once | M27 |
| REQ-MKT-006 | Hard bounces and complaints suppress the address for all future campaigns | M27 |
| REQ-MKT-007 | A WhatsApp campaign uses an approved marketing template and reaches only people subscribed to WhatsApp | M27 |
| REQ-MKT-008 | Each campaign shows recipients, delivered, bounced, clicked (unique), unsubscribed and failed, with a per-recipient list | M27 |

## E. Rules

| ID | Rule |
|---|---|
| BR-MKT-001 | **Segment**: name 1–80, entity `CONTACT` or `LEAD`, a filter tree through the one condition engine (B8). At most 100 segments per workspace |
| BR-MKT-002 | **Consent** is owned by Conversations (`channel_consents`). Marketing sends only to `SUBSCRIBED`. Whether `UNKNOWN` may receive email depends on the jurisdiction (W10): `[OPEN]`, proposed "never" |
| BR-MKT-003 | **Footer**: the workspace's postal address (required before the first send) and the unsubscribe link are added to every email and cannot be removed |
| BR-MKT-004 | **States**: `DRAFT → SCHEDULED → SENDING → SENT`; `DRAFT/SCHEDULED → CANCELED`; `SENDING → PAUSED` (limit reached or provider error) `→ SENDING`. A sent campaign never changes |
| BR-MKT-005 | **Sending**: recipients are frozen when sending starts; each recipient row has an idempotency key; batches of 100 per provider call; rate `[OPEN]` (provider's limit); a person in two segments gets one message |
| BR-MKT-006 | **Limit**: each message consumes `campaign_emails_month` or `whatsapp_conversations_month` through the entitlements port; at the limit the campaign pauses and the author is told |
| BR-MKT-007 | **Tracking**: links are rewritten to a Folio redirect that records the first click per recipient; no open pixel. Redirects only go to the original URL stored on the campaign (no open redirect) |
| BR-MKT-008 | **Suppression**: hard bounce, complaint or unsubscribe adds the address to `suppressions`; suppressed addresses are skipped and counted as "suppressed" |
| BR-MKT-009 | **Provider**: email service provider `[OPEN]` (proposed: the same provider as D11 on a separate sending domain and stream, so marketing complaints cannot hurt sign-in email). Webhooks through B7 |
| BR-MKT-010 | **Permissions**: `segments.manage`, `campaigns.manage` (Owner, Admin, Manager); `campaigns.send` (Owner, Admin; delegable to Managers by a custom role) |

Audited: `campaign.sent`, `campaign.canceled`, `segment.saved`, `consent.changed`.

## F. Database design

All with `workspace_id`, composite keys and RLS.

| Table | Columns (main) |
|---|---|
| `segments` | `id`, `name`, `entity`, `filter` jsonb, `created_by`, `version` |
| `campaigns` | `id`, `name`, `channel` (`EMAIL`, `WHATSAPP`), `segment_id`, `sender`, `subject`, `preheader`, `blocks` jsonb, `template_id`, `status`, `scheduled_at`, `sent_at`, `counts` jsonb, `version` |
| `campaign_recipients` | `campaign_id`, `person_type`, `person_id`, `address`, `status` (`QUEUED`, `SENT`, `DELIVERED`, `BOUNCED`, `FAILED`, `SUPPRESSED`), `clicked_at`, `unsubscribed_at`, `provider_message_id` |
| `campaign_links` | `campaign_id`, `link_id`, `url` |
| `suppressions` | `address`, `channel`, `reason`, `created_at` |

## G. API

| Operation ID | Method and path | Permission |
|---|---|---|
| `listSegments`, `saveSegment`, `countSegment` | `/{workspaceId}/segments…` | `segments.manage` (list: `campaigns.manage`) |
| `listCampaigns`, `getCampaign`, `saveCampaign` | `/{workspaceId}/campaigns…` | `campaigns.manage` |
| `sendTestCampaign` | POST `…/campaigns/{id}/test` | `campaigns.manage` |
| `sendCampaign`, `scheduleCampaign`, `cancelCampaign` | POST `…/campaigns/{id}/send` etc. | `campaigns.send` |
| `listCampaignRecipients` | GET `…/campaigns/{id}/recipients` | `campaigns.manage` |
| `trackClick` | GET `/c/{token}` | Public, B6; 302 to the stored URL |
| `unsubscribe` | GET, POST `/u/{token}` | Public; one-click POST per RFC 8058 |
| `receiveEmailEvents` | POST `/webhooks/email-events` | Provider signature |

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| COM `consentOf`, `setConsent`, `sendWhatsAppTemplate` | Consent and WhatsApp sending |
| PLT B8 `compile` and `matches`; CUS, LEA list through their public query with a `SYSTEM` principal scoped to the campaign author's visibility | Recipients the author may see |
| Entitlements port; B7; B6; mail provider adapter | Limits, webhooks, public endpoints |

Offered: `Marketing.segmentMembers(uow, actor, segmentId)` for Automation. Events: none emitted.

## I. Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-176 | I | A campaign reaches people the author cannot see | Recipients resolved with the author's visibility | AC-MKT-002 | Low |
| TM-177 | R | People who unsubscribed keep getting mail | Consent checked per recipient at send; suppression list | AC-MKT-008 | Low |
| TM-178 | T | Click redirect used for phishing | Redirect only to URLs stored on the campaign; signed token | AC-MKT-010 | Low |
| TM-179 | D | Spam complaints damage Folio's sending reputation | Separate domain and stream; complaint suppression; limits | AC-MKT-009 | Medium |

## J. UI

Mockups: [campaigns.html](../../../design/mockups/campaigns.html) (list with statistics, segments tab) and [campaign-editor.html](../../../design/mockups/campaign-editor.html) (audience, content, review and send). The contact page shows consent per channel.

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-MKT-001 | Unit | Segment validation, merge fields, footer injection, link rewriting |
| TC-MKT-002 | Integration | Recipients: visibility, consent, suppression, duplicates, freeze at send |
| TC-MKT-003 | Integration | Sending with a fake provider: batches, idempotency, limit pause, scheduling, cancel; webhooks |
| TC-MKT-004 | Integration | Unsubscribe and click endpoints; WhatsApp campaigns with approved templates only |
| TC-MKT-005 | Browser | Campaign list, editor, review, statistics; 390 and 1440 px; keyboard |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-MKT-001 to AC-MKT-014.

## M. Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M27-C01 | Segments and live counts | AC-MKT-001–002 | M26 done |
| M27-C02 | Email campaigns: editor, test, send, schedule, limits, provider adapter | AC-MKT-003–007 | M27-C01; provider and jurisdiction answer |
| M27-C03 | Unsubscribe, suppression, click tracking, statistics | AC-MKT-008–011 | M27-C02 |
| M27-C04 | WhatsApp campaigns; screens | AC-MKT-012–014 | M27-C03, M25 done |

## N. Readiness

**Proposed.** `[OPEN]`: consent law per jurisdiction (W10) and whether `UNKNOWN` may receive email; email provider and sending rate. Block M27-C02.
