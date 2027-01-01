# MOD-CFG Customization: specification

Status: Proposed 2026-12-21 (D129, session S2, written under D128). Accepted 2026-12-21 (D150).
Purpose: let a workspace fit Folio to its business without code: its own fields on leads, contacts, companies and deals, its own pick lists (including lead sources and lifecycle stages), tags, and saved list views, all with one meaning of a condition.
Depends on: [post-MVP architecture §6.1](../../architecture/post-mvp-architecture.md#61-mod-cfg-customization-cap-040-041-033-101), [Platform §11, §12, §19](../platform/specification.md#19-condition-engine-b8-req-plt-027), [metadata-driven design](../../metadata-driven-design.md), [Leads](../leads/specification.md) (BR-LEA-012), [Customers](../customers/specification.md), [Sales](../sales/specification.md), [Analytics](../analytics/specification.md) (field registry), decisions D107, D108, D117, D128.
Authoritative for (once accepted): `REQ-CFG-*`, `BR-CFG-*`, MOD-CFG tables and operations, the custom field type vocabulary. Not for: the records that carry values (their owners), the filter grammar (Platform §11).

## In plain terms

A workspace can add its own fields to leads, contacts, companies and deals: a "Budget" on deals, a "Course of interest" pick list on leads. Each field has a type chosen from a fixed list, and the type never changes once chosen. Fields appear in the forms, on record pages, as list columns and in filters, exactly like the built-in ones.

Pick lists are **option sets**. The lead source list becomes one (seeded with today's ten sources, so nothing changes until someone edits it), and contacts and companies get a **lifecycle stage** pick list to tell prospects from customers. **Tags** are free labels for quick grouping. A **saved view** remembers a list's filter, columns and sort, for the member alone, a team or the whole workspace.

Nothing a workspace configures can run code. A view stores a filter, never a query, and every list still shows only the records the viewer may see.

## A. Overview

| | |
|---|---|
| Module | MOD-CFG, `apps/api/src/customization/`, schema `packages/database/src/schema/customization.ts` |
| Layer | Directly above Tenancy (architecture §5). Depends on TEN, AUD, PLT. Customers, Leads, Sales and Analytics call it; it never calls them |
| Release | Milestone M14, first module of W1 after lead capture (D117) |
| In scope | Option sets and options; custom field definitions on four entities; validation and normalization of custom values for their owners; query descriptors for custom fields; tags; saved views and per-member default views; lifecycle stages; the lead source option set; erasure |
| Out of scope | Custom objects; field-level permissions; formula or computed fields; conditional field logic; a form builder (public forms are S8b); changing a field's type in place |
| Owned data | `option_sets`, `option_set_options`, `custom_field_definitions`, `tags`, `saved_views`, `member_view_defaults` |
| Columns on owners' tables (owned and written by them, D107) | `custom_values jsonb` and `tag_ids uuid[]` on `leads`, `contacts`, `companies`, `deals`; `lifecycle_stage text` on `contacts` and `companies` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-CFG-001 | Owners and Admins manage the options of the workspace's option sets: add, rename, reorder, archive and restore. Keys never change; every change is audited | M14 |
| REQ-CFG-002 | Owners and Admins define custom fields on leads, contacts, companies and deals from a closed list of types, with a key and type that never change; fields are archived, never deleted | M14 |
| REQ-CFG-003 | Custom values are validated and normalized by Customization and stored by the record's owner in its own unit of work; unknown, archived or invalid values are refused with the failing field named | M14 |
| REQ-CFG-004 | Custom fields are available as list columns, filters and sorts through the same descriptors and query compiler as built-in fields | M14 |
| REQ-CFG-005 | Tags can be defined, renamed, coloured and archived, and added to or removed from records by members who may edit the record; lists filter by tag | M14 |
| REQ-CFG-006 | Members save views (filter, columns, sort) on lead, contact, company and deal lists, privately or shared with a team or the workspace; a view never widens what the viewer may see | M14 |
| REQ-CFG-007 | A stored view is revalidated every time it is used; a view that refers to an archived field or a condition the viewer may no longer use is shown as needing attention, not applied in part | M14 |
| REQ-CFG-008 | Contacts and companies carry an optional lifecycle stage from a workspace option set; it can be filtered and shown as a column | M14 |
| REQ-CFG-009 | The lead source becomes an option set seeded with the ten values of BR-LEA-012, so existing leads stay valid | M14 |
| REQ-CFG-010 | Create and edit forms, record pages and list columns render custom fields from descriptors, with required fields marked as built-in ones are (D62) | M14 |
| REQ-CFG-011 | Erasure removes the workspace's option sets, field definitions, tags and views | M14 |

## C. Stories

| ID | Story | REQs |
|---|---|---|
| US-CFG-001 | As an Owner of a training company, I want a "Course of interest" pick list on leads, so that reps record it the same way every time | 002, 003, 010 |
| US-CFG-002 | As an Admin, I want to add our trade fair as a lead source, so that its leads are counted separately | 001, 009 |
| US-CFG-003 | As a Manager, I want a team view "Hot leads this week", so that my reps open the same list each morning | 006, 007 |
| US-CFG-004 | As a rep, I want to tag a contact "Newsletter", so that I can find everyone who asked for it | 005 |
| US-CFG-005 | As an Owner, I want to mark companies as customers, so that reports separate prospects from customers | 008 |
| US-CFG-006 | As an Admin, I want to retire a field without losing what was recorded in it, so that old records stay complete | 002, 003 |

## E. Rules

| ID | Rule |
|---|---|
| BR-CFG-001 | **Option sets.** Kinds: `SYSTEM` (one per purpose: `LEAD_SOURCE`, `LIFECYCLE_STAGE`, seeded per workspace, and `TICKET_CATEGORY`, made when Support first needs it) and `FIELD` (exactly one per select field, created and archived with it). Option key `[A-Z0-9_]{1,40}`, unique in its set and never reused; label 1–60 characters, unique case-insensitive among the set's active options; at most 100 options per set; order by `position`. A set keeps at least one active option |
| BR-CFG-002 | **Archiving an option** hides it from pickers and filters' value lists; records that hold it keep it and show "(archived)". An option used as a default elsewhere (a capture source's lead source, a form's default source) cannot be archived: 409 `OPTION_IN_USE_AS_DEFAULT` with the count of referring items |
| BR-CFG-003 | **Field definition.** Entity one of `LEAD`, `CONTACT`, `COMPANY`, `DEAL`. Key `[a-z][a-z0-9_]{0,39}`, unique per entity including archived fields, and never changed. Label 1–60, unique case-insensitive among the entity's active fields and different from every built-in field's label. Help text at most 200. At most **100 fields per entity**, archived included (D129, architecture §13 question 9) |
| BR-CFG-004 | **Types** (closed): `TEXT` (at most 255), `LONG_TEXT` (at most 10,000), `NUMBER` (decimal, scale 0–6 chosen at creation, absolute value below 10^15), `MONEY` (workspace currency, 2 decimals, same bounds as a deal amount), `DATE` (calendar date, 1 January 2000 or later as D80), `BOOLEAN`, `SELECT`, `MULTI_SELECT` (at most 20 values), `URL` (`http` or `https`, at most 2,048), `EMAIL` (normalized as the contact email), `PHONE` (E.164 through the same parser as the lead form). A field's type and, for `NUMBER`, its scale never change |
| BR-CFG-005 | **Required** is checked on write only: a create must supply it, and an update may not clear it. Records stored before the field became required stay valid and can be edited in other fields |
| BR-CFG-006 | **Archived fields** keep their values, are read-only, leave forms and pickers, and are shown on the record page under "Archived fields". Restoring makes them editable again. A write to an archived field is 400 `CUSTOM_FIELD_ARCHIVED` |
| BR-CFG-007 | **Values.** Stored by the owner as `custom_values` keyed by field ID. An unknown key is 400 `CUSTOM_FIELD_UNKNOWN`; an invalid value is 400 `VALIDATION_FAILED` with path `customFields.<key>`. `null` clears a value. At most 64 KiB of custom values per record |
| BR-CFG-008 | **Visibility.** A member who can see a record sees all its custom values; there are no field-level permissions in W1. Custom values appear in exports and imports (S3) only through descriptors |
| BR-CFG-009 | **Tags.** Name 1–40 characters, unique case-insensitive among active tags; colour from the 8 design-system tag tokens; archived, never deleted. At most 20 tags per record. Tags `[OPEN]` limit per workspace (proposed 500). Creating, renaming and archiving tags needs `tags.manage`; adding or removing a tag on a record needs the record's update permission and is part of the record's update (audited by its owner) |
| BR-CFG-010 | **Saved views.** Entity, name (1–60, unique per creator and entity), filter tree (the Platform §11 envelope, stored as data, never SQL), at most 20 columns from the entity's descriptors, one sort. Visibility `PRIVATE` (creator), `TEAM` (members of one team the creator belongs to; needs `views.share`), `WORKSPACE` (needs `customization.manage`). A creator who lost that right can only make the view private or delete it. At most **50 views created per member** (D129, architecture §13 question 9). Only the creator, or an Owner or Admin for shared views, edits or deletes a view |
| BR-CFG-011 | **Applying a view** compiles `(view filter) AND (mandatory workspace and visibility conditions)` through the one compiler; a view never shows a record the viewer could not open. Revalidation at use (Platform §19): a missing or archived field, an option no longer active, or a condition the viewer may not use returns the view with `needsAttention` and the failing paths; the list then shows the unfiltered default list with a banner, never a partial filter |
| BR-CFG-012 | **Default view.** Each member may choose one default view per entity among views they can see; if it becomes unavailable, the built-in default list is used |
| BR-CFG-013 | **Lifecycle stage** is optional on contacts and companies, from the `LIFECYCLE_STAGE` set, seeded with `PROSPECT` "Prospect", `CUSTOMER` "Customer" and `FORMER_CUSTOMER` "Former customer" (D129). Nothing sets it automatically in W1; automation may in S9 |
| BR-CFG-014 | **Lead source.** The `LEAD_SOURCE` set is seeded with exactly the ten keys of BR-LEA-012, in the same order, with the same labels. Leads validates `source` against the set's active options for new values and accepts an archived option already on the lead |
| BR-CFG-015 | **Permissions** (added to the Tenancy matrix, none delegable): `customization.manage` (Owner, Admin): option sets, fields, workspace views; `tags.manage` (Owner, Admin, Manager); `views.share` (Owner, Admin, Manager): team views |

Audited actions: `option.added`, `option.updated`, `option.reordered`, `option.archived`, `option.restored`, `custom-field.created`, `custom-field.updated`, `custom-field.archived`, `custom-field.restored`, `tag.created`, `tag.updated`, `tag.archived`, `saved-view.created`, `saved-view.updated`, `saved-view.deleted` (shared views only; private views are not audited). Changes to a record's custom values and tags are audited by the record's owner as part of its `*.updated` entry, with field keys only, never values.

## F. Database design

All tables: `workspace_id`, composite tenant keys, RLS on `app.workspace_id`, migrations that only add.

**`option_sets`**: `id`, `workspace_id`, `kind` (`SYSTEM`, `FIELD`), `purpose` (`LEAD_SOURCE`, `LIFECYCLE_STAGE`, `TICKET_CATEGORY`, null for `FIELD`), `created_at`. Unique `(workspace_id, purpose) WHERE purpose IS NOT NULL`.

**`option_set_options`**

| Column | Type | Null | Rule |
|---|---|---|---|
| `workspace_id`, `option_set_id` | uuid | no | Composite FK to `option_sets` |
| `key` | text | no | BR-CFG-001; PK `(workspace_id, option_set_id, key)` |
| `label` | text | no | 1–60 |
| `position` | integer | no | |
| `archived_at` | timestamptz | yes | |
| `version` | integer | no | Optimistic concurrency |

Unique `(workspace_id, option_set_id, lower(label)) WHERE archived_at IS NULL`.

**`custom_field_definitions`**

| Column | Type | Null | Rule |
|---|---|---|---|
| `id`, `workspace_id` | uuid | no | PK; unique `(workspace_id, id)` |
| `entity` | text | no | BR-CFG-003 |
| `key` | text | no | Unique `(workspace_id, entity, key)` |
| `label`, `help_text` | text | `help_text` yes | BR-CFG-003 |
| `type` | text | no | BR-CFG-004 |
| `number_scale` | smallint | yes | Set exactly when `NUMBER` |
| `option_set_id` | uuid | yes | Set exactly when `SELECT` or `MULTI_SELECT`; composite FK |
| `required` | boolean | no | |
| `position` | integer | no | Order in forms and pickers |
| `archived_at` | timestamptz | yes | |
| `created_by_membership_id`, `created_at`, `updated_at`, `version` | | | |

Unique `(workspace_id, entity, lower(label)) WHERE archived_at IS NULL`.

**`tags`**: `id`, `workspace_id`, `name` (1–40), `color` (closed list), `archived_at`, `created_by_membership_id`, `created_at`, `version`. Unique `(workspace_id, lower(name)) WHERE archived_at IS NULL`.

**`saved_views`**: `id`, `workspace_id`, `entity`, `name`, `filter` (jsonb, the Platform §11 envelope, at most 16 KiB), `columns` (jsonb array of descriptor IDs, at most 20), `sort` (jsonb, one descriptor and a direction), `visibility` (`PRIVATE`, `TEAM`, `WORKSPACE`), `team_id` (composite FK, set exactly when `TEAM`), `created_by_membership_id`, `created_at`, `updated_at`, `version`. Unique `(workspace_id, created_by_membership_id, entity, lower(name))`.

**`member_view_defaults`**: PK `(workspace_id, membership_id, entity)`, `saved_view_id` (composite FK, `ON DELETE CASCADE`).

**Owners' tables** (migrations owned by Customers, Leads and Sales, written in their chores): `custom_values jsonb NOT NULL DEFAULT '{}'` with a check that it is an object of at most 64 KiB, and a GIN index `(custom_values jsonb_path_ops)`; `tag_ids uuid[] NOT NULL DEFAULT '{}'` with a check of at most 20 and a GIN index; `lifecycle_stage text NULL` on `contacts` and `companies` with an index `(workspace_id, lifecycle_stage)`. The `leads.source` check constraint of the fixed list is dropped in the same migration that seeds the option sets (expand first: the seed exists before the check is removed).

**Spike S-A (entry condition of M14-C04).** Seed 100,000 leads in one workspace with 20 custom fields; run the standard filter set plus three custom-field conditions (equality on a select, range on a number, containment on a multi-select). Exit: p95 within the M08 list budget. If it fails, the escape hatch is a typed side table owned by CFG behind the same descriptor boundary (architecture §6.1), recorded as its own decision.

Purger (B2 `purge`): views and defaults, tags, field definitions, options, option sets, ordered after the owners' record purgers.

## G. API

Same conventions as the rest of the API. YAML in `docs/openapi/modules/customization.yaml` at chore time.

| Operation ID | Method and path | Permission | Request | Success | Errors |
|---|---|---|---|---|---|
| `listOptionSets` | GET `/{workspaceId}/option-sets` | Any member | `purpose?`, `includeArchived?` | 200 sets with options | 403 |
| `addOption` | POST `/{workspaceId}/option-sets/{setId}/options` | `customization.manage` | `{key, label}` | 201 | 400, 409 `OPTION_EXISTS`, `OPTION_LIMIT` |
| `updateOption` | PATCH `…/options/{key}` | `customization.manage` | `{expectedVersion, label}` | 200 | 400, 404, 409 |
| `reorderOptions` | PUT `…/options/order` | `customization.manage` | `{keys[]}` (every active key once) | 200 | 400 |
| `archiveOption`, `restoreOption` | POST `…/options/{key}/archive` (`/restore`) | `customization.manage` | `{expectedVersion}` | 200 | 409 `OPTION_IN_USE_AS_DEFAULT`, `LAST_ACTIVE_OPTION` |
| `listCustomFields` | GET `/{workspaceId}/custom-fields` | Any member | `entity`, `includeArchived?` | 200 | 400 |
| `createCustomField` | POST `/{workspaceId}/custom-fields` | `customization.manage` | `{entity, key, label, type, helpText?, required, numberScale?, options?[{key,label}]}`; `Idempotency-Key` | 201 | 400, 409 `FIELD_KEY_EXISTS`, `FIELD_LIMIT` |
| `updateCustomField` | PATCH `/{workspaceId}/custom-fields/{fieldId}` | `customization.manage` | `{expectedVersion, label?, helpText?, required?}` (key, type and scale refused) | 200 | 400 `FIELD_IMMUTABLE`, 404, 409 |
| `reorderCustomFields` | PUT `/{workspaceId}/custom-fields/order` | `customization.manage` | `{entity, fieldIds[]}` | 200 | 400 |
| `archiveCustomField`, `restoreCustomField` | POST `…/{fieldId}/archive` (`/restore`) | `customization.manage` | `{expectedVersion}` | 200 | 409 |
| `listTags` | GET `/{workspaceId}/tags` | Any member | `includeArchived?`, `q?` | 200 | — |
| `createTag`, `updateTag`, `archiveTag` | POST `/{workspaceId}/tags`, PATCH and POST `…/{tagId}/archive` | `tags.manage` | `{name, color}`; `{expectedVersion,…}` | 201, 200 | 400, 409 `TAG_EXISTS` |
| `listSavedViews` | GET `/{workspaceId}/saved-views` | Any member | `entity` | 200 views the caller can see, each with `needsAttention` | 400 |
| `createSavedView` | POST `/{workspaceId}/saved-views` | Any member; `views.share` for `TEAM`; `customization.manage` for `WORKSPACE` | `{entity, name, filter, columns, sort, visibility, teamId?}` | 201 | 400 `FILTER_INVALID` with the path, 403, 409 `VIEW_LIMIT`, `VIEW_EXISTS` |
| `updateSavedView`, `deleteSavedView` | PATCH and DELETE `/{workspaceId}/saved-views/{viewId}` | Creator; Owner or Admin for shared views | `{expectedVersion,…}` | 200, 204 | 403, 404, 409 |
| `setDefaultView` | PUT `/{workspaceId}/me/default-views/{entity}` | Any member | `{savedViewId \| null}` | 200 | 404 |

Owners' existing operations change additively: `create*` and `update*` for leads, contacts, companies and deals accept `customFields` (object keyed by field key) and `tagIds`; contacts and companies accept `lifecycleStage`; responses include them. List operations accept `viewId`, and filters and columns accept custom descriptors (`custom.<key>`). Breaking-change assessment: additive only; the lead `source` enum in the contract becomes a string validated at runtime, documented as a widening.

## H. Cross-module contracts

| Offered (`public.ts`) | Used by | Purpose |
|---|---|---|
| `CustomFields.validate(uow, actor, entity, input, mode: "create" \| "update", current?)` → normalized values or field errors | CUS, LEA, SAL; DAT (S3); ACQ (S8b) | One validator for every write path (D107) |
| `CustomFields.describe(uow, entity)` → descriptors (source `CUSTOM`) | ANL field registry; DAT; ACQ; AUT | Columns, filters, sorts, mapping targets |
| `OptionSets.assertActive(uow, purpose \| setId, key)` and `labels(…)` | LEA (source), CUS (lifecycle), ACQ | Validation and display |
| `OptionSets.registerDefaultReference(purpose, counter)` (B2 kind `option-default`) | ACQ registers a counter of sources and forms using an option as default, CAL of published booking pages | BR-CFG-002 without CFG reading their tables |
| `ensureOption(tx, workspaceId, purpose, {key, label}, actor)` | CAL adds the lead source "Booking page" when it is missing or archived; null when the list is full | Audited as the caller |
| `Tags.assertActive(uow, ids)` | CUS, LEA, SAL | |
| `SavedViews.resolve(uow, actor, viewId)` → `{filter, columns, sort, needsAttention}` | CUS, LEA, SAL list operations | Revalidation at use (BR-CFG-011) |

| Used | Purpose |
|---|---|
| TEN `assertActiveMember`, `teamsOf`, permission check | View visibility, permissions |
| PLT query compiler and condition engine (§11, §19); AUD `append`; B2 | |

Events: none. Record events stay with their owners; none carries custom values (architecture §10).

## I. Security

**Threats** (threat-model section 3i on acceptance):

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-100 | T | A custom field key or value is used to inject SQL through the compiler | Keys from a strict pattern, referenced by field ID; casts generated from the validated type; values always parameters | AC-CFG-009 | Low |
| TM-101 | I | A saved view shows records the viewer may not see | View filter ANDed with mandatory conditions; shared views store filters, not results; revalidated at use | AC-CFG-012 | Low |
| TM-102 | E | A Rep shares a view with the whole workspace or a team they are not in | `views.share` and `customization.manage`; team membership checked at creation and at use | AC-CFG-011 | Low |
| TM-103 | D | Huge custom values or thousands of fields slow every list | 64 KiB per record, per-type lengths, 100 fields per entity, 20 tags per record | AC-CFG-006 | Low |
| TM-104 | T | An option, tag or view of another workspace is referenced | Composite foreign keys; lookups under RLS | AC-CFG-004 | Low |
| TM-105 | I | Custom values leak into audit rows or events | Audit stores field keys only; events carry IDs | AC-CFG-007 | Low |

## J. UI and UX

Mockups: [settings-customization.html](../../../design/mockups/settings-customization.html) (fields, pick lists, tags) and [leads-views.html](../../../design/mockups/leads-views.html) (saved views and custom columns on the leads list).

| View | Where | Content |
|---|---|---|
| Fields | Settings → Customization (new tab, Owners and Admins) | Entity switcher (Leads, Contacts, Companies, Deals); table of fields with label, type, required, status; drag to reorder; New field; archived fields in their own section with Restore |
| New or edit field | Dialog | Label, key (generated from the label, editable only before saving, then shown read-only), type (cards with a one-line explanation), help text, required, options for select types; a note that the type cannot change later |
| Pick lists | Same tab, section | Lead sources and lifecycle stages: options with rename, reorder, archive; a default in use shows why it cannot be archived |
| Tags | Same tab, section (Owners, Admins, Managers) | Name, colour, records using it, archive |
| Views bar | Top of each list | Built-in default plus saved views as tabs; "Save view" when the filter or columns changed; menu to rename, share, set as default or delete; a view needing attention shows a warning badge and the banner explains which field changed |
| Forms and record pages | Existing create and edit dialogs, record field lists | Custom fields after the built-in ones, in definition order, with the same controls and required marker as built-in fields |

States per ui-ux §10. A field's type cannot be changed in the UI; archiving asks for confirmation and says values are kept.

## K. Non-functional

| Item | Target (proposed) |
|---|---|
| List with three custom-field conditions, 100,000 leads | p95 within the M08 list budget (spike S-A) |
| Validation of custom values on write | p95 under 5 ms for 100 fields |
| Field definitions per request | Read once per unit of work; no cache across requests until measured (AGENTS.md) |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-CFG-001 | Integration | Option sets: seed, add, rename, reorder, archive, restore, limits, defaults in use, permissions, audit |
| TC-CFG-002 | Integration | Field definitions: every type, immutability of key and type, limits, archive and restore, permissions, cross-tenant references |
| TC-CFG-003 | Unit | Value validation and normalization for every type and bound; required on create and on clear; unknown and archived keys |
| TC-CFG-004 | Integration | Owners store custom values, tags and lifecycle stage through their commands; audit carries keys only; lead source as an option set |
| TC-CFG-005 | Integration | Compiler: custom descriptors in filters, sorts and columns; parameters only; injection fixtures |
| TC-CFG-006 | Integration | Saved views: visibility kinds, sharing permissions, revalidation, default views, limits |
| TC-CFG-007 | Browser | Settings → Customization, forms with custom fields, views bar; states; 390 and 1440 px; keyboard |
| TC-CFG-008 | Performance | Spike S-A benchmark, kept as a repeatable script |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-CFG-001 to AC-CFG-021.

## M. Plan (milestone M14; chores in the [roadmap](../../implementation-plan.md#m14--customization))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M14-C01 | Option sets, seeds, lead source as an option set, lifecycle stage columns and controls | AC-CFG-001–003, 016–017 | M13 done |
| M14-C02 | Custom field definitions and Settings → Customization | AC-CFG-004–005, 018 | M14-C01 |
| M14-C03 | Custom values on leads, contacts, companies and deals: validation, storage, forms, record pages | AC-CFG-006–008 | M14-C02 |
| M14-C04 | Custom descriptors in filters, sorts and columns; indexes; spike S-A | AC-CFG-009, 020 | M14-C03; spike S-A passed |
| M14-C05 | Tags | AC-CFG-010 | M14-C03 |
| M14-C06 | Saved views and default views; views bar | AC-CFG-011–015, 019, 021 | M14-C04, M12-C07 |

## N. Readiness

**Proposed.** Ready for M14 once accepted and M13 is done.

- [ ] Specification accepted (D129), including the field limit (100 per entity), the view limit (50 per member), the lifecycle stage seed and the permission split
- [ ] Spike S-A passed before M14-C04
- [x] Mockups drawn (D129)

`[OPEN]`: tags per workspace (proposed 500). Not blocking.
