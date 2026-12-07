# MOD-CUS Customers: specification

Status: Approved 2026-12-04 (D33); amended by TA-2 (D35), the Analytics contracts (D36) and list totals with numbered pages (D57). Readiness: **Ready** (section N, 2026-12-05). §E, §J and §M amended by D53 (M04 wireframes). §G input-field table added by D60 (proposed 2026-12-06). §G duplicate-hint matching and `phoneRegion` added by D63 (accepted 2026-12-07, M04-C04). BR-CUS-011 and the contact rows amended by D62 (owner decision 2026-12-06: contacts need a last name and an email or phone).
Purpose: exactly what companies and contacts are, who may do what with them, and how they are stored and served in M04.
Depends on: [module index](../README.md), [domain model](../../architecture/domain-model.md) (BR-CUS-*, §4 visibility), [WF-05, WF-10, WF-11](../../workflows/lead-lifecycle.md), [Tenancy](../tenancy/specification.md) (`visibilityScope`, `assertActiveMember`), [Audit](../audit/specification.md), [validation standards](../../validation-standards.md), [requirements](../../requirements.md) R04, R12, decisions D03, D29, D32.
Authoritative for: `REQ-CUS-*`, `US-CUS-*`, `BR-CUS-*` beyond the domain model's, Customers tables and operation IDs. Criteria: [acceptance-criteria.md](acceptance-criteria.md).

## In plain terms

Customers holds the businesses a workspace sells to (companies) and the people it deals with (contacts). A contact can belong to one company. Two active contacts can't share an email address. Folio suggests possible duplicates but never merges them. Records are archived, never deleted. Who sees and edits them follows the role and ownership rules every module shares.

## A. Overview

| | |
|---|---|
| Module | MOD-CUS, `apps/api/src/customers`, schema `packages/database/src/schema/customers.ts`, web `apps/web/features/customers` |
| Release | MVP, CAP-006, CAP-007, CAP-008. M04-C01 companies, M04-C02 contacts, M04-C04 duplicate hints and basic filters |
| Actors | All roles within their scope |
| In scope | Company and contact create, read, edit, reassign, archive, restore; contact–company link; duplicate hints; basic list filters; capabilities for Sales, Leads, Engagement and Analytics |
| Out of scope | Merge (CAP-034), import and export (CAP-030, CAP-031), custom fields (CAP-040), lifecycle stages (CAP-101), tags (CAP-033), attachments (CAP-035), bulk reassignment (CAP-043) |
| Depends on | TEN, AUD, PLT |
| Owned data | `companies`, `contacts` |

## B. Functional requirements

| ID | Parent | Requirement | Release |
|---|---|---|---|
| REQ-CUS-001 | R04 | Create, read and edit companies within scope | M04-C01 |
| REQ-CUS-002 | R04 | Create, read and edit contacts within scope, optionally linked to one visible, active company | M04-C02 |
| REQ-CUS-003 | R04 | Enforce that an active contact's normalized email is unique in the workspace | M04-C02 |
| REQ-CUS-004 | R03 | Reassign companies and contacts within the reassigning member's scope; Owner and Admin may also unassign | M04-C01, C02 |
| REQ-CUS-005 | R04 | Archive and restore companies and contacts (Manager in scope, Owner, Admin) | M04-C01, C02 |
| REQ-CUS-006 | R04 | Suggest possible duplicate contacts (email, phone) and companies (domain, name) among visible active records; never merge (W8) | M04-C04 |
| REQ-CUS-007 | R12 | List with cursor paging, sort, and basic filters: owner, status, company, text | M04-C01, C02, C04 |
| REQ-CUS-008 | R14 | Audit every change | M04 |
| REQ-CUS-009 | R06 | Offer conversion capabilities to Leads (create or check reuse within its unit of work) | M05-C03 |

## C. User stories

