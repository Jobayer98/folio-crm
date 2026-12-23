# MOD-ACQ Acquisition (core): specification

Status: Approved 2026-12-20 (D121), amended by D123 (Google Ads lead forms) D125 (Meta Lead Ads) and D127 (TikTok Lead Generation), including BR-ACQ-006, 007, 008, 011, the numbers and the Leads and Customers changes. Scope is the **core** (S8a-1): capture sources, field mapping, submissions, and the custom webhook end to end. Provider adapters (Google, Meta, TikTok) follow in S8a-2, each after its verification note (Integrations §15). Web forms, the public API and scoring are S8b.
Purpose: turn a verified delivery from an integration into a lead, safely and explainably: which source it came from, how its fields were mapped, who owns it, whether it looks like someone already known, and why it was rejected if it was.
Depends on: [Integrations](../integrations/specification.md) (hand-off §H, ports §11), [Leads](../leads/specification.md) (BR-LEA-010 to 016, §G input fields), [Customers](../customers/specification.md) (duplicate matching), [Platform §12, §18](../platform/specification.md#12-principal-kinds-b1-req-plt-020), [lead-capture plan](../../archive/lead-capture-design-review.md) (F3, F7, F8, §3, §5, §9), [WF-04](../../workflows/lead-lifecycle.md#wf-04--third-party-lead-ingestion-post-mvp-charter), decisions D105, D117, D119.
Authoritative for (once accepted): `REQ-ACQ-*`, `BR-ACQ-*`, MOD-ACQ tables and operations, the mapping grammar. Not for: lead rules (Leads), provider facts (verification notes), custom-field targets (S2).

## In plain terms

A **capture source** says "deliveries from this connection (and, for ad platforms, this form) become leads". It has a name, a lead source value, an owner for new leads (a chosen member, or nobody) and a **mapping** from the incoming fields to Folio's lead fields.

When a delivery arrives, Acquisition reads it, applies the mapping, and asks Leads to create the lead as the integration. Leads still applies every lead rule (last name required, email or phone required), so a lead created this way is exactly as valid as one typed by hand. Each delivery leaves a **submission** record: which source, when, which campaign, and either the lead it created or why it was rejected. A repeated delivery creates nothing new.

If the person looks like someone already in Folio, the lead is still created and the match is noted, as the manual form does. Nothing is ever merged automatically.

## A. Overview

| | |
|---|---|
| Module | MOD-ACQ, `apps/api/src/acquisition/`, schema `packages/database/src/schema/acquisition.ts` |
| Layer | Above Integrations, Leads and Customers. Depends on INT, LEA, CUS, TEN, AUD, PLT. Nothing depends on it yet |
| Release | Milestone M13 (lead capture), after M13-C02 |
| In scope | Capture sources and their states; versioned field mappings with a closed grammar; mapping test without storage; processing of `delivery-received`; submissions with attribution, duplicate hints and rejection reasons; per-source default owner; a lead's capture history; erasure |
| Out of scope | Provider adapters and the connect wizard's page and form steps (S8a-2); web forms, public API, scoring (S8b); custom-field targets (S2); rule-based routing (S9); creating deals or setting a pipeline (see BR-ACQ-008) |
| Owned data | `capture_sources`, `capture_field_mappings`, `lead_submissions` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-ACQ-001 | Owners and Admins create, configure, activate, pause and archive capture sources for a connection; every change is audited | M13 |
| REQ-ACQ-002 | A source has a versioned mapping from incoming fields to lead fields, built only from the closed grammar (§11); saving validates it; activation requires a mapping that can satisfy the lead rules | M13 |
| REQ-ACQ-003 | A mapping can be tested against a pasted sample, showing the resulting lead fields and errors, without storing the sample | M13 |
| REQ-ACQ-004 | Each verified delivery for an active source creates at most one lead per external submission, through Leads' integration command, as the connection's `INTEGRATION` principal | M13 |
| REQ-ACQ-005 | Each submission is recorded with source, times, mapping version, attribution and outcome (the lead created, or a rejection code and field), without storing the submitted values | M13 |
| REQ-ACQ-006 | New leads get the source's default owner (an active member) or none; an inactive default owner leaves the lead unassigned and flags the source | M13 |
| REQ-ACQ-007 | Possible duplicates (same normalized email or phone among active leads and contacts) are recorded on the submission and shown only to members who can see them; nothing is merged | M13 |
| REQ-ACQ-008 | Members who can see a lead can see how it arrived: source, received time and attribution | M13 |
| REQ-ACQ-009 | Erasure removes the workspace's sources, mappings and submissions | M13 |

## C. Stories

| ID | Story | REQs |
|---|---|---|
| US-ACQ-001 | As an Admin, I want our website's enquiries to become leads with the right fields, so that nobody retypes them | 001, 002, 004 |
| US-ACQ-002 | As an Admin, I want to try a mapping on a real example before turning it on, so that I don't create broken leads | 003 |
| US-ACQ-003 | As a Manager, I want new web leads to land with the person who follows them up, so that none waits unowned | 006 |
| US-ACQ-004 | As a rep, I want to see where a lead came from and which campaign, so that I can open the conversation well | 005, 008 |
| US-ACQ-005 | As an Admin, I want to know why a submission did not become a lead, so that I can fix the form | 005 |

## E. Rules

| ID | Rule |
|---|---|
| BR-ACQ-001 | Source states: `DRAFT → ACTIVE`, `ACTIVE ↔ PAUSED`, `DRAFT`, `ACTIVE` or `PAUSED → ARCHIVED`. `ARCHIVED` is final. Only `ACTIVE` sources create leads; deliveries for any other state are rejected with `SOURCE_NOT_ACTIVE` **Provider connections (D123):** the first delivery for a form with no source creates a `DRAFT` source with a suggested mapping, and that delivery is rejected with `SOURCE_NOT_CONFIGURED` (replayable once the source is active, BR-INT-010). **Discovered forms (D127):** for providers with `discovery`, each published form found on connect becomes a `DRAFT` source with a suggested mapping from its fields. **Missed deliveries (D125):** for providers with `backfill`, a `RECONCILE` run every 6 hours reads the last 48 hours of each `ACTIVE` source, and activating a source offers a backfill of up to 30 days (as far as the provider keeps leads); both deduplicate under BR-ACQ-005. |
| BR-ACQ-002 | A custom-webhook connection has at most one non-archived source. A provider connection has at most one non-archived source per external form |
| BR-ACQ-003 | A mapping is immutable once saved; changes create a new version, which becomes current at once. A submission records the version it used |
| BR-ACQ-004 | Activation and every save of an active source's mapping require that the mapping can produce `lastName` and at least one of `email` and `phone` (BR-LEA-010). Each submission is still validated by Leads |
| BR-ACQ-005 | One lead at most per `(source, external submission ID)`: a repeat, a replay or a backfill of the same submission changes nothing |
| BR-ACQ-006 | The default owner is either none or an active member chosen by an Owner or Admin. If that member is inactive when a lead arrives, the lead is created unassigned and the source shows `ASSIGNEE_INACTIVE` until someone changes it. Instead of a member, the source can leave the choice to the routing rules (Automation BR-AUT-012, D189). |
| BR-ACQ-007 | A submission that matches an active lead or contact by normalized email or E.164 phone still creates a new lead; up to 5 matching IDs of each kind are recorded. Matching ignores visibility; showing the matches applies it. |
| BR-ACQ-008 | A captured lead starts as `NEW`, like a manual one. Capture creates no deal and sets no pipeline or stage. |
| BR-ACQ-009 | The lead's `source` is the source's configured value from the fixed list (BR-LEA-012) until option sets exist (S2). Platform, form and campaign live on the submission |
| BR-ACQ-010 | A rejected submission stores its code and the failing target field, never the submitted values. The raw delivery stays only in the inbound ledger for its retention period |
| BR-ACQ-011 | Testing a mapping stores nothing and creates nothing. Test deliveries that a provider sends for real are processed like any other delivery. **Addition (D123):** a submission records the provider's test flag (`is_test`), and the source page and the lead's "How this lead arrived" panel label such leads "Test lead from <provider>". **Send test lead (D127):** for providers with a test-lead API, a member with `integrations.manage` can create a test lead on a source's form; Folio records the returned ID so the submission is labelled as a test even if the provider does not mark it, and deletes the provider's test lead afterwards. |
| BR-ACQ-012 | Managing sources and mappings needs `integrations.manage`; viewing them needs `integrations.read` (D119). Seeing a lead's capture history needs `leads.read` and the lead's visibility |

Audited actions: `capture-source.created`, `capture-source.updated`, `capture-source.mapping-saved` (version number only), `capture-source.activated`, `capture-source.paused`, `capture-source.archived`. Lead creation is audited by Leads as `lead.created` with actor kind `INTEGRATION` (D117).

## F. Database design

All tables: `workspace_id`, composite tenant keys, RLS on `app.workspace_id`, migrations that only add.

**`capture_sources`**

| Column | Type | Null | Rule |
|---|---|---|---|
| `id`, `workspace_id` | uuid | no | PK; unique `(workspace_id, id)` |
| `connection_id` | uuid | no | Composite FK to `integration_connections` |
| `external_form_id` | text | yes | Null for custom webhooks; the provider's form ID otherwise (S8a-2) |
| `external_form_name` | text | yes | At most 200 |
| `display_name` | text | no | 1–100 |
| `status` | text | no | BR-ACQ-001 |
| `lead_source` | text | no | One of BR-LEA-012; default `WEBSITE` for webhooks |
| `owner_setting` | text | no | `MEMBER` (default) or `ROUTING`: the workspace's routing rules choose (Automation BR-AUT-013, D189); then no default owner |
| `default_owner_membership_id` | uuid | yes | Composite FK to memberships; null means unassigned |
| `current_mapping_version` | integer | yes | Null until the first save |
| `attention_code` | text | yes | `ASSIGNEE_INACTIVE`, `MAPPING_REJECTS` (more than half of the last 20 submissions rejected) |
| `created_by_membership_id` | uuid | no | |
| `version` | integer | no | Optimistic concurrency |
| `created_at`, `updated_at`, `archived_at` | timestamptz | | `archived_at` set exactly when `ARCHIVED` |

Unique `(workspace_id, connection_id) WHERE external_form_id IS NULL AND status <> 'ARCHIVED'` and `(workspace_id, connection_id, external_form_id) WHERE external_form_id IS NOT NULL AND status <> 'ARCHIVED'` (BR-ACQ-002). Index `(workspace_id, connection_id)`.

**`capture_field_mappings`**

| Column | Type | Rule |
|---|---|---|
| `workspace_id`, `source_id` | uuid | Composite FK to sources |
| `version` | integer | 1, 2, …; PK `(workspace_id, source_id, version)` |
| `rules` | jsonb | Validated by the grammar (§11); at most 16 KiB |
| `created_by_membership_id`, `created_at` | | |

Rows are never updated or deleted except by erasure (BR-ACQ-003).

**`lead_submissions`**

| Column | Type | Null | Rule |
|---|---|---|---|
| `id`, `workspace_id` | uuid | no | |
| `source_id` | uuid | no | Composite FK to sources |
| `delivery_id` | uuid | no | The inbound ledger row. No foreign key: ledger rows are purged after 30 days |
| `external_submission_id` | text | no | 1–200: the provider's lead ID, or the webhook's delivery ID |
| `submitted_at`, `received_at` | timestamptz | `submitted_at` yes | As reported by the provider; as stored by the ledger |
| `mapping_version` | integer | yes | Null when rejected before mapping |
| `outcome` | text | no | `CREATED`, `REJECTED` |
| `lead_id` | uuid | yes | Set exactly when `CREATED`; composite FK to `leads` |
| `rejection_code`, `rejection_field` | text | yes | Set exactly when `REJECTED`; closed lists |
| `owner_applied` | text | no | `DEFAULT_OWNER`, `UNASSIGNED`, `UNASSIGNED_INACTIVE_OWNER`, `ROUTED` |
| `routing_rule_id` | uuid | yes | The rule that chose, when `ROUTED` by a rule. No foreign key: rules can be deleted |
| `duplicate_lead_ids`, `duplicate_contact_ids` | uuid[] | no | At most 5 each; default empty |
| `attribution` | jsonb | no | Keys from a closed list (`campaign`, `adSet`, `ad`, `clickId` (D123), `landingUrl`, `referrer`, `utmSource`, `utmMedium`, `utmCampaign`, `utmTerm`, `utmContent`), string values of at most 500 characters, at most 4 KiB |
| `is_test` | boolean | no | Default false; the provider's test flag (D123) |
| `consent_text_ref` | text | yes | At most 200; the consent text version the provider or form reported, or the keys of the consent boxes the person ticked (D125). The consent wording is not stored |

Unique `(workspace_id, source_id, external_submission_id)` (BR-ACQ-005). Indexes `(workspace_id, lead_id)` for a lead's history; `(workspace_id, source_id, received_at desc)` for the source page.

Purger (B2 `purge`): submissions, mappings, sources, ordered before Leads and Integrations.

## G. API

Same conventions as the rest of the API. YAML in `docs/openapi/modules/acquisition.yaml` at chore time.

| Operation ID | Method and path | Permission | Request | Success | Errors |
|---|---|---|---|---|---|
| `listCaptureSources` | GET `/{workspaceId}/capture-sources` | `integrations.read` | `connectionId?`, `status?`, `cursor?`, `limit?` | 200 page | 400, 403 |
| `getCaptureSource` | GET `/{workspaceId}/capture-sources/{sourceId}` | `integrations.read` | — | 200 with current mapping and attention | 404 |
| `createCaptureSource` | POST `/{workspaceId}/capture-sources` | `integrations.manage` | `{connectionId, displayName, leadSource, defaultOwnerMembershipId?}`; `Idempotency-Key` | 201, status `DRAFT` | 400, 404 (connection), 409 `SOURCE_EXISTS` |
| `updateCaptureSource` | PATCH `/{workspaceId}/capture-sources/{sourceId}` | `integrations.manage` | `{expectedVersion, displayName?, leadSource?, defaultOwnerMembershipId?}` | 200 | 400 `OWNER_INACTIVE`, 404, 409 |
| `saveCaptureMapping` | POST `…/{sourceId}/mappings` | `integrations.manage` | `{expectedVersion, rules}` | 201 `{version}` | 400 `MAPPING_INVALID` with the failing rule's path, 409 |
| `testCaptureMapping` | POST `…/{sourceId}/mappings/test` | `integrations.manage` | `{rules, sample}` (sample at most 64 KiB) | 200 `{fields, errors, warnings}` | 400, 429 |
| `activateCaptureSource`, `pauseCaptureSource`, `archiveCaptureSource` | POST `…/{sourceId}/activate` (`/pause`, `/archive`) | `integrations.manage` | `{expectedVersion}` | 200 | 409 `MAPPING_INCOMPLETE`, `INVALID_TRANSITION`, `CONNECTION_NOT_ACTIVE` |
| `listSourceSubmissions` | GET `…/{sourceId}/submissions` | `integrations.read` | `outcome?`, `cursor?`, `limit?` | 200 page (lead IDs, codes, attribution; no values) | 404 |
| `listLeadSubmissions` | GET `/{workspaceId}/leads/{leadId}/submissions` | `leads.read` and the lead visible | — | 200 `[{source name, provider, receivedAt, submittedAt, attribution, duplicates visible to the caller}]` | 404 |

Breaking-change assessment: new operations only.

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| INT `registerConsumer("lead-source", "acquisition")`, event [`EVT-integrations.delivery-received.v1`](../../architecture/event-catalog.md#evt-integrationsdelivery-receivedv1), `notices`, `fetch`, `completeDelivery`, `principalFor` | Intake; ACQ is the event's named consumer (D28) |
| LEA `createFromIntegration(uow, principal, input, owner)` (Leads §H, D121) | Creates the lead under every Leads rule; refuses if the principal lacks `leads.create` or, with an owner, `leads.assign`; audits with actor kind `INTEGRATION`; returns the lead ID or a Leads validation error with its field |
| LEA `duplicateLeadIds(uow, {normalizedEmail?, e164Phone?}, limit 5)` and CUS `duplicateContactIds(…)` (Leads and Customers §H, D121) | System lookups that return IDs only, ignoring visibility (BR-ACQ-007) |
| LEA `assertVisible` | `listLeadSubmissions` |
| TEN `assertActiveMember`, `describeMembers` | Default owner |
| AUD `append`; PLT unit of work, idempotency, B2 | |

Offered: nothing yet. `EVT-acquisition.lead-captured.v1` waits for a named consumer (NTF in S6, AUT in S9), as D28 requires.

**Processing** (the `delivery-received` handler):

1. Read the delivery's notices (`notices`, in a short unit of work). For a notice without its payload, `fetch` it through Integrations **outside** any transaction.
2. In one unit of work, per notice: find the source (`connection`, `external_form_id`); none, or not `ACTIVE` → record the outcome on the ledger (`SOURCE_NOT_CONFIGURED` or `SOURCE_NOT_ACTIVE`) and stop. If a submission with the same `external_submission_id` exists, stop (BR-ACQ-005). Otherwise map with the current version; on a mapping or Leads validation error, insert a `REJECTED` submission. Otherwise look up duplicates, resolve the owner (BR-ACQ-006), call `createFromIntegration`, and insert the `CREATED` submission.
3. Report the delivery's outcome to Integrations in the same unit of work: `REJECTED` when every notice was rejected, otherwise `PROCESSED`.
4. A concurrent duplicate hits the unique constraint; the retry finds the existing submission and stops. Infrastructure errors retry and end as `FAILED`, replayable (BR-INT-010).

## 11. Mapping grammar

```ts
type MappingRule = { from: SourcePath; to: Target; transforms?: Transform[] };
type SourcePath = string;   // dotted path into the JSON body (`contact.email`, `answers.0.value`) or a provider answer key; at most 10 segments, 200 characters; segments [A-Za-z0-9_-]+ or array indexes
type Target = "firstName" | "lastName" | "fullName" | "companyName" | "email" | "phone" | `attribution.${AttributionKey}` | "submittedAt" | "consentTextRef";
type Transform =
  | { op: "trim" } | { op: "collapseSpaces" } | { op: "lowercase" }
  | { op: "phone"; region?: CountryCode }            // E.164 through the same parser as the lead form
  | { op: "mapValue"; table: Record<string, string>; otherwise?: "keep" | "empty" } // at most 50 entries
  | { op: "default"; value: string }                   // used when the input is missing or empty
  | { op: "truncate"; length: number };                // 1–500
```

- At most 50 rules (D121). One rule per target, except `attribution.*` keys, each once.
- `fullName` is split into first and last name: the last word becomes the last name and the rest the first name; one word becomes the last name. A mapping may use `fullName` or `firstName`/`lastName`, not both.
- Values are read as text; arrays and objects at a path are a `PATH_NOT_SCALAR` error. A path that is missing is empty, not an error, unless `default` applies.
- Nothing is evaluated: no expressions, no templates, no regular expressions from the customer (P6). Output passes through Leads' own validation unchanged.
- Rejection codes (closed list): `PATH_NOT_SCALAR`, `LAST_NAME_MISSING`, `EMAIL_OR_PHONE_MISSING`, `EMAIL_INVALID`, `PHONE_INVALID`, `FIELD_TOO_LONG`, `SOURCE_NOT_CONFIGURED`, `SOURCE_NOT_ACTIVE`, `PAYLOAD_NOT_JSON`.
- The test operation applies the same code to the sample and returns per-target values, errors and warnings (for example a `mapValue` with no match). It is rate limited to 20 per member per minute (D121).

## I. Security

**Threats** (threat-model section 3h on acceptance):

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-92 | T | A mapping is used to run code or queries | Closed grammar; paths and fixed transforms only; nothing evaluated | AC-ACQ-004 | Low |
| TM-93 | T | A source or mapping is attached to another workspace's connection | Composite foreign keys; connection read through Integrations under RLS | AC-ACQ-001 | Low |
| TM-94 | D | A flood of deliveries creates thousands of leads | Signed intake and target limits (B6); the source can be paused; `MAPPING_REJECTS` attention | AC-ACQ-012 | Medium: a compromised sender with a valid secret can still create leads until the secret is rotated |
| TM-95 | T | A replay or backfill duplicates leads | Unique submission ID per source; concurrent duplicates resolved by the constraint | AC-ACQ-008 | Low |
| TM-96 | I | Duplicate hints reveal leads or contacts the viewer cannot see | IDs stored, filtered by the viewer's visibility at read | AC-ACQ-010 | Low |
| TM-97 | I | Personal data kept beyond need in failed submissions | Codes only, no values; raw delivery only in the ledger for its retention | AC-ACQ-007 | Low; retention `[OPEN]` (W10) |
| TM-98 | E | An integration assigns leads to someone unexpected | Owner chosen by an Owner or Admin; must be active at creation; `leads.assign` in the ceiling | AC-ACQ-009 | Low |
| TM-99 | I | The mapping test leaks or stores customer data | Nothing stored; rate limited; Owner and Admin only | AC-ACQ-005 | Low |

## J. UI and UX

Mockup: the **Lead capture** section and dialogs on [settings-integration-detail.html](../../../design/mockups/settings-integration-detail.html), and the **How this lead arrived** panel described below (added to the lead detail page when built).

| View | Where | Content |
|---|---|---|
| Lead capture | Section on the connection page (Integrations §J) | Status with Activate, Pause or Archive; name; lead source; default owner ("Nobody", "Routing rules" or a member); the attention banner when needed; the mapping as a table (incoming field → Folio field, transforms in words); Edit mapping and Test mapping |
| Edit mapping | Dialog | One row per Folio field with the incoming path and its transforms; required fields marked as in the lead form (D62: last name `*`, one fieldset for "email or phone"); errors on the failing row |
| Test mapping | Dialog | Paste a sample JSON body; the result shows the lead that would be created, field by field, and any errors and warnings; a clear note that nothing is saved |
| Recent deliveries | The connection page's table (Integrations §J) | Each row shows the lead it created (a link when visible, with "possible duplicate" when matched) or the rejection reason in plain words |
| How this lead arrived | Panel on the lead detail page, for any member who can see the lead | Source name and provider, received time, campaign and other attribution, and possible duplicates the viewer can see |

States per ui-ux §10. Activation is disabled with the reason shown until the mapping is complete. Pausing is immediate and reversible; archiving asks for confirmation.

## K. Non-functional

| Item | Target (proposed) |
|---|---|
| Delivery to lead | p95 under 10 s from receipt with an idle queue |
| Processing one notice (unit of work) | p95 under 50 ms on the target host |
| Mapping test | p95 under 300 ms for a 64 KiB sample |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-ACQ-001 | Integration | Sources: permissions, states, uniqueness per connection and form, composite keys, audit |
| TC-ACQ-002 | Unit | Mapping grammar: paths, every transform, name splitting, limits, rejection codes, no evaluation |
| TC-ACQ-003 | Integration | Mapping versions, activation checks, test operation stores nothing |
| TC-ACQ-004 | Integration | Processing: create, reject, repeat, concurrent duplicate, replay, inactive source, inactive owner, outcome on the ledger |
| TC-ACQ-005 | Integration | Duplicate hints recorded and filtered by visibility; capture history visibility |
| TC-ACQ-006 | Browser | Lead capture section, mapping and test dialogs, submissions, lead detail panel; states; 390 and 1440 px; keyboard |
| TC-ACQ-007 | End to end | Signed custom-webhook request → lead with owner, source and attribution, and the same request again → nothing new |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-ACQ-001 to AC-ACQ-015.

## M. Plan (milestone M13; chores in the [roadmap](../../implementation-plan.md#m13--lead-capture))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M13-C05 | Leads: `createFromIntegration`, `duplicateLeadIds`; Customers: `duplicateContactIds` (the proposed Leads and Customers changes) | Covered through AC-ACQ-006, 010 | M12-C01 |
| M13-C06 | Sources, mappings, grammar, test operation; Lead capture section and dialogs | AC-ACQ-001–005, 013, 015 | M13-C01 |
| M13-C07 | Processing, submissions, owner and duplicates, capture history panel, erasure; end-to-end custom webhook | AC-ACQ-006–012, 014 | M13-C02, C05, C06 |

## N. Readiness

**Ready** for M13-C05 to C07 once M12-C01 to C03 and M13-C01, C02 exist.

- [x] Specification approved, including BR-ACQ-006 (default owner; inactive → unassigned and flagged), BR-ACQ-007 (repeats create a new lead with recorded duplicates), BR-ACQ-008 (captured leads start as `NEW`, no deal or pipeline), BR-ACQ-011 (tests store nothing), the numbers and the Leads and Customers changes (D121)
- [x] Applied: acceptance criteria, documentation check, roadmap, traceability matrix, module registry, event catalog, threat model §3h, database design, Leads and Customers specifications

`[OPEN]`: inbound payload retention (W10). Not blocking.

## S8b extensions: proposed (D134)

Status: **Proposed 2026-12-21 (D134, session S8b, written under D128). Accepted 2026-12-21 (D150).** Everything above this heading is unchanged. Covers CAP-060 web lead-capture forms and CAP-064 attribution reporting ([architecture §8.1](../../architecture/post-mvp-architecture.md#81-mod-acq-cap-060-to-064-and-cap-065-in-lea)). API keys and the public API (CAP-062) are in [Integrations](../integrations/specification.md#s8b-extensions-proposed-d134); lead scoring (CAP-065) is in [Leads](../leads/specification.md#s8b-extensions-proposed-d134).

### In plain terms

An Admin builds a **web form** from the lead's fields (including custom fields), writes the consent text, and gets a link to a page Folio hosts, or a snippet to show that page inside their website in a frame. Each submission becomes a lead exactly as a webhook delivery does: same rules, same owner choice, same duplicate hints, same history. Spam is stopped by a hidden field, a time check and rate limits, without a puzzle for real visitors. The **Sources** report shows how many leads each source and campaign brought and how many became customers.

### Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-ACQ-010 | Owners and Admins build forms from lead descriptors (built-in and custom), with labels, required fields that satisfy the lead rules, consent text, a success message or redirect, allowed embedding origins, a lead source and a default owner; each saved version is immutable | M19 |
| REQ-ACQ-011 | Each active form has a hosted page at a random public address, embeddable only in its allowed origins; submissions pass the public endpoint guard and the inbound ledger, and become leads through the same processing as other capture sources | M19 |
| REQ-ACQ-012 | Spam defences (hidden field, signed time token, per-address and per-form limits, strict lengths) reject automated submissions without telling the sender; a challenge provider can be added behind a port later | M19 |
| REQ-ACQ-013 | A submission records the form version and the consent text version shown, and whether consent was given | M19 |
| REQ-ACQ-014 | Members with `leads.read` (D184) see leads per source and per campaign for a period, with how many were converted, inside their visibility | M19 |

### Stories

| ID | Story | REQs |
|---|---|---|
| US-ACQ-006 | As an Owner without a developer, I want an enquiry form I can link from our website, so that enquiries become leads | 010, 011 |
| US-ACQ-007 | As an Admin, I want spam kept out without annoying visitors, so that reps only see real enquiries | 012 |
| US-ACQ-008 | As an Owner, I want to see which campaign brings leads that convert, so that I spend where it works | 014 |

### Rules

| ID | Rule |
|---|---|
| BR-ACQ-013 | **Forms are capture sources.** A form is a `capture_sources` row of kind `FORM` with no connection; its mapping is generated from its fields (one rule per field, `trim` and the type's normalization), so BR-ACQ-001 to 012 apply unchanged: states, default owner, duplicates, submissions, attribution, erasure |
| BR-ACQ-014 | **Fields.** At most 30 fields from the lead descriptors that are writable on create; each with a label (1–100), help text (≤ 200) and required flag. Saving requires the lead rules (BR-LEA-010, D62): last name required, and email and phone shown as one "email or phone" group with at least one required. A hidden field carries a fixed option of a custom pick list. The lead source and owner are settings of the form, and the UTM keys are always read from the page address (D183) |
| BR-ACQ-015 | **Versions.** Each save creates an immutable `capture_form_versions` row (title, fields, consent text, success message, redirect URL); the active version is the latest saved; submissions record the version they were shown |
| BR-ACQ-016 | **Hosted page** at `/f/{publicId}` (B6 public ID, rotatable), served without cookies, with `Content-Security-Policy: frame-ancestors` limited to the form's allowed origins (at most 10, `https` only; none means not embeddable), no third-party scripts, and the workspace's name. The page sends its answers from Folio's own origin, also inside a frame; other origins get the uniform 404 and CORS stays off (D183). Redirect URLs must be `https` and on an allowed origin |
| BR-ACQ-017 | **Spam defences** (D134, architecture §13 question 6). A hidden honeypot field; a time token signed when the page is rendered, valid from 3 seconds to 24 hours; B6 limits of 10 submissions per address per minute and 600 per form per minute (within B6's defaults); body at most 64 KiB; every field within its descriptor's length. A failed check returns the same success page to the sender and records the submission as `REJECTED` with `SPAM_SUSPECTED` (no lead, no submitted values). Answers a visitor can correct are 400 with a message per question and do not use up the token; one token makes at most one lead (D183). A `ChallengeVerifier` port exists with no adapter; adding one is a later decision |
| BR-ACQ-018 | **Consent.** Optional per form: a checkbox with the workspace's own text (1–1,000 characters), versioned with the form. When present and required, a submission without it is rejected with `CONSENT_MISSING`. The submission stores the form version and `consentGiven`; Folio does not write or judge the legal wording (D134, architecture §13 question 7; jurisdiction stays `[OPEN]`, W10) |
| BR-ACQ-019 | **Attribution report.** Counts of submissions `CREATED`, leads converted and leads disqualified, grouped by lead source option and by campaign (`utmCampaign` or `attribution.campaign`), for a period in the workspace time zone, limited to active leads the reader can see; test submissions do not count (D184). Read through Acquisition's public query, not by Analytics reading ACQ tables |

### Database

| Change | Definition |
|---|---|
| `capture_sources.kind` | New column: `CONNECTION` (existing rows) or `FORM`. `connection_id` becomes nullable with a check: set exactly when `CONNECTION` (expand, then constrain) |
| `capture_forms` | `source_id` (PK, composite FK, one form per `FORM` source), `public_id` and its hash, `allowed_origins` (text[] ≤ 10), `current_version`, `created_at`. The source's `version` is the one lock |
| `capture_form_versions` | PK `(workspace_id, source_id, version)`, `title` (≤ 100), `fields` (jsonb ≤ 32 KiB), `consent_text`, `consent_required`, `success_message` (≤ 500), `redirect_url`, `created_by_membership_id`, `created_at`. Never updated |
| `lead_submissions` | `consent_given boolean NULL`, `form_version integer NULL` added; rejection codes gain `SPAM_SUSPECTED`, `CONSENT_MISSING` |

### API

| Operation ID | Method and path | Permission | Notes |
|---|---|---|---|
| `createCaptureForm` | POST `/{workspaceId}/capture-forms` | `integrations.manage` | Creates the `FORM` source in `DRAFT` and version 1 |
| `getCaptureForm`, `listCaptureForms` | GET `/{workspaceId}/capture-forms…` | `integrations.read` | With embed snippet and public URL |
| `saveCaptureFormVersion` | POST `…/{sourceId}/versions` | `integrations.manage` | `{expectedVersion, title, fields, consent, successMessage, redirectUrl?, allowedOrigins}`; 400 `FORM_INVALID` naming the field |
| `rotateCaptureFormAddress` | POST `…/{sourceId}/rotate-address` | `integrations.manage` | Old address stops at once |
| Activate, pause, archive | Existing capture-source operations | | |
| `getPublicForm` | GET `/public/forms/{publicId}` | None (B6) | Fields, labels, consent, time token; 404 when not active |
| `submitPublicForm` | POST `/public/forms/{publicId}/submissions` | None (B6) | 202 with the success message or redirect; same answer for spam |
| `getAttributionReport` | GET `/{workspaceId}/reports/lead-sources` | `leads.read` (D184) | `from`, `to`, `groupBy (source \| campaign)`; at most 100 groups, totals over all |

### Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-139 | D | Bots flood a form with fake leads | Honeypot, time token, B6 limits, length caps, same response for spam, pause | AC-ACQ-018 | Medium: a determined human-paced attack passes until a challenge exists |
| TM-140 | T | The form page is framed by a hostile site for clickjacking or used to phish | `frame-ancestors` from the allowed origins only; Folio domain and workspace name shown; no cookies | AC-ACQ-019 | Low |
| TM-141 | I | The public address reveals the workspace or other forms | Random rotatable public ID; identical 404 for unknown and inactive | AC-ACQ-019 | Low |
| TM-142 | T | A redirect URL turns the form into an open redirect | `https` on an allowed origin only, validated on save | AC-ACQ-016 | Low |

### UI and UX

Mockups: [settings-forms.html](../../../design/mockups/settings-forms.html) (form list and builder with preview) and [form-public.html](../../../design/mockups/form-public.html) (the hosted page); the **Lead sources** report on [reports-sources.html](../../../design/mockups/reports-sources.html).

| View | Where | Content |
|---|---|---|
| Forms | Settings → Integrations, "Forms" section; builder at `/settings/forms/{id}` | List with status and submissions this week; builder with field list (add from lead fields, label, required, reorder), consent, after-submit, embedding, and a live preview; Share panel with link and frame snippet |
| Hosted form | `/f/{publicId}` | Workspace name, form title, fields with the required marker and the "email or phone" group, consent checkbox, Submit; success message |
| Lead sources | Reports → "Lead sources" | Period, group by source or campaign; table with leads, converted, disqualified, conversion rate; bars outside text |

### Tests

| ID | Level | Covers |
|---|---|---|
| TC-ACQ-008 | Integration | Forms: builder rules, versions, rule satisfaction, activation, rotation, permissions |
| TC-ACQ-009 | Integration | Public form endpoints: guard limits, origins and headers, spam defences, consent, processing into leads through the shared path, identical responses |
| TC-ACQ-010 | Integration | Attribution report: grouping, period and time zone, visibility |
| TC-ACQ-011 | Browser | Form builder, hosted form at 390 and 1440 px, keyboard and screen reader labels; Lead sources report |

Criteria: AC-ACQ-016 to AC-ACQ-022 in [acceptance criteria](acceptance-criteria.md#s8b-extensions-proposed-d134).

### Plan (milestone M19; chores in the [roadmap](../../implementation-plan.md#m19--forms-public-api-and-scoring))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M19-C03 | Forms as capture sources, builder, versions, hosted page, public endpoints, spam defences, consent | AC-ACQ-016–021 | M18 done |
| M19-C04 | Lead sources report | AC-ACQ-022 | M19-C03 |
