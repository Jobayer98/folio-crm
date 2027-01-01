# MOD-LEA Leads: specification

Status: Approved 2026-12-04 (D33); amended by the Analytics contracts (D36). Readiness: **Ready** (section N, 2026-12-05). §E and §J amended by D53 (M04 wireframes). BR-LEA-010 amended and the §G Input fields table added by D62 (owner decision 2026-12-06). `listLeads` numbered pages and visible total added by D61. §G duplicate-hint matching and `phoneRegion` added by D63 (accepted 2026-12-07, M04-C04). BR-LEA-021 (archived leads are not convertible) and 409 `LEAD_ARCHIVED` on `convertLead` added by D65 (owner decision 2026-12-08).
Integration-created leads (REQ-LEA-011, BR-LEA-016 addition, `createFromIntegration`, `duplicateLeadIds`) added 2026-12-20 by D121.
Purpose: exactly what a lead is, how it moves from New to Converted or Disqualified, who may act on it, and how conversion is carried out.
Depends on: [module index](../README.md), [domain model](../../architecture/domain-model.md) (lead lifecycle, BR-LEA-*), [WF-03, WF-05, WF-06, WF-09, WF-10](../../workflows/lead-lifecycle.md), [Customers](../customers/specification.md), [Tenancy](../tenancy/specification.md), [Platform](../platform/specification.md) (idempotency), [requirements](../../requirements.md) R05, R06, R12, decisions D03, D29.
Authoritative for: `REQ-LEA-*`, `US-LEA-*`, `BR-LEA-*` beyond the domain model's, the `leads` table, lead source values and operation IDs. Criteria: [acceptance-criteria.md](acceptance-criteria.md).

## In plain terms

A lead is an enquiry that isn't a customer yet. Someone captures it, it gets an owner, and it moves from New to Contacted to Qualified, or is disqualified with a reason. A qualified lead is converted in one safe step into a contact, and optionally a company and a deal; the lead stays as history. Folio warns about likely duplicates while typing. Leads that are finished can't be edited, only archived.

## A. Overview

| | |
|---|---|
| Module | MOD-LEA, `apps/api/src/leads`, schema `packages/database/src/schema/leads.ts`, web `apps/web/features/leads` |
| Release | MVP, CAP-009 (M04-C03, M04-C04), CAP-010 (M05-C03) |
| Actors | All roles within their scope |
| In scope | Capture, edit, assign, status changes, disqualification, archive and restore, duplicate hints, basic filters, conversion orchestration |
| Out of scope | Ingestion from forms, webhooks or ad platforms (CAP-060–CAP-063), routing rules (CAP-070), scoring (CAP-065), import (CAP-030), campaigns and attribution (CAP-064), configurable source lists |
| Depends on | TEN, CUS (conversion), SAL (conversion deal, M05), AUD, PLT |
| Owned data | `leads`, `lead_assignments` (from M30) |

## B. Functional requirements

| ID | Parent | Requirement | Release |
|---|---|---|---|
| REQ-LEA-001 | R05 | Capture a lead manually; it starts as New | M04-C03 |
| REQ-LEA-002 | R05 | Edit an open lead (New, Contacted, Qualified) within edit rights | M04-C03 |
| REQ-LEA-003 | R05 | Assign or reassign a lead within scope; Owner and Admin may unassign; nobody claims an unassigned lead for themselves | M04-C03 |
| REQ-LEA-004 | R05 | Change status along the allowed transitions; disqualify with a reason | M04-C03 |
| REQ-LEA-005 | R05 | Archive and restore any lead (Manager in scope, Owner, Admin); finished leads change only this way | M04-C03 |
| REQ-LEA-006 | R04 (W8) | Suggest possible duplicate leads by email or phone among visible active leads | M04-C04 |
| REQ-LEA-007 | R12 | List with cursor paging, sort and basic filters: status, owner, source, text, archived | M04-C03, C04 |
| REQ-LEA-008 | R06 | Convert a Qualified lead into a contact (new or reused), an optional company (new or reused) and an optional deal, atomically, once, idempotently | M05-C03 |
| REQ-LEA-009 | R14 | Audit every change | M04, M05 |
| REQ-LEA-010 | R09 | Offer Engagement the leads converted into a given record, for timelines (W11) | M06-C02 |
| REQ-LEA-011 | CAP-061 | Create a lead for an integration principal under every lead rule, with an explicit owner or none, and offer duplicate lookups that return IDs only (D121) | M13-C05 |