| ID | Story | REQs |
|---|---|---|
| US-CUS-001 | As a rep, I want to record a new customer company with its website and phone, so that the team knows who we sell to | 001 |
| US-CUS-002 | As a rep, I want to add a contact and link them to their company, so that I see everyone I know there | 002 |
| US-CUS-003 | As a rep, I want to be warned when a person may already exist, so that I don't create a duplicate | 003, 006 |
| US-CUS-004 | As a manager, I want to move a departed rep's customers to someone in my team, so that nobody is neglected | 004 |
| US-CUS-005 | As an admin, I want to archive an old company and bring it back if needed, so that lists stay useful without losing history | 005 |
| US-CUS-006 | As a rep, I want to filter my contacts by company or search by name, so that I find people quickly | 007 |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-CUS-001 to AC-CUS-030.

## E. Business rules

Shared rules: BR-CUS-001 to 003 ([domain model](../../architecture/domain-model.md#5-invariants)), visibility and editing ([§4](../../architecture/domain-model.md#4-ownership-and-visibility)).

| ID | Rule |
|---|---|
| BR-CUS-010 | Company: name required (1–200 code points). Optional: domain, website, industry (free text, at most 100), phone, address (plain text, at most 500, line breaks kept) (*settled by this specification, D33*: industry is free text, not a list) |
| BR-CUS-011 | Contact: **last name required** (1–200), and **at least one of email and phone**. Optional: first name (at most 200), job title (at most 200), company (*owner decision, D62*; replaces "at least one of first name and last name", D33). Contacts created before D62 keep their data and must be completed when their fields are next edited |
| BR-CUS-012 | Domain is a lowercase hostname without scheme or path, at most 253 characters; website is an absolute http or https URL, at most 2,048. Neither is ever fetched by the server |
| BR-CUS-013 | Phone is stored in E.164. Input without a leading `+` is read using the region chosen in the input, which defaults to the workspace's default phone region (TA-1); ambiguous input is rejected |
| BR-CUS-014 | Email: trimmed display value kept; normalized lowercase value used for uniqueness and matching (D03) |
| BR-CUS-015 | Owner defaults to the creator. A Rep's records are always their own; a Manager may choose a member in scope; Owner and Admin may choose any active member or leave it unassigned |
| BR-CUS-016 | Archiving a company keeps its contacts linked and shows the company as archived; a new link to an archived company is refused (WF-11) |
| BR-CUS-017 | Archiving a contact frees its email for another active contact. Restoring a contact whose email is now used by an active contact fails with a conflict that reveals nothing about that contact (W8 disclosure rule) |
| BR-CUS-018 | Restore rights equal archive rights: a Manager within scope, Owner, Admin (*settled by this specification, D33*) |
| BR-CUS-019 | Archived records are hidden from default lists, duplicate hints and pickers, and stay readable by direct link within scope |
| BR-CUS-020 | A contact shows its company's name only if the viewer can see the company; otherwise "restricted company" with no link |
| BR-CUS-021 | Archived companies and contacts stay editable by members with edit rights on them; archiving changes where a record appears (BR-CUS-019), not who may edit it (*owner decision, D53*) |

Audited actions: `company.created`, `company.updated`, `company.reassigned`, `company.archived`, `company.restored`, and the same for `contact.*`. Change sets may contain names, domain, website, industry, phone, email, job title, company ID and owner; address changes are recorded as changed without values (BR-AUD-003).

## F. Database design

Common columns on both tables: `id` uuid PK; `workspace_id` uuid not null; `owner_membership_id` uuid null with composite FK to memberships; `archived_at` timestamptz null; `version` integer not null default 1; `created_at`, `updated_at`. Unique `(workspace_id, id)`. RLS by `app.workspace_id`.

| Table | Column | Type | Null | Constraints |
|---|---|---|---|---|
| `companies` | `name` | text | no | 1–200 code points, trimmed |
| | `domain` | text | yes | Lowercase hostname pattern, at most 253 |
| | `website` | text | yes | At most 2,048; `^https?://` |
| | `industry` | text | yes | At most 100 |
| | `phone` | text | yes | `^\+[1-9][0-9]{1,14}$` |
| | `address` | text | yes | At most 500 |
| `contacts` | `first_name`, `last_name` | text | yes | Each at most 200; check: at least one non-empty |
| | `email` | text | yes | Display form, at most 254 bytes |
| | `normalized_email` | text | yes | Lowercase of `email`; set exactly when `email` is set |
| | `phone` | text | yes | E.164 pattern |
| | `job_title` | text | yes | At most 200 |
| | `company_id` | uuid | yes | Composite FK `(workspace_id, company_id)` to companies, restrict |

```mermaid
erDiagram
  WORKSPACE_MEMBERSHIPS |o--o{ COMPANIES : "owner_membership_id"
  WORKSPACE_MEMBERSHIPS |o--o{ CONTACTS : "owner_membership_id"
  COMPANIES |o--o{ CONTACTS : "company_id"
```

**Required fields in the database (D62).** The table checks the pre-D62 minimum (at least one name); D62's last-name and email-or-phone rule is enforced by the contract, the API and the forms. `[OPEN]` Add the database checks once records created before D62 are completed (two exist in the owner's local database); a `NOT VALID` check is not used because it would refuse archiving or reassigning those records.

**Indexes.** Contacts: partial unique `(workspace_id, normalized_email) WHERE archived_at IS NULL AND normalized_email IS NOT NULL` (BR-CUS-001); `(workspace_id, owner_membership_id, created_at, id)`; `(workspace_id, company_id)`; `(workspace_id, phone) WHERE phone IS NOT NULL`. Companies: `(workspace_id, owner_membership_id, created_at, id)`; `(workspace_id, domain) WHERE domain IS NOT NULL`. Text search uses bounded `ILIKE` with escaped wildcards until M08 adds trigram indexes from measured plans.

**Concurrency.** Optimistic `version` on every update, reassign, archive and restore; stale versions get 409 `VERSION_CONFLICT`. Email uniqueness races are resolved by the unique index (409 `EMAIL_IN_USE`).

**Migrations.** M04-C01 `companies`; M04-C02 `contacts`; additive, with RLS in the same migration. Archival: no purge; erased only with the workspace.

## G. API design

Workspace-scoped (`/api/v1/workspaces/{workspaceId}`). Session, CSRF and Origin as everywhere. Hidden or missing records return 404.

| Operation ID | Method and path | Permission | Notes | Errors |
|---|---|---|---|---|
| `listCompanies` | GET `/companies` | `companies.read` | `cursor`, `limit` (25, max 100), `sort` (`name`, `createdAt`, `updatedAt`), `direction`, `owner` (membership ID, or `unassigned` for Owner and Admin), `status` (`active` default, `archived`, `all`), `q` (1–100), `page` (numbered pages, 1–10,000; not with `cursor`). Returns `total`: the number of companies matching the filters **that the viewer can see** (D57) | 400 |
| `createCompany` | POST `/companies` | `companies.create` | Fields per BR-CUS-010, optional `ownerMembershipId` | 400, 403 |
| `getCompany` | GET `/companies/{companyId}` | `companies.read` | Includes `version`, owner summary | 404 |
| `updateCompany` | PATCH `/companies/{companyId}` | `companies.update` | `expectedVersion` plus changed fields; `ownerMembershipId` requires `companies.reassign` | 400, 403, 404, 409 |
| `archiveCompany` | DELETE `/companies/{companyId}` | `companies.archive` | `expectedVersion` as query; 204 | 404, 409 |
| `restoreCompany` | POST `/companies/{companyId}/restore` | `companies.archive` | `{expectedVersion}` | 404, 409 |
| `findDuplicateCompanies` | GET `/companies/duplicates` | `companies.read` | `name`, `domain`, `excludeId`; at most 5 visible active matches: domain equal, or name starting with the typed name, case-insensitive (D63) | 400, 429 |
| `listContacts` | GET `/contacts` | `contacts.read` | As companies, plus `companyId` | 400 |
| `createContact` | POST `/contacts` | `contacts.create` | Fields per BR-CUS-011 and the Input fields table (D62) | 400, 403, 404 (company), 409 `EMAIL_IN_USE`, 409 `COMPANY_ARCHIVED` |
| `getContact` | GET `/contacts/{contactId}` | `contacts.read` | Company shown per BR-CUS-020 | 404 |
| `updateContact` | PATCH `/contacts/{contactId}` | `contacts.update` | As companies; email and company rules apply | 400, 403, 404, 409 |
| `archiveContact` | DELETE `/contacts/{contactId}` | `contacts.archive` | 204 | 404, 409 |
| `restoreContact` | POST `/contacts/{contactId}/restore` | `contacts.archive` | | 404, 409 `EMAIL_IN_USE` |
| `findDuplicateContacts` | GET `/contacts/duplicates` | `contacts.read` | `email`, `phone`, `phoneRegion`, `excludeId`; at most 5; equal normalized email or equal E.164 phone, the phone read by BR-CUS-013 (D63, AC-CUS-022) | 400, 429 |

Duplicate-hint endpoints share the general API limit plus 60 calls per minute per member (*settled by this specification, D33*), because they are called while typing (debounced 300 ms). The 60 calls are one window shared by the Customers and Leads hint operations, and the limit fails closed (503) when Redis is unavailable (D63). Input that is not yet a valid domain or a readable phone matches nothing rather than failing (D63).

### Input fields

What a caller must send, may send and must not leave empty, per write operation (D60, proposed). This table restates BR-CUS-010 to BR-CUS-015 and changes no behaviour; the business rules stay authoritative, and the OpenAPI input schemas, the `packages/contracts` schemas and the forms must agree with it. **Required** means the request fails with 400 when the field is missing or empty. Response schemas list every key as present (null when not set), which is a different thing. The DB `Null` column in §F describes storage, not input.

Common to every row: text is trimmed and control characters are rejected; on create an omitted or empty optional field is stored as null; on update an omitted field is unchanged and null (or empty) clears an optional field. `phoneRegion` only interprets `phone` and is never stored. Updates also need `expectedVersion` (409 `VERSION_CONFLICT` when stale) and at least one field other than `expectedVersion` and `phoneRegion`.

| Field | `createCompany` | `updateCompany` | Form | Rule |
|---|---|---|---|---|
| `name` | **Required**, 1–200 code points | Optional; null or empty is refused | `*` | BR-CUS-010, AC-CUS-002 |
| `domain`, `website`, `industry`, `address` | Optional | Optional; null clears | No marker | BR-CUS-010, BR-CUS-012 |
| `phone` (+ `phoneRegion`) | Optional; without a leading `+`, read in `phoneRegion`, else the workspace default region, else 400 | As create; null clears | No marker | BR-CUS-013, AC-CUS-005 |
| `ownerMembershipId` | Optional; omitted = the creator; null = unassigned (Owner and Admin only) | Optional; reassigns, needs `companies.reassign` | Create only | BR-CUS-015, AC-CUS-017 |

| Field | `createContact` | `updateContact` | Form | Rule |
|---|---|---|---|---|
| `lastName` | **Required**, 1–200 code points (400 under `lastName`) | Optional; may change, never null or empty (400) | `*` | BR-CUS-011, D62, AC-CUS-003 |
| `firstName` | Optional, at most 200 | Optional; null clears | No marker | BR-CUS-011 |
| `email`, `phone` (group) | **At least one required** (400 under `emailOrPhone`: "Enter an email address or a phone number.") | Each optional; at least one must remain after a field change, checked against the stored contact (reassigning alone does not check) | One fieldset "Email or phone" whose legend carries the `*`, with the hint "Enter an email address, a phone number or both."; the inputs carry no marker | BR-CUS-011, D62, AC-CUS-003 |
| `email` | Unique among active contacts, else 409 `EMAIL_IN_USE`; display form kept, at most 254 bytes | As create; null clears (if the group rule still holds) | — | BR-CUS-001, BR-CUS-014, AC-CUS-008 |
| `phone` (+ `phoneRegion`) | As companies | As companies; null clears (if the group rule still holds) | — | BR-CUS-013 |
| `jobTitle` | Optional, at most 200 | Optional; null clears | No marker | BR-CUS-011 |
| `companyId` | Optional; must be a visible company (else 404) that is active (else 409 `COMPANY_ARCHIVED`) | As create for a new link; null unlinks | Searchable picker, no marker | BR-CUS-016, AC-CUS-011, AC-CUS-012 |
| `ownerMembershipId` | As companies | Optional; reassigns, needs `contacts.reassign` | Create only | BR-CUS-015, AC-CUS-016 |

## H. Cross-module contracts

| Offered (`customers/public.ts`) | Used by | Behaviour |
|---|---|---|
| `assertVisible(uow, actor, {companyIds?, contactIds?})` | SAL, ENG | Fails with not-found unless every ID exists in the workspace and is visible |
| `summaries(uow, actor, ids)` | SAL (cards), ENG (timeline), ANL | Display name and archived flag for visible records; restricted marker otherwise |
| `createForConversion(uow, actor, owner, {contact, company})` | LEA | Same validation and audit as the public create; returns IDs |
| `assertReusable(uow, actor, {contactId?, companyId?})` | LEA | Visible and active; reuse never changes the record (BR-LEA-004) |
| `contactIdsForCompany(uow, actor, companyId, limit)` | ENG (W11 timelines) | IDs of visible contacts of the company, at most `limit` (TA-2, D35) |
| `query(uow, actor, request)`, `search(uow, actor, q, limit)` | ANL (M08) | Filters with registered descriptors through the Platform compiler; search returns visible summaries ([Analytics §H](../analytics/specification.md#h-cross-module-contracts), D36) |
| Purger | PLT erasure runner | Deletes the workspace's contacts, then companies |

Uses: TEN `visibilityScope`, `assertActiveMember`, `describeMembers`; AUD `append`; PLT unit of work. No events (D28). Prohibited: other modules reading `companies` or `contacts`.

## I. Authorization and security

| Permission | Owner | Admin | Manager | Rep |
|---|---|---|---|---|
| `companies.read`, `contacts.read` | All | All | Scope | Own |
| `companies.create`, `contacts.create` | ✓ (any owner or none) | ✓ (any owner or none) | ✓ (owner in scope) | ✓ (self) |
| `companies.update`, `contacts.update` | All | All | Scope | Own |
| `companies.reassign`, `contacts.reassign` | Any active member or unassign; never to themselves when the record is unassigned | Same | Within scope | — |
| `companies.archive`, `contacts.archive` (archive and restore) | All | All | Scope | — |

| Threat | Control | Criterion |
|---|---|---|
| Reading another rep's contacts by ID | Scope check plus RLS; 404 | AC-CUS-010 |
| Learning about invisible records through duplicate hints or counts | Hints filtered by scope; list totals count only records inside the viewer's scope (D57); no other counts | AC-CUS-023, AC-CUS-014, AC-CUS-032 |
| Email uniqueness reveals an invisible contact | Conflict without details (accepted, W8) | AC-CUS-008 |
| `q` used for wildcard or regex abuse | `%`, `_` and `\` escaped; length bounded | AC-CUS-024 |
| Linking a contact to an invisible or foreign company | `assertVisible`; composite FK | AC-CUS-011, AC-CUS-012 |
| Script in names, address or job title | Rendered as text | AC-CUS-026 |
| Website link to `javascript:` | Only http and https stored; links open with `rel="noopener noreferrer"` | AC-CUS-006 |
| Scraping all customers by a rep | Scope limits to own records; general API rate limit | — |

## J. UI and UX

| Page | Route (proposed) | Contents |
|---|---|---|
| Companies | `/w/{workspaceId}/companies` | Toolbar (search, owner, status), table (name, domain, owner, updated), "New company" |
| Company detail | `/w/{workspaceId}/companies/{companyId}` | Summary and edit, owner badge, contacts tab (visible only), deals tab (M05), timeline (M06), archive or restore |
| Contacts | `/w/{workspaceId}/contacts` | Toolbar (search, owner, company, status), table (name, email, phone, company, owner) |
| Contact detail | `/w/{workspaceId}/contacts/{contactId}` | Summary, company link or "restricted company", deals (M05), timeline (M06) |
| Create and edit | Form dialog on desktop (DESIGN.md), full page on mobile | Shared `TextField`, `EmailInput`, `PhoneInput` (region picker), `FormField`; company picker as a searchable combobox of visible, active companies (`listCompanies?q=`); duplicate-hint panel under email and phone (contacts) or name and domain (companies), with links that open matches in a new tab so input is kept. Edit has no owner field: ownership changes only through Reassign |

States: skeleton rows; empty state with "New company" or "New contact" (and "No archived records" for the archived filter); error with retry; conflict banner that reloads the record; success toast after the server confirms. Archive uses a confirmation dialog stating that contacts stay linked. Long names, emails and URLs wrap in tables and detail views (`overflow-wrap: anywhere`) and are never truncated, as in `apps/web/DESIGN.md` (D53). Below 768 px, lists show stacked rows (name, then secondary values) instead of a table. Archived records show a banner with Restore for members who may archive (BR-CUS-018). Duplicate hints that fail (429 or network) hide the panel without blocking save. Filters live in the URL. Fully keyboard operable; checked at 320, 768 and 1440 px. Approved wireframes (D53): https://claude.ai/artifact/1WW4Z7T9cDEKhhNDs951fg (pages C01, C02, C04).

## K. Non-functional

Proposed targets (measured in M09): list and detail p95 under 300 ms with 100,000 contacts and 20,000 companies in one workspace; duplicate hints p95 under 150 ms.

## L. Testing

| ID | Level | Covers |
|---|---|---|
| TC-CUS-001 | Integration | Create, edit, validation boundaries, normalization |
| TC-CUS-002 | Integration | Email uniqueness: create, edit, archive and restore races |
| TC-CUS-003 | Integration | Visibility per role, unassigned records, reassignment rules |
| TC-CUS-004 | Integration | Cross-tenant IDs in paths, bodies and company links; RLS with app credentials |
| TC-CUS-005 | Integration | Duplicate hints filtered by scope; archived excluded |
| TC-CUS-006 | Contract | Every operation, success and each listed error |
| TC-CUS-007 | Browser | Lists, filters in URL, forms, hints, archive dialog, overflow at 320 px, text rendering |
| TC-CUS-008 | Integration | Audit entries and rollback |

## M. Implementation plan

| Chore | Scope |
|---|---|
| M04-C01 | Companies table, operations, list and detail UI, archive and restore; `PhoneInput` and region handling for the company phone (D53; needs TA-1 and the phone-library approval) |
| M04-C02 | Contacts table, email uniqueness, company link (searchable company picker), UI; reuses `PhoneInput` from C01 |
| M04-C04 | Duplicate hints, basic filters, permission regression across Customers and Leads |
| M05-C03 | `createForConversion`, `assertReusable` |

Risk: phone parsing needs a library (`libphonenumber-js`, named in the [validation standards](../../validation-standards.md) but not installed); adding a production dependency needs approval. Rollback: additive migrations; forward fixes only.

## N. Readiness

**Ready** (2026-12-05). Every item is met:

- [x] This specification approved, including BR-CUS-010 industry as free text, BR-CUS-011 required fields, BR-CUS-018 restore rights, the hint rate limit and routes (D33)
- [x] TA-1 approved and applied to the Tenancy specification (D33)
- [x] `libphonenumber-js` approved as a production dependency for web and API (D33); version pinned in M04-C01 (D53)
- [x] D01, D02, D14 accepted (D44)
- [x] D03 accepted (D52)
- [x] Threat model M04 section accepted (D34)
- [x] M03 complete (D49)

**TA-1 (approved, D33; applied to the Tenancy specification).** Add `default_phone_region` (ISO 3166-1 alpha-2, nullable) to `workspaces`, editable by Owner and Admin through `updateWorkspace`, shown in Settings → General, and suggested from the browser locale at workspace creation. Reason: the [validation standards](../../validation-standards.md#field-rules) require an explicit region for phone input, and today no workspace setting provides one. Without it, every phone input must ask for a country.