## C. User stories

| ID | Story | REQs |
|---|---|---|
| US-LEA-001 | As a rep, I want to capture a phone enquiry in seconds, so that no enquiry is lost | 001 |
| US-LEA-002 | As a rep, I want to mark a lead as contacted or qualified, so that my pipeline of prospects is honest | 004 |
| US-LEA-003 | As a rep, I want to disqualify a lead with a reason, so that we learn why leads don't buy | 004 |
| US-LEA-004 | As a manager, I want to hand a lead to the right person in my team, so that it is followed up quickly | 003 |
| US-LEA-005 | As a rep, I want to be warned that this person already exists as a lead or contact, so that we don't contact them twice | 006 |
| US-LEA-006 | As a rep, I want to convert a qualified lead into a contact, company and deal in one step, so that I don't retype anything | 008 |
| US-LEA-007 | As an admin, I want to archive junk leads, so that lists stay useful | 005 |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-LEA-001 to AC-LEA-033.

## E. Business rules

Shared: BR-LEA-001 to 004 ([domain model](../../architecture/domain-model.md#5-invariants)), visibility and editing ([§4](../../architecture/domain-model.md#4-ownership-and-visibility)).

| ID | Rule |
|---|---|
| BR-LEA-010 | Fields: first name, last name, company name (each at most 200), email, phone, source. **Last name required**, and **at least one of email and phone**; company name is optional, because B2C leads have none (*owner decision, D62*; replaces "at least one of first name, last name, company name, email or phone", D33). Leads created before D62 keep their data and must be completed when their fields are next edited |
| BR-LEA-011 | Email and phone follow BR-CUS-013 and BR-CUS-014. Lead emails are **not** unique: two leads may share an address, and duplicate hints flag it |
| BR-LEA-012 | Source is optional, one of `WEBSITE`, `REFERRAL`, `PHONE`, `EMAIL`, `WALK_IN`, `EVENT`, `SOCIAL_MEDIA`, `ADVERTISING`, `PARTNER`, `OTHER` (*settled by this specification, D33*; a workspace-configurable list is Post-MVP) |
| BR-LEA-013 | Allowed status changes: New → Contacted, New → Qualified, Contacted → Qualified; one step back for corrections, Contacted → New and Qualified → Contacted; New, Contacted or Qualified → Disqualified (reason required); Qualified → Converted only through conversion (*settled by this specification, D33*: the skip and the steps back) |
| BR-LEA-014 | Disqualification reason: free text, 1–500 code points (*settled by this specification, D33*; a reason list is Post-MVP) |
| BR-LEA-015 | Converted and Disqualified are final. Their fields, status and owner cannot change; they can be archived and restored |
| BR-LEA-016 | Owner on capture follows BR-CUS-015. On reassignment: Managers within scope; Owner and Admin to any active member or unassigned; nobody, including Owner and Admin, assigns an unassigned lead to themselves ([requirements](../../requirements.md#business-rules)) **Leads created by an integration** (D121): the owner is the one its capture source names (an active member) or none; the integration never owns the lead, and the self-claim rule does not apply. The integration principal needs `leads.create`, and `leads.assign` to set an owner (Platform §12) |
| BR-LEA-017 | Conversion: produced records are owned by the lead's owner, who must be active; an unassigned lead must be assigned before conversion (W9) |
| BR-LEA-018 | Conversion field mapping as in [WF-10](../../workflows/lead-lifecycle.md#wf-10--lead-conversion); values can be edited in the dialog; reused records are never changed |
| BR-LEA-019 | A converted lead stores the IDs it produced; they never change, even if those records are later archived or reassigned |
| BR-LEA-020 | A lead's display name is its first and last name; if both are empty, its company name; then its email; then its phone. Lists, detail, hints and the `name` sort use this value (*owner decision, D53*) |
| BR-LEA-021 | An archived lead cannot be converted: `convertLead` returns 409 `LEAD_ARCHIVED` and changes nothing; the user restores it first (`restoreLead`, `leads.archive`). Archival is independent of status: archiving and restoring keep the status, owner, produced-record IDs, activities and conversion history. A restored Converted lead stays final, so converting it again returns 409 `LEAD_FINAL`. The check runs under the lead's row lock, so a concurrent archive and conversion end in exactly one of the two outcomes (*owner decision, D65*) |

Audited actions: `lead.created`, `lead.updated`, `lead.reassigned`, `lead.status-changed`, `lead.disqualified`, `lead.archived`, `lead.restored`, `lead.converted`. Change sets may contain every lead field except the disqualification reason, which is recorded as changed without its value (BR-AUD-003, free text).

## F. Database design

| Column | Type | Null | Constraints |
|---|---|---|---|
| `id`, `workspace_id` | uuid | no | PK; unique `(workspace_id, id)`; RLS |
| `first_name`, `last_name`, `company_name` | text | yes | Each at most 200 |
| `email`, `normalized_email` | text | yes | As contacts; set together |
| `phone` | text | yes | E.164 pattern |
| `source` | text | yes | One of BR-LEA-012 |
| `status` | text | no | `NEW`, `CONTACTED`, `QUALIFIED`, `CONVERTED`, `DISQUALIFIED`; default `NEW` |
| `disqualification_reason` | text | yes | 1–500; set exactly when `DISQUALIFIED` |
| `owner_membership_id` | uuid | yes | Composite FK to memberships |
| `converted_at` | timestamptz | yes | Set exactly when `CONVERTED` |
| `converted_contact_id` | uuid | yes | Set exactly when `CONVERTED`; composite FK to contacts (added M05) |
| `converted_company_id`, `converted_deal_id` | uuid | yes | Only when `CONVERTED`; composite FKs (added M05) |
| `archived_at` | timestamptz | yes | |
| `version` | integer | no | Default 1 |
| `created_at`, `updated_at` | timestamptz | no | |

Checks: at least one identifying field (the pre-D62 minimum; D62's rule is enforced by the contract, the API and the forms until records created before D62 are completed, as in Customers §F). **Indexes:** `(workspace_id, status, created_at, id)`; `(workspace_id, owner_membership_id, created_at, id)`; `(workspace_id, normalized_email) WHERE normalized_email IS NOT NULL`; `(workspace_id, phone) WHERE phone IS NOT NULL`; `(workspace_id, converted_contact_id)` and `(workspace_id, converted_company_id)` for timelines (M06). **Concurrency:** optimistic `version` for edits, status changes, assignment and archive; conversion takes a row lock on the lead first ([architecture](../../architecture.md#cross-context-consistency)). **Migrations:** M04-C03 creates the table; M05-C03 adds the converted-record foreign keys.

**`lead_assignments`** (M30, D243): `id`, `workspace_id`, `lead_id` (removed with the lead), `owner_membership_id`, `assigned_at`. One row each time a lead gets an owner, at creation or later. The application adds and reads rows and never changes one.

## G. API design

Workspace-scoped; session, CSRF, Origin; hidden or missing returns 404.

| Operation ID | Method and path | Permission | Request | Success | Errors |
|---|---|---|---|---|---|
| `listLeads` | GET `/leads` | `leads.read` | `cursor`, `limit`, `sort` (`createdAt`, `updatedAt`, `name`), `direction`, `status` (repeatable), `owner`, `source`, `q`, `archived` (`false` default, `true`, `all`), `page` (numbered pages, 1–10,000; not with `cursor`). Returns `total`: the leads matching the filters **that the viewer can see** (D61). Default sort newest first | 200 list | 400 |
| `createLead` | POST `/leads` | `leads.create` | Fields per BR-LEA-010 and the Input fields table (D62), optional `ownerMembershipId` | 201 | 400, 403 |
| `getLead` | GET `/leads/{leadId}` | `leads.read` | — | 200 with converted IDs | 404 |
| `updateLead` | PATCH `/leads/{leadId}` | `leads.update` | `expectedVersion` plus fields | 200 | 400, 404, 409 `VERSION_CONFLICT`, 409 `LEAD_FINAL` |
| `assignLead` | POST `/leads/{leadId}/assign` | `leads.assign` | `{expectedVersion, ownerMembershipId: uuid or null}` | 200 | 400, 403, 404, 409 |
| `transitionLead` | POST `/leads/{leadId}/transition` | `leads.update` | `{expectedVersion, toStatus, reason?}` (`toStatus` never `CONVERTED`) | 200 | 409 `INVALID_TRANSITION`, 404, 409 |
| `archiveLead` | DELETE `/leads/{leadId}` | `leads.archive` | `expectedVersion` query | 204 | 404, 409 |
| `restoreLead` | POST `/leads/{leadId}/restore` | `leads.archive` | `{expectedVersion}` | 200 | 404, 409 |
| `findDuplicateLeads` | GET `/leads/duplicates` | `leads.read` | `email`, `phone`, `phoneRegion`, `excludeId`; equal normalized email or equal E.164 phone (D63) | 200, at most 5 visible active leads | 400, 429 |
| `convertLead` | POST `/leads/{leadId}/convert` | `leads.convert` | `Idempotency-Key`; body as in [API contracts](../../api-contracts.md#lead-conversion-m05) with field values per BR-LEA-018 | 200 `{leadId, contactId, companyId, dealId}` | 400, 404, 409 (`LEAD_ARCHIVED`, `LEAD_NOT_QUALIFIED`, `LEAD_FINAL`, `EMAIL_IN_USE`, `IDEMPOTENCY_CONFLICT`), 400 `OWNER_INACTIVE` |

Duplicate hints share the Customers limit (60 per minute per member, one window across all hint operations, D63). The lead form shows look-alike leads and contacts in one panel.

### Input fields

What a caller must send, may send and must not leave empty, per write operation (D62; the format of Customers §G, D60). **Required** means the request fails with 400 when the field is missing or empty. Common to every row: text is trimmed and control characters are rejected; on create an omitted or empty optional field is stored as null; on update an omitted field is unchanged and null (or empty) clears an optional field. `phoneRegion` only interprets `phone` and is never stored. Commands other than create also need `expectedVersion` (409 `VERSION_CONFLICT` when stale); `updateLead` needs at least one field besides `expectedVersion` and `phoneRegion`. Converted and Disqualified leads refuse `updateLead`, `assignLead` and `transitionLead` with 409 `LEAD_FINAL`.

| Field | `createLead` | `updateLead` | Form | Rule |
|---|---|---|---|---|
| `lastName` | **Required**, 1–200 code points (400 under `lastName`) | Optional; may change, never null or empty (400) | `*` | BR-LEA-010, D62, AC-LEA-002 |
| `firstName` | Optional, at most 200 | Optional; null clears | No marker | BR-LEA-010 |
| `companyName` | Optional, at most 200 (B2C leads have none) | Optional; null clears | No marker; hint "Optional." | BR-LEA-010, D62 |
| `email`, `phone` (group) | **At least one required** (400 under `emailOrPhone`) | Each optional; at least one must remain after the change, checked against the stored lead | One fieldset "Email or phone" whose legend carries the `*`, with a hint; the inputs carry no marker | BR-LEA-010, D62, AC-LEA-002 |
| `email` | Display form kept, at most 254 bytes; not unique | As create | — | BR-LEA-011 |
| `phone` (+ `phoneRegion`) | E.164; without a leading `+`, read in `phoneRegion`, else the workspace default region, else 400 | As create | — | BR-LEA-011 (BR-CUS-013) |
| `source` | Optional, one of BR-LEA-012 | Optional; null clears | Select, "Not set" | BR-LEA-012, AC-LEA-003 |
| `ownerMembershipId` | Optional; omitted = the creator; null = unassigned (Owner and Admin only) | Not accepted: use `assignLead` | Create only | BR-LEA-016, AC-LEA-005 |

| Field | `assignLead` | `transitionLead` | `restoreLead` | Rule |
|---|---|---|---|---|
| `expectedVersion` | **Required** | **Required** | **Required** | Concurrency |
| `ownerMembershipId` | **Required**; a membership ID or null (unassign, Owner and Admin only) | — | — | BR-LEA-016, AC-LEA-011 to 014 |
| `toStatus` | — | **Required**; one of the statuses; the pair must be in BR-LEA-013 (else 409 `INVALID_TRANSITION`) | — | BR-LEA-013, AC-LEA-008, AC-LEA-010 |
| `reason` | — | **Required if** `toStatus` is `DISQUALIFIED` (1–500 code points); refused otherwise (400) | — | BR-LEA-014, AC-LEA-009 |

`archiveLead` takes only `expectedVersion`, as a query parameter, and no body.

## H. Cross-module contracts

| Offered (`leads/public.ts`) | Used by | Behaviour |
|---|---|---|
| `convertedLeadsFor(uow, actor, {contactId? companyId? dealId?})` | ENG timelines (W11) | Visible converted leads that produced the record |
| `assertVisible(uow, actor, leadIds)` | ENG (activity and task targets) | Not found unless every lead exists and is visible (V-01, D40) |
| `summaries(uow, actor, ids)` | ENG, ANL | Display name, status, archived flag, or restricted marker |
| `query(uow, actor, request)`, `search(uow, actor, q, limit)`, `conversionCohort(uow, actor, {from, to, ownerScope})` | ANL (M08) | As Customers, plus the lead-conversion counts ([Analytics §H](../analytics/specification.md#h-cross-module-contracts), D36) |
| `createFromIntegration(uow, principal, input, ownerMembershipId \| null \| routing)` (from M13; routing from M20) | ACQ | Same validation as `createLead` (BR-LEA-010, 011, 012, §G); BR-LEA-016 for integrations; audits `lead.created` with actor kind `INTEGRATION`; returns the lead ID, and with routing what it chose, or a validation error naming the field |
| Participant kind `assignment-policy` (from M20, D189) | AUT registers `automation.routing` | Called with the new lead's ID inside the creating transaction; returns the owner or nobody. Leads checks `leads.assign`, sets the owner and writes the audit entry |
| `duplicateLeadIds(uow, {normalizedEmail?, e164Phone?}, limit ≤ 5)` (from M13) | ACQ | Active leads with an equal normalized email or E.164 phone; IDs only; ignores visibility, so callers must filter before showing (BR-ACQ-007) |
| Purger | PLT | Deletes the workspace's leads |

| Uses | For |
|---|---|
| TEN `visibilityScope`, `assertActiveMember` | Every operation |
| CUS `createForConversion`, `assertReusable` | Conversion (registry row 6) |
| SAL `createDealForConversion` | Conversion (row 7); its contract is defined in the Sales specification |
| PLT unit of work, idempotency | Conversion |
| AUD `append` | Every change |

Transaction ownership: Leads owns the conversion unit of work and its lock order (lead first). No events (D28).

## I. Authorization and security

| Permission | Owner | Admin | Manager | Rep |
|---|---|---|---|---|
| `leads.read`, `leads.update` | All | All | Scope | Own |
| `leads.create` | ✓ | ✓ | ✓ (owner in scope) | ✓ (self) |
| `leads.assign` | Any active member or unassign, not self for unassigned leads | Same | Within scope | — |
| `leads.archive` | All | All | Scope | — |
| `leads.convert` | All | All | Scope | Own |

| Threat | Control | Criterion |
|---|---|---|
| Converting someone else's lead, or reusing an invisible contact | Edit right on the lead; `assertReusable` | AC-LEA-021, AC-LEA-022 |
| Double conversion by double-click or race | Row lock, status check, idempotency key | AC-LEA-019, AC-LEA-020 |
| Converting an archived lead, or re-converting a restored one | Archived check and final-status check under the row lock (BR-LEA-021) | AC-LEA-035 |
| Self-claiming unassigned leads | BR-LEA-016 | AC-LEA-011 |
| Duplicate hints leaking invisible leads | Scope filter | AC-LEA-016 |
| Tampering with a finished lead | BR-LEA-015 | AC-LEA-013 |

## J. UI and UX

| Page | Route (proposed) | Contents |
|---|---|---|
| Leads | `/w/{workspaceId}/leads` | Toolbar (search, status chips, owner, source, archived), table (name or company, status badge, source, owner, created), "New lead" |
| Lead detail | `/w/{workspaceId}/leads/{leadId}` | Summary and edit, status control showing only allowed next steps, Disqualify dialog (reason), Convert button for Qualified leads, assign control by permission, timeline (M06), converted links when Converted |
| New lead | Dialog on desktop, page on mobile | Fields with duplicate-hint panel (leads and contacts) |
| Convert dialog | From lead detail | Contact: create (pre-filled) or reuse (search visible contacts); company: none, create (pre-filled) or reuse; optional deal (title, amount, pipeline, Open stage). Never optimistic; the dialog stays open until the server answers ([UI design](../../ui-ux.md#interaction-rules)) |

States as in Customers. The status chips are built from the status list in the generated API types, not hard-coded labels (D51 note). The status control offers only the allowed next steps (BR-LEA-013), labelling steps back as corrections. The Convert button appears only with M05-C03, only on Qualified leads that are not archived; an archived Qualified lead's banner says it must be restored first ("Restore it to convert it" for members who may restore it) (BR-LEA-021). Approved wireframes (D53): https://claude.ai/artifact/1WW4Z7T9cDEKhhNDs951fg (pages C03, C04). Final leads show a read-only banner ("Converted on …" with links, or "Disqualified: reason"). Status badges pair colour with text.

## K. Non-functional

Proposed targets: lists p95 under 300 ms with 100,000 leads per workspace; conversion p95 under 500 ms (several inserts and audits in one transaction). Measured in M09.

## L. Testing

| ID | Level | Covers |
|---|---|---|
| TC-LEA-001 | Unit | Transition table, including every forbidden pair |
| TC-LEA-002 | Integration | Capture, edit, finality, archive and restore, validation |
| TC-LEA-003 | Integration | Assignment rules per role, self-claim, inactive owner |
| TC-LEA-004 | Integration | Visibility and cross-tenant IDs; RLS with app credentials |
| TC-LEA-005 | Integration | Duplicate hints filtered by scope |
| TC-LEA-006 | Integration, separate connections | Conversion: atomicity with injected failures, concurrency, idempotency, reuse rules, currency lock, archived leads (BR-LEA-021) |
| TC-LEA-007 | Contract | Every operation and error |
| TC-LEA-008 | Browser | List, filters, status control, disqualify and convert dialogs, text rendering, 320 px |

## M. Implementation plan

| Chore | Scope |
|---|---|
| M04-C03 | Table, capture, edit, assign, transitions, archive, list and detail UI |
| M04-C04 | Duplicate hints (with Customers), basic filters, permission regression |
| M05-C03 | Converted-record foreign keys, `convertLead`, conversion dialog (after the Sales specification's `createDealForConversion`) |
| M06-C02 | `convertedLeadsFor` |

## N. Readiness

**Ready** (2026-12-05). Every item is met:

- [x] This specification approved, including BR-LEA-010 identifying fields, BR-LEA-012 source list, BR-LEA-013 skip and steps back, and BR-LEA-014 reason format (D33)
- [x] Self-claim correction confirmed (D33)
- [x] Customers specification, TA-1 and `libphonenumber-js` approved (D33)
- [x] D01, D02, D14 accepted (D44)
- [x] D03 accepted (D52)
- [x] Threat model M04 section accepted (D34)
- [x] For M05-C03: Sales specification approved (D34)

## S8b extensions: proposed (D134)

Status: **Proposed 2026-12-21 (D134, session S8b, written under D128). Accepted 2026-12-21 (D150).** Everything above this heading is unchanged. Covers CAP-065 rule-based lead scoring ([architecture §8.2](../../architecture/post-mvp-architecture.md#82-lead-scoring-cap-065-in-mod-lea)). The lead source becoming an option set is specified with [Customization](../customization/specification.md) (BR-CFG-014, D129).

### In plain terms

An Owner or Admin writes a few scoring rules: "+20 if the source is Website", "+30 if the budget is over 10,000", "−10 if no phone". Each lead gets a score, a label such as Hot, Warm or Cold, and a list of the rules that gave it its points, so a rep can see why. Scores update shortly after a lead changes, and the whole workspace is rescored when the rules change.

### Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-LEA-012 | Owners and Admins define a scoring model: ordered rules, each a condition on lead fields with points and a label, and score bands; each saved model is a new immutable version | M19 |
| REQ-LEA-013 | Each lead's score and the rules that fired are computed with the shared condition engine and stored on the lead; the score updates after the lead changes and after the model changes | M19 |
| REQ-LEA-014 | Members who can see a lead see its score, band and breakdown; lists sort and filter by score and band | M19 |

### Rules

| ID | Rule |
|---|---|
| BR-LEA-022 | **Model.** One active model per workspace. Rules (at most 50): a condition (filter tree on lead descriptors, built-in and custom; Platform §11), integer points from −100 to 100, a label (1–60). Bands: 1 to 5, each a name (1–30) and a minimum score, strictly increasing. At least one rule; band names differ; the score fields are not usable in a rule (D185). Saving creates an immutable version; activating a version, also an earlier one, starts rescoring |
| BR-LEA-023 | **Score.** The sum of the points of matching rules, an integer clamped to −1,000 … 1,000; band is the highest band whose minimum the score reaches, or none. `score_breakdown` stores the matching rule indexes and labels of the version used |
| BR-LEA-024 | **Evaluation** uses the condition engine (B8, `matches`) with a `SYSTEM` principal of workspace-wide visibility, because the model's author is an Owner or Admin who can see every lead. A rule whose condition no longer validates (archived field) is skipped and the model shows "needs attention" (Platform §19) |
| BR-LEA-025 | **When.** A lead created or updated is rescored by a job shortly after commit (debounced 10 seconds per lead); a new active version rescores every active lead by cursor in batches of 500. A lead's score changes are not audited (derived data); model changes are (`scoring-model.saved`, `.activated`) |
| BR-LEA-026 | **Permission** `scoring.manage` (Owner, Admin; not delegable). Score and band are read with `leads.read` and the lead's visibility; they are never written by clients |

### Database

`scoring_models` (`id`, `workspace_id`, `version`, `rules` jsonb ≤ 64 KiB, `bands` jsonb, `status` (`DRAFT`, `ACTIVE`, `SUPERSEDED`), `created_by_membership_id`, `created_at`, `activated_at`, and the rescoring's `rescoring`, `rescore_cursor`, `rescored_count`, `rescore_total`; one `ACTIVE` per workspace; rules and bands are not updatable by the application). `leads` gains `score integer NULL`, `score_band text NULL`, `score_breakdown jsonb NULL`, `scored_version integer NULL`, `scored_lead_version integer NULL` (the lead version the score was made from, D185), `scored_at timestamptz NULL`, and an index `(workspace_id, score desc)`.

### API

| Operation ID | Method and path | Permission | Notes |
|---|---|---|---|
| `getScoringModel`, `listScoringModelVersions` | GET `/{workspaceId}/scoring-model…` | `leads.read` | The active version, then a saved one not yet active; attention per rule. Versions: `limit`, `before` |
| `saveScoringModel` | POST `/{workspaceId}/scoring-model/versions` | `scoring.manage` | `{expectedVersion, rules, bands}`; 400 `MODEL_INVALID` naming the rule or band, 409 `VERSION_CONFLICT` |
| `activateScoringModel` | POST `…/versions/{version}/activate` | `scoring.manage` | 202, rescoring progress on the model |
| `testScoringModel` | POST `/{workspaceId}/scoring-model/test` | `scoring.manage` | `{rules, bands, leadId}` → score and breakdown, nothing stored |
| Lead operations (existing) | | | Responses add `score`, `scoreBand`, `scoreBreakdown`; `queryLeads` and saved views sort and filter by score and band once a model is active |

Event: `EVT-leads.lead-scored.v1` is **not** emitted until a consumer is approved (D28); AUT may use the score through conditions on current state.

### Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-147 | D | A model with many costly conditions slows the workspace | 50 rules; each lead rests 10 seconds; batches of 500, 10 per workspace in a round (D185) | AC-LEA-038 | Low |
| TM-148 | T | A condition is used to inject queries | Filter trees through the one compiler (P5) | AC-LEA-036 | Low |

### UI and UX

Mockup: [settings-scoring.html](../../../design/mockups/settings-scoring.html) (rules, bands, test on a lead) and the score badge on [leads-views.html](../../../design/mockups/leads-views.html). The lead page shows the score with its band and a "Why this score" popover listing the rules that fired.

### Tests

| ID | Level | Covers |
|---|---|---|
| TC-LEA-021 | Integration | Model validation, versions, activation, evaluation through B8, clamping, bands, skipped invalid rules, rescoring by cursor and per lead, permissions |
| TC-LEA-022 | Browser | Scoring settings, test dialog, score badge and breakdown on lists and the lead page; states; 390 and 1440 px; keyboard |

Criteria: AC-LEA-036 to AC-LEA-040 in [acceptance criteria](acceptance-criteria.md#s8b-extensions-proposed-d134).

### Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M19-C05 | Scoring model, evaluation, rescoring jobs, score on leads; settings and badges | AC-LEA-036–040 | M19-C03, M12-C07 |
